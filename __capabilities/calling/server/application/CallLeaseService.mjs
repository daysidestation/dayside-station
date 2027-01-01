import { acceptSignal, signalingState, CALL_MESSAGE_MAX } from '../../portable/signaling.mjs';
import { AttachedShares } from './AttachedShares.mjs';
import { validateCallMedia } from './ports/CallMedia.mjs';
import { emptyStage } from '../../portable/stageLedger.mjs';
import { callMessages } from './callMessages.mjs';
import { HOMELINE_CALL_TOPIC, HOMELINE_CALL_TOPIC_PREFIX } from '#shared/contracts/media/topics.mjs';

export const CALL_SETUP_TTL_MS = 180_000;
export const CALL_HEARTBEAT_STALE_MS = 20_000;
/** How long a screen's open page has to take a call before the call opens its own page there. */
const OPEN_PAGE_WITHIN_MS = 1_500;

const TERMINAL = new Set(['ended', 'expired']);
const SECRET_FIELDS = new Set(['credential', 'phoneCredential', 'tvCredential']);
function stripSecrets(value) {
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !SECRET_FIELDS.has(key))
    .map(([key, nested]) => [key, stripSecrets(nested)]));
}
function isPoweredOn(power) {
  if (!power) return null;
  const value = power.state ?? power.power ?? power.on ?? power;
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return null;
  if (['on', 'playing', 'idle', 'home', 'ready'].includes(value.toLowerCase())) return true;
  if (['off', 'standby', 'unavailable'].includes(value.toLowerCase())) return false;
  return null;
}
function parseRestorableContent(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value, 'http://dayside.local');
    return { path: `${parsed.pathname}${parsed.hash || ''}`,
      query: Object.fromEntries(parsed.searchParams.entries()) };
  } catch { return null; }
}

const publicLease = lease => ({
  callId: lease.callId,
  attemptId: lease.attemptId,
  dispatchId: lease.dispatchId,
  deviceId: lease.deviceId,
  topic: lease.topic,
  state: lease.state,
  expiresAt: lease.expiresAt,
});

/**
 * One call to one device. Each owner registers the kinds of call it places:
 *  - `view(deviceId)`: what the device's screen loads to answer. The screen gets its content back afterwards.
 *  - `ring(call)`: tells a page that is already open, which joins without loading anything and is left as it is.
 *  - `openPage`, beside `view`: the kind whose page is asked first. A page that joins makes the call one of that kind.
 */
export class CallLeaseService {
  /** @type {import('./ports/CallMedia.mjs').CallMedia} */
  #media; #notify; #shares;
  #devices; #wake; #logger; #clock; #scheduler; #identityIssuer; #volumeHold; #deviceOf; #kinds;
  #byCall = new Map(); #byDevice = new Map(); #credentials = new Map(); #restoring = new Map();

  constructor({ deviceService, wakeAndLoadService, logger = console, clock, scheduler, identityIssuer, media, notify, volumeHold = null, deviceOf = id => id, kinds = {} } = {}) {
    if (!clock?.now || !scheduler?.after || !scheduler?.wait || !identityIssuer?.newCallId
      || !identityIssuer?.newDispatchId || !identityIssuer?.newTvPeerId || !identityIssuer?.newCredential) {
      throw new Error('CallLeaseService requires clock, scheduler, and identityIssuer');
    }
    if (media) validateCallMedia(media);
    this.#media = media;
    this.#notify = notify;
    this.#shares = new AttachedShares({ identityIssuer, notify, logger });
    this.#kinds = kinds;
    this.#devices = deviceService;
    this.#wake = wakeAndLoadService;
    this.#logger = logger;
    this.#clock = clock;
    this.#scheduler = scheduler;
    this.#identityIssuer = identityIssuer;
    // Optional: the TV volume held around the call (CallVolumeHold).
    this.#volumeHold = volumeHold;
    // The device a page is a screen of: a call is for the device, and any of its screens may join it.
    this.#deviceOf = deviceOf;
  }

  async reserve({ deviceId, attemptId, phonePeerId, callerId, kind = 'call', detail = null }) {
    if (!Object.hasOwn(this.#kinds, kind)) return { kind: 'invalid' };
    const device = this.#devices?.get?.(deviceId);
    if (!device) return { kind: 'not_found' };
    if (this.#restoring.has(deviceId)) {
      this.#logger.info?.('homeline.lease.conflict', { deviceId, attemptId, state: 'restoring', outcome: 'busy' });
      return { kind: 'busy' };
    }
    const active = this.#activeForDevice(deviceId);
    if (active) {
      this.#event('lease.conflict', active, { outcome: 'busy' });
      return { kind: 'busy', lease: publicLease(active) };
    }

    let priorState = { power: null, content: null, known: false };
    // A page that only answers is never replaced, so there is nothing to put back.
    if (!this.#kinds[kind].ring) try {
      const state = await device.getState();
      priorState = { power: state?.power ?? null, content: state?.content ?? null, known: true };
    } catch (error) {
      this.#logger.warn?.('homeline.lease.prior-state-failed', { deviceId, attemptId, reason: error.message });
    }

    // The second active check makes reservation atomic across the awaited state read.
    if (this.#restoring.has(deviceId)) return { kind: 'busy' };
    const raced = this.#activeForDevice(deviceId);
    if (raced) return { kind: 'busy', lease: publicLease(raced) };

    const now = this.#clock.now();
    const callId = this.#identityIssuer.newCallId();
    const lease = {
      callId, attemptId, dispatchId: this.#identityIssuer.newDispatchId(), deviceId, callerId, phonePeerId, kind, detail,
      tvPeerId: null, topic: HOMELINE_CALL_TOPIC(callId), state: 'reserved', priorState,
      createdAt: now, expiresAt: now + CALL_SETUP_TTL_MS, hardRecoveryUsed: false,
      softRecoveryUsed: false, wakeUsed: false, hardExtensionUsed: false,
      callTurnedDeviceOn: false, participants: new Map(), timer: null,
      ...signalingState(), restoration: null,
      stage: emptyStage, openings: new Set(), report: null,
      heartbeatTimer: null, asking: null,
    };
    this.#byCall.set(callId, lease);
    this.#byDevice.set(deviceId, callId);
    if (this.#media) {
      lease.preparing = true;
      let result;
      try {
        lease.preparation = this.#media.prepare({ callId });
        result = await lease.preparation;
      } catch (error) {
        result = { code: error?.code };
      }
      lease.preparation = null;
      if (result !== 'ready' || TERMINAL.has(lease.state)) {
        const code = result?.code ?? 'MEDIA_PREPARE_FAILED';
        await this.end(callId, callerId, code);
        return { kind: 'failed', body: { ok: false, ...publicLease(lease), code } };
      }
      lease.preparing = false;
    }
    this.#armExpiry(lease);
    const phoneCredential = this.#mintCredential(lease, 'phone', phonePeerId);
    const admission = this.#media?.admit({ callId }, { role: 'phone', peerId: phonePeerId });
    this.#event('lease.created', lease, { outcome: 'reserved' });
    return { kind: 'ok', body: { ...publicLease(lease), ...admission, phonePeerId, phoneCredential } };
  }

  attach(callId, callerId) {
    const lease = this.#owned(callId, callerId);
    if (!lease || lease.kind === 'screen' || this.#activeForDevice(lease.deviceId) !== lease) return { kind: 'not_found' };
    return this.#shares.attach(lease);
  }

  // A Home Line room can host calls placed by other apps. Only the current
  // parent credential identifies the app's owner and which end is asking.
  #parentFor(callId, credential, role) {
    const record = this.#credentials.get(credential);
    if (!record || record.callId !== callId || record.departing || (role && record.role !== role)) return null;
    const lease = this.#byCall.get(callId);
    return lease && this.#activeForDevice(lease.deviceId) === lease ? lease : null;
  }

  startShare(callId, credential) {
    const lease = this.#parentFor(callId, credential, 'phone');
    return lease ? this.attach(callId, lease.callerId) : { kind: 'not_found' };
  }

  joinShare(callId, shareId, credential) {
    const lease = this.#parentFor(callId, credential, 'tv');
    return lease ? this.#shares.join(lease, shareId) : { kind: 'not_found' };
  }

  stopShare(callId, shareId, credential) {
    const lease = this.#parentFor(callId, credential);
    if (!lease || typeof shareId !== 'string' || !shareId) return { kind: 'not_found' };
    this.#shares.close(lease, shareId);
    return { kind: 'ok', body: { ok: true } };
  }

  async wake(callId, callerId) {
    const lease = this.#owned(callId, callerId);
    if (!lease) return { kind: 'not_found' };
    if (lease.operation) return { kind: 'in_progress' };
    if (lease.wakeUsed) return { kind: 'wake_exhausted' };
    lease.wakeUsed = true;
    const operation = this.#executeWake(lease);
    lease.operation = operation;
    try { return await operation; }
    finally { if (lease.operation === operation) lease.operation = null; }
  }

  async #executeWake(lease) {
    const device = this.#devices.get(lease.deviceId);
    const before = isPoweredOn(lease.priorState.power);
    lease.state = 'waking';
    this.#event('wake.started', lease);
    device?.keepOn?.(); // Some calls go to a page that is open, and switch nothing on.
    if (this.#kinds[lease.kind].openPage && await this.#openPageTakes(lease)) {
      if (lease.state === 'waking') lease.state = 'waiting_tv';
      this.#event('wake.completed', lease, { outcome: 'ok' });
      return { kind: 'ok', body: { ok: true, callId: lease.callId, attemptId: lease.attemptId } };
    }
    if (TERMINAL.has(lease.state)) {
      return { kind: 'failed', body: { ok: false, cancelled: true, ...(lease.declined && { declined: true }), callId: lease.callId, attemptId: lease.attemptId } };
    }
    const { ring } = this.#kinds[lease.kind];
    const result = ring ? await ring({ deviceId: lease.deviceId, callId: lease.callId, detail: lease.detail,
      answered: () => lease.tvPeerId !== null, over: () => TERMINAL.has(lease.state) }) : await this.#wake.execute(
      lease.deviceId,
      this.#kinds[lease.kind].view(lease.deviceId),
      { dispatchId: lease.dispatchId, sendKind: 'person', deferredRetry: false, keepVolume: this.#kinds[lease.kind].keepsVolume, isCancelled: () => TERMINAL.has(lease.state),
        correlation: { callId: lease.callId, attemptId: lease.attemptId, callerId: lease.callerId,
          phonePeerId: lease.phonePeerId, tvPeerId: lease.tvPeerId, state: lease.state } },
    );
    if (before === false && result?.steps?.power?.ok === true) lease.callTurnedDeviceOn = true;
    if (TERMINAL.has(lease.state)) {
      return { kind: 'failed', body: { ...result, ok: false, cancelled: true, ...(lease.declined && { declined: true }),
        callId: lease.callId, attemptId: lease.attemptId } };
    }
    // A ringing page answers before the ringing stops, and the call may be up by then.
    if (lease.state === 'waking') lease.state = result?.ok ? 'waiting_tv' : 'reserved';
    this.#event('wake.completed', lease, { outcome: result?.ok ? 'ok' : 'failed', reason: result?.error });
    return { kind: result?.ok ? 'ok' : 'failed', body: { ...result,
      callId: lease.callId, attemptId: lease.attemptId } };
  }

  async #openPageTakes(lease) {
    const { openPage } = this.#kinds[lease.kind];
    lease.asking = openPage;
    try {
      await this.#kinds[openPage].ring({ deviceId: lease.deviceId, callId: lease.callId, detail: lease.detail, within: OPEN_PAGE_WITHIN_MS,
        answered: () => lease.kind === openPage, over: () => TERMINAL.has(lease.state) });
    } finally { lease.asking = null; }
    return lease.kind === openPage && !TERMINAL.has(lease.state);
  }

  /**
   * `kind`: an open page joins only the kind it answers; without one, a page that a call opened joins it.
   * `rejoin`: only a call this device already answered, for a page that was reloaded.
   */
  joinActive({ deviceId, declaredDeviceId, isLocal, kind = null, rejoin = false, callId }) {
    const device = this.#deviceOf(deviceId);
    if (!isLocal || !declaredDeviceId || this.#deviceOf(declaredDeviceId) !== device) return { kind: 'forbidden' };
    const lease = this.#activeForDevice(device);
    if (callId !== undefined && lease?.callId !== callId) return { kind: 'empty' };
    // From here on the call is that page's: nothing is loaded over it, and nothing is put back after it.
    if (kind && lease?.asking === kind && !lease.preparing && !rejoin) { lease.kind = kind; lease.asking = null; }
    if (!lease || lease.preparing || (kind ? lease.kind !== kind : this.#kinds[lease.kind].ring) || (rejoin && !lease.tvPeerId)) return { kind: 'empty' };
    const tvPeerId = this.#identityIssuer.newTvPeerId();
    this.#revokeRole(lease, 'tv');
    // The new page sends waiting at revision zero until it sees the caller's offer.
    lease.revision.delete('tv');
    lease.tvPeerId = tvPeerId;
    const tvCredential = this.#mintCredential(lease, 'tv', tvPeerId);
    const admission = this.#media?.admit({ callId: lease.callId }, { role: 'tv', peerId: tvPeerId });
    this.#event('tv.joined', lease, { tvPeerId });
    return { kind: 'ok', body: { ...publicLease(lease), ...admission, stage: lease.stage, report: lease.report, tvPeerId, tvCredential, ...(lease.detail && { detail: lease.detail }) } };
  }

  /** The called device says no. */
  async decline({ deviceId, declaredDeviceId, isLocal, kind, callId }) {
    const device = this.#deviceOf(deviceId);
    if (!isLocal || !declaredDeviceId || this.#deviceOf(declaredDeviceId) !== device) return { kind: 'forbidden' };
    const lease = this.#activeForDevice(device);
    if (callId !== undefined && lease?.callId !== callId) return { kind: 'empty' };
    if (!lease || lease.preparing || lease.kind !== kind || lease.tvPeerId) return { kind: 'empty' };
    lease.declined = true;
    return this.end(lease.callId, null, 'declined');
  }

  // A pagehide keepalive may arrive after its replacement has already resumed.
  leaving(callId, callerId, credential) {
    const lease = this.#owned(callId, callerId);
    const record = this.#credentials.get(credential);
    if (!lease || record?.role !== 'phone' || record.callId !== callId) return { kind: 'not_found' };
    record.departing = true;
    this.#shares.close(lease);
    this.#awaitCaller(lease);
    return { kind: 'ok' };
  }

  // Rotation only issues a credential. Until the replacement socket proves it
  // received one, keep the earliest deadline even across repeated reloads.
  #awaitCaller(lease) {
    const { callId, callerId } = lease;
    lease.departure ??= this.#scheduler.after(8_000, () => {
      // The bus checks credentials at delivery, so notify before end revokes them.
      try {
        this.#notify?.({ type: 'hangup', topic: lease.topic, callId, attemptId: lease.attemptId, payload: { reason: 'left' } });
      } finally {
        void this.end(callId, callerId, 'left');
      }
    });
  }

  resume(callId, callerId) {
    const lease = this.#owned(callId, callerId);
    if (!lease) return { kind: 'not_found' };
    this.#awaitCaller(lease);
    this.#revokeRole(lease, 'phone');
    const phoneCredential = this.#mintCredential(lease, 'phone', lease.phonePeerId);
    const admission = this.#media?.admit({ callId: lease.callId }, { role: 'phone', peerId: lease.phonePeerId });
    this.#event('lease.resumed', lease);
    return { kind: 'ok', body: { ...publicLease(lease), ...admission, stage: lease.stage, report: lease.report, wasActive: lease.wasActive, peerRevision: (lease.revision.get('phone') ?? 0) + 1, phoneCredential, phonePeerId: lease.phonePeerId, ...(lease.detail && { detail: lease.detail }) } };
  }

  async recover(callId, callerId, level, { confirmed = false } = {}) {
    const lease = this.#owned(callId, callerId);
    if (!lease) return { kind: 'not_found' };
    if (!['soft', 'hard'].includes(level) || this.#kinds[lease.kind].ring) return { kind: 'invalid' };
    if (lease.operation) return { kind: 'in_progress' };
    if (level === 'soft' && lease.softRecoveryUsed) return { kind: 'soft_exhausted' };
    if (level === 'hard' && confirmed !== true) return { kind: 'confirmation_required' };
    if (level === 'hard' && lease.hardRecoveryUsed) return { kind: 'exhausted' };
    if (level === 'soft') lease.softRecoveryUsed = true;
    const operation = this.#executeRecovery(lease, level);
    lease.operation = operation;
    try { return await operation; }
    finally { if (lease.operation === operation) lease.operation = null; }
  }

  async #executeRecovery(lease, level) {
    const device = this.#devices.get(lease.deviceId);
    lease.state = 'recovering';
    this.#event('recovery.started', lease, { recoveryRung: level });
    try {
      let method = 'reload';
      if (level === 'hard') {
        lease.hardRecoveryUsed = true;
        // Extend before the potentially long hardware operation. Otherwise a
        // hard recovery accepted near the setup deadline could expire midway
        // through its reboot/power-cycle despite owning the one extension.
        if (!lease.hardExtensionUsed) {
          lease.hardExtensionUsed = true;
          lease.expiresAt = Math.max(lease.expiresAt, this.#clock.now() + CALL_SETUP_TTL_MS);
          for (const credential of this.#credentials.values()) {
            if (credential.callId === lease.callId && !credential.revoked) credential.expiresAt = lease.expiresAt;
          }
          this.#armExpiry(lease);
        }
        let reboot = await device.reboot();
        if (TERMINAL.has(lease.state)) throw new Error('CALL_ENDED');
        if (!reboot?.ok) {
          method = 'power-cycle';
          const off = await device.powerOff();
          if (!off?.ok) throw new Error(off?.error || 'Power off failed');
          await this.#scheduler.wait(10_000);
          if (TERMINAL.has(lease.state)) throw new Error('CALL_ENDED');
          const on = await device.powerOn();
          if (!on?.ok) throw new Error(on?.error || 'Power on failed');
          if (isPoweredOn(lease.priorState?.power) === false) lease.callTurnedDeviceOn = true;
          await this.#scheduler.wait(60_000);
        } else {
          method = 'reboot';
          if (isPoweredOn(lease.priorState?.power) === false) lease.callTurnedDeviceOn = true;
          await this.#scheduler.wait(15_000);
        }
        if (TERMINAL.has(lease.state)) throw new Error('CALL_ENDED');
      }
      const prepared = await device.prepareForContent({ skipCameraCheck: !this.#kinds[lease.kind].camera });
      if (TERMINAL.has(lease.state)) throw new Error('CALL_ENDED');
      if (prepared?.ok !== true) throw new Error(prepared?.error || 'Preparation failed');
      const loaded = await device.loadContent(device.screenPath || '/screen/living-room', this.#kinds[lease.kind].view(lease.deviceId));
      if (loaded?.ok !== true) throw new Error(loaded?.error || 'Reload failed');
      if (TERMINAL.has(lease.state)) throw new Error('CALL_ENDED');
      lease.state = 'waiting_tv';
      this.#event('recovery.completed', lease, { recoveryRung: level, outcome: 'ok', method });
      return { kind: 'ok', body: { ok: true, level, method,
        coldWake: level === 'hard' || prepared.coldRestart === true,
        cameraAvailable: prepared.cameraAvailable,
        callId: lease.callId, dispatchId: lease.dispatchId } };
    } catch (error) {
      if (TERMINAL.has(lease.state)) {
        return { kind: 'failed', body: { ok: false, cancelled: true, level,
          error: 'Call ended', callId: lease.callId } };
      }
      lease.state = 'recovery_prompt';
      this.#event('recovery.completed', lease, { recoveryRung: level, outcome: 'failed', reason: error.message });
      return { kind: 'failed', body: { ok: false, level, error: error.message, callId: lease.callId } };
    }
  }

  async end(callId, callerId, reason = 'ended') {
    const lease = this.#byCall.get(callId);
    if (!lease || (callerId && lease.callerId !== callerId)) return { kind: 'not_found' };
    if (TERMINAL.has(lease.state)) {
      if (lease.endPromise) await lease.endPromise;
      return { kind: 'ok', body: { ok: true, ...publicLease(lease), restoration: lease.restoration } };
    }
    lease.state = 'ended';
    lease.timer?.();
    lease.heartbeatTimer?.();
    this.#revokeLease(lease);
    this.#byDevice.delete(lease.deviceId);
    this.#restoring.set(lease.deviceId, lease);
    const volumeReleased = this.#releaseVolume(lease, reason);
    const pending = lease.operation;
    lease.endPromise = (async () => {
      if (lease.preparation) {
        await Promise.resolve(lease.preparation).catch(() => {});
        this.#media.end({ callId });
      }
      if (pending) await pending.catch(() => {});
      // The volume goes back first: a write to a TV the restore is powering
      // off would fail.
      await volumeReleased;
      lease.restoration = await this.#restoreOnce(lease);
      this.#event('lease.ended', lease, { reason, outcome: lease.restoration.outcome });
      return { kind: 'ok', body: { ok: true, ...publicLease(lease), restoration: lease.restoration } };
    })();
    return lease.endPromise;
  }

  authorize({ clientId, topic, credential, role, peerId }) {
    if (this.#shares.has(topic)) return this.#shares.authorize({ clientId, topic, credential, role, peerId });
    const record = this.#credentials.get(credential);
    if (!record || record.revoked) return { ok: false, code: 'INVALID_CREDENTIAL' };
    const lease = this.#byCall.get(record.callId);
    if (record.expiresAt <= this.#clock.now() && !lease?.wasActive) return { ok: false, code: 'INVALID_CREDENTIAL' };
    if (!lease || TERMINAL.has(lease.state) || lease.topic !== topic || record.role !== role || record.peerId !== peerId) {
      return { ok: false, code: 'LEASE_MISMATCH' };
    }
    if (record.clientId && record.clientId !== clientId) return { ok: false, code: 'CREDENTIAL_IN_USE' };
    record.clientId = clientId;
    if (role === 'phone' && !record.departing) {
      lease.departure?.();
      lease.departure = null;
    }
    for (const key of lease.sequence.keys()) if (key.startsWith(`${role}:`)) lease.sequence.delete(key);
    lease.participants.set(role, { clientId, peerId, lastSeenAt: this.#clock.now() });
    return { ok: true, callId: lease.callId, role, peerId };
  }

  canSubscribe(clientId, topic) {
    if (this.#shares.has(topic)) return this.#shares.canSubscribe(clientId, topic);
    if (!String(topic).startsWith(HOMELINE_CALL_TOPIC_PREFIX)) return true;
    return [...this.#credentials.values()].some(record => !record.revoked && record.clientId === clientId
      && this.#byCall.get(record.callId)?.topic === topic);
  }

  validateSignal(clientId, message) {
    if (!String(message?.topic).startsWith(HOMELINE_CALL_TOPIC_PREFIX)) return { ok: true, message };
    if (this.#shares.has(message.topic)) {
      const result = this.#shares.signal(clientId, message);
      return result.ok ? { ok: true, message: stripSecrets(message) } : result;
    }
    const record = [...this.#credentials.values()].find(item => !item.revoked && item.clientId === clientId
      && item.callId === message.callId && item.role === message.role && item.peerId === message.peerId);
    const lease = record && this.#byCall.get(record.callId);
    // Rejection details deliberately exclude the payload: SDP and ICE candidates
    // are secrets, but the lease/revision/code are the evidence needed to
    // diagnose a stale reconnect or an out-of-phase peer.
    const reject = code => {
      if (lease) {
        this.#event('signaling.rejected', lease, {
          role: record.role,
          peerRevision: lease.revision.get(record.role) ?? -1,
          reason: code,
          outcome: 'rejected',
        });
      }
      return { ok: false, code };
    };
    // Termination revoked both credentials. Tell only the last participant on
    // this very socket, by private reply to its next heartbeat.
    if (!record && message.type === 'heartbeat') {
      const expired = this.#byCall.get(message.callId);
      const participant = expired?.participants.get(message.role);
      if (TERMINAL.has(expired?.state) && expired.topic === message.topic && expired.attemptId === message.attemptId
        && participant && participant.clientId === clientId && participant.peerId === message.peerId) {
        const { topic, callId, attemptId } = expired;
        return { ...reject('UNAUTHORIZED_SIGNAL'), reply: { type: 'hangup', topic, callId, attemptId, payload: { reason: 'lost' } } };
      }
    }
    if (!lease || lease.topic !== message.topic || TERMINAL.has(lease.state)
      || message.attemptId !== lease.attemptId) return reject('UNAUTHORIZED_SIGNAL');
    if (['stage.change', 'stage.read', 'report', 'level.set'].includes(message.type)) {
      const oversized = JSON.stringify(message).length > CALL_MESSAGE_MAX;
      const previous = lease.stage.item;
      const result = callMessages(lease, record, message.type, oversized ? null : stripSecrets(message.payload), oversized, message.moveId);
      if (!result.ok) reject(result.code);
      else if (previous && previous.opening !== lease.stage.item?.opening && previous.opening === previous.id) {
        this.#shares.close(lease, previous.opening);
      }
      return result;
    }
    const error = acceptSignal(lease, message);
    if (error) return reject(error);
    if (message.type === 'hangup') this.#shares.close(lease);
    lease.participants.set(message.role, { clientId, peerId: message.peerId, lastSeenAt: this.#clock.now() });
    if (message.type === 'heartbeat') this.#refreshActiveState(lease);
    if (message.role === 'tv' && message.type === 'heartbeat') {
      this.#volumeHold?.heartbeat({ deviceId: lease.deviceId, callId: lease.callId });
    }
    if (message.type === 'media-verified' && lease.phase === 'active') {
      lease.timer?.(); this.#armParticipantStale(lease);
      // Duck the TV once both ends hear each other. Idempotent per call, so a
      // reconnect that re-verifies media keeps the first pre-call reading.
      if (this.#kinds[lease.kind].holdsVolume) void this.#volumeHold?.hold({ deviceId: lease.deviceId, callId: lease.callId });
    }
    if (!['candidate', 'heartbeat'].includes(message.type)) {
      this.#event(`signaling.${message.type}`, lease, {
        role: message.role,
        peerRevision: lease.revision.get(message.role),
        outcome: 'accepted',
      });
    }
    return { ok: true, message: stripSecrets(message) };
  }

  disconnect(clientId) {
    this.#shares.disconnect(clientId);
    for (const record of this.#credentials.values()) if (record.clientId === clientId) record.clientId = null;
  }

  get(callId) { const lease = this.#byCall.get(callId); return lease ? publicLease(lease) : null; }
  hasActive(deviceId) { return !!this.#activeForDevice(deviceId); }

  #activeForDevice(deviceId) {
    const callId = this.#byDevice.get(deviceId);
    const lease = callId && this.#byCall.get(callId);
    if (!lease || TERMINAL.has(lease.state)) return null;
    if (!lease.preparing && !lease.wasActive && lease.expiresAt <= this.#clock.now()) { this.#expire(lease); return null; }
    return lease;
  }
  #owned(callId, callerId) {
    const lease = this.#byCall.get(callId);
    return lease && !lease.preparing && !TERMINAL.has(lease.state) && lease.callerId === callerId ? lease : null;
  }
  #mintCredential(lease, role, peerId) {
    const token = this.#identityIssuer.newCredential();
    this.#credentials.set(token, { callId: lease.callId, role, peerId, expiresAt: lease.expiresAt, revoked: false, clientId: null });
    return token;
  }
  #revokeRole(lease, role) {
    for (const [token, item] of this.#credentials) {
      if (item.callId === lease.callId && item.role === role) {
        this.#shares.close(lease);
        this.#credentials.delete(token);
        this.#media?.revoke({ callId: lease.callId }, { role, peerId: item.peerId });
      }
    }
  }
  #revokeLease(lease) {
    this.#shares.close(lease);
    lease.departure?.();
    if (!lease.preparation) this.#media?.end({ callId: lease.callId });
    lease.stage = null;
    lease.report = null;
    lease.openings.clear();
    for (const [token, item] of this.#credentials) {
      if (item.callId === lease.callId) this.#credentials.delete(token);
    }
  }
  #armExpiry(lease) {
    lease.timer?.();
    const delay = Math.max(0, lease.expiresAt - this.#clock.now());
    lease.timer = this.#scheduler.after(delay, () => this.#expire(lease));
  }
  #expire(lease) {
    if (TERMINAL.has(lease.state) || lease.wasActive) return;
    lease.state = 'expired'; this.#byDevice.delete(lease.deviceId); this.#revokeLease(lease);
    this.#restoring.set(lease.deviceId, lease);
    this.#event('lease.expired', lease, { outcome: 'expired' });
    const volumeReleased = this.#releaseVolume(lease, 'expired');
    const pending = lease.operation;
    void (pending ? pending.catch(() => {}) : Promise.resolve()).then(() => volumeReleased)
      .then(() => this.#restoreOnce(lease)).then(result => {
      lease.restoration = result;
      this.#event('device.restored', lease, { outcome: result.outcome, reason: result.reason });
    });
  }
  #refreshActiveState(lease) {
    const now = this.#clock.now();
    const phone = lease.participants.get('phone');
    const tv = lease.participants.get('tv');
    if (phone && tv && now - phone.lastSeenAt <= CALL_HEARTBEAT_STALE_MS && now - tv.lastSeenAt <= CALL_HEARTBEAT_STALE_MS) {
      lease.state = lease.phase === 'active' ? 'active' : lease.state;
    }
    if (lease.phase === 'active') this.#armParticipantStale(lease);
  }
  #armParticipantStale(lease) {
    lease.heartbeatTimer?.();
    const phoneSeenAt = lease.participants.get('phone')?.lastSeenAt ?? this.#clock.now();
    const tvSeenAt = lease.participants.get('tv')?.lastSeenAt ?? this.#clock.now();
    const staleAt = Math.min(phoneSeenAt, tvSeenAt) + CALL_HEARTBEAT_STALE_MS;
    lease.heartbeatTimer = this.#scheduler.after(Math.max(0, staleAt - this.#clock.now()), () => {
      const now = this.#clock.now();
      const phone = lease.participants.get('phone');
      const tv = lease.participants.get('tv');
      if (phone && tv && now - phone.lastSeenAt < CALL_HEARTBEAT_STALE_MS
        && now - tv.lastSeenAt < CALL_HEARTBEAT_STALE_MS) {
        this.#armParticipantStale(lease); return;
      }
      lease.state = 'expired'; lease.phase = 'ended'; this.#byDevice.delete(lease.deviceId); this.#revokeLease(lease);
      this.#restoring.set(lease.deviceId, lease);
      this.#event('lease.participant-stale', lease, { outcome: 'expired' });
      void this.#releaseVolume(lease, 'participant_stale').then(() => this.#restoreOnce(lease)).then(result => {
        lease.restoration = result;
        this.#event('device.restored', lease, { outcome: result.outcome, reason: result.reason });
      });
    });
    lease.heartbeatTimer?.unref?.();
  }
  async #restore(lease) {
    if (lease.preparing || this.#kinds[lease.kind].ring) return { outcome: 'left_on', reason: 'not_replaced' };
    const device = this.#devices.get(lease.deviceId);
    if (!device) return { outcome: 'partial', reason: 'device_missing' };
    try {
      if (lease.callTurnedDeviceOn && isPoweredOn(lease.priorState?.power) === false) {
        const off = await device.powerOff();
        return off?.ok !== true ? { outcome: 'partial', reason: 'power_off_failed' } : { outcome: 'restored', action: 'power_off' };
      }
      const priorUrl = lease.priorState?.content?.currentUrl || lease.priorState?.content?.url;
      const target = parseRestorableContent(priorUrl);
      const actions = [];
      if (target) {
        const loaded = await device.loadContent(target.path, target.query);
        if (loaded?.ok !== true) return { outcome: 'partial', reason: 'content_restore_failed' };
        actions.push('content');
      }
      if (lease.priorState?.content?.screenOn === false) {
        const screen = await device.setScreen?.(false);
        if (!screen || screen.ok === false) return { outcome: 'partial', reason: 'screen_restore_failed', actions };
        actions.push('screen_off');
      }
      if (actions.length) return { outcome: 'restored', action: actions.join('+') };
      return { outcome: 'left_on', reason: lease.priorState?.known ? 'no_restorable_content' : 'prior_state_unknown' };
    } catch (error) { return { outcome: 'partial', reason: error.message }; }
  }
  #restoreOnce(lease) {
    if (lease.restoration) return Promise.resolve(lease.restoration);
    if (lease.restorationPromise) return lease.restorationPromise;
    const promise = this.#restore(lease).then(result => {
      lease.restoration = result;
      return result;
    }).finally(() => {
      if (this.#restoring.get(lease.deviceId) === promise) this.#restoring.delete(lease.deviceId);
      if (lease.restorationPromise === promise) lease.restorationPromise = null;
    });
    lease.restorationPromise = promise;
    this.#restoring.set(lease.deviceId, promise);
    return promise;
  }
  /** Resolves once the held volume is back (or failed, logged); never rejects. */
  #releaseVolume(lease, reason) {
    return Promise.resolve(this.#volumeHold?.release({ deviceId: lease.deviceId, callId: lease.callId, reason }))
      .catch(() => {});
  }
  #event(name, lease, extra = {}) {
    const previousState = lease.lastLoggedState ?? null;
    this.#logger.info?.(`homeline.${name}`, {
      callId: lease.callId, attemptId: lease.attemptId, dispatchId: lease.dispatchId,
      deviceId: lease.deviceId, kind: lease.kind, callerId: lease.callerId, phonePeerId: lease.phonePeerId,
      tvPeerId: lease.tvPeerId, state: lease.state, previousState,
      peerRevision: Math.max(-1, ...lease.revision.values()),
      elapsedMs: this.#clock.now() - lease.createdAt, ...extra,
    });
    lease.lastLoggedState = lease.state;
  }
}

export default CallLeaseService;
