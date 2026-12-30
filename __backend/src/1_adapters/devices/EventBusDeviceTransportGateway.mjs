import { buildCommandEnvelope, buildDeviceStateBroadcast, validateCommandEnvelope } from '#shared-contracts/media/envelopes.mjs';
import { readdressHandoffAck, validateHandoffCommandAck } from '#shared-contracts/media/handoff.mjs';
import { normalizeCapabilities } from '#shared-contracts/media/capabilities.mjs';
import { COMMAND_HANDLER_PRESENCE_TOPIC_PREFIX, DEVICE_ACK_TOPIC, DEVICE_START_TOPIC, DEVICE_STATE_TOPIC, HOMELINE_TOPIC, SCREEN_COMMAND_TOPIC, parseDeviceTopic } from '#shared-contracts/media/topics.mjs';
import { ERROR_CODES } from '#shared-contracts/media/errors.mjs';

/** A page only takes what is addressed to it. */
const forPage = (envelope, page) => (envelope?.targetDevice && envelope.targetDevice !== page ? { ...envelope, targetDevice: page } : envelope);
const shortText = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200;
/** The app a screen says is open on it, and the game session in it. */
const openAppOf = (app) => (shortText(app?.id) ? { app: {
  id: app.id, ...(shortText(app.sessionId) ? { sessionId: app.sessionId } : {}), ...(shortText(app.title) ? { title: app.title } : {}),
} } : {});

/** Every device is one page, known by the device's own id. */
const ONE_PAGE_EACH = { pageOf: id => id, addressOf: id => id, placeOf: id => id, deviceOf: id => id, heardAs: id => [id], isInside: () => false, settled: () => null };

export class EventBusDeviceTransportGateway {
  #eventBus; #broadcastEvent; #setTimer; #clearTimer; #screens;
  /** @param {object} [deps.screens] DeviceScreens: which page a command goes to, and what a page's word counts for */
  constructor({ eventBus, broadcastEvent = null, screens = ONE_PAGE_EACH, setTimer = setTimeout, clearTimer = clearTimeout }) {
    this.#eventBus = eventBus; this.#broadcastEvent = broadcastEvent; this.#setTimer = setTimer; this.#clearTimer = clearTimer; this.#screens = screens;
  }
  buildCommand(command) { return buildCommandEnvelope(command); }
  validateCommand(command) { return validateCommandEnvelope(command); }

  sendCommand(deviceId, command, { timeoutMs = 5000 } = {}) {
    const commandId = command.commandId;
    const validation = this.validateCommand(command);
    if (!validation.valid) {
      return Promise.resolve({ ok: false, commandId, code: 'INVALID_ENVELOPE', error: validation.errors[0] || 'Invalid command envelope' });
    }
    return new Promise((resolve) => {
      let unsubscribe = null; let timer = null; let settled = false; let place = null;
      const cleanup = () => { if (settled) return; settled = true; if (timer != null) this.#clearTimer(timer); try { unsubscribe?.(); } catch {} };
      const finish = (payload) => {
        if (settled || payload?.commandId !== commandId) return;
        // A receipt proves only delivery for legacy commands. Handoff must
        // carry a matching owner-produced typed result before it can settle.
        if (command.command === 'handoff' && !validateHandoffCommandAck(command, payload, { target: { kind: 'device', id: place } }).valid) return;
        cleanup();
        const { handoff } = readdressHandoffAck(payload, place, this.#screens.isInside(deviceId) ? place : this.#screens.deviceOf(deviceId));
        resolve({ ok: payload.ok === true, commandId,
          ...(payload.appliedAt !== undefined ? { appliedAt: payload.appliedAt } : {}),
          ...(payload.error !== undefined ? { error: payload.error } : {}),
          ...(payload.code !== undefined ? { code: payload.code } : {}),
          ...(handoff !== undefined ? { handoff } : {}),
          ...(payload.appliedAs !== undefined ? { appliedAs: payload.appliedAs } : {}),
          ...(payload.requestedOp !== undefined ? { requestedOp: payload.requestedOp } : {}),
          ...(payload.note !== undefined ? { note: payload.note } : {}) });
      };
      if (typeof this.#eventBus?.subscribePattern !== 'function') {
        resolve({ ok: false, code: 'BUS_MISCONFIGURED', error: 'eventBus lacks subscribePattern' }); return;
      }
      timer = this.#setTimer(() => { cleanup(); resolve({ ok: false, code: ERROR_CODES.DEVICE_REFUSED, error: 'Timeout waiting for ack', commandId }); }, timeoutMs);
      const send = () => {
        if (settled) return;
        // The screen that is meant now answers, also if another one becomes the main one meanwhile.
        place = this.#screens.placeOf(deviceId);
        const page = this.#screens.pageOf(place);
        const answersOn = DEVICE_ACK_TOPIC(place);
        unsubscribe = this.#eventBus.subscribePattern((topic) => topic === answersOn, finish);
        try {
          const publish = this.#eventBus.broadcast?.bind(this.#eventBus) ?? this.#eventBus.publish?.bind(this.#eventBus);
          if (!publish) throw new Error('eventBus has no broadcast/publish method');
          publish(SCREEN_COMMAND_TOPIC(page), forPage(command, page));
        } catch (error) { cleanup(); resolve({ ok: false, code: 'BUS_PUBLISH_ERROR', error: error.message || 'publish failed' }); }
      };
      // While two screens change places it is not sent to the one being left; the time limit runs on.
      const moved = this.#screens.settled(deviceId);
      if (moved) moved.then(send); else send();
    });
  }

  waitForStateChange(deviceId, predicate, timeoutMs) {
    if (!deviceId || typeof deviceId !== 'string') return Promise.reject(new Error('deviceId required'));
    if (typeof predicate !== 'function') return Promise.reject(new Error('predicate must be a function'));
    return this.#waitForTopic(DEVICE_STATE_TOPIC(deviceId), (payload) => {
      // `unsure` replays a silent device's last snapshot; it cannot satisfy a wait.
      if (payload?.reason === 'unsure') return undefined;
      const snapshot = payload?.snapshot; return snapshot && predicate(snapshot) ? snapshot : undefined;
    }, timeoutMs, `waitForStateChange timed out after ${timeoutMs}ms for ${deviceId}`, 'STATE_WAIT_TIMEOUT');
  }

  #waitForTopic(topic, project, timeoutMs, message, code) {
    return new Promise((resolve, reject) => {
      let unsubscribe = null; let timer = null;
      const cleanup = () => { if (timer) this.#clearTimer(timer); try { unsubscribe?.(); } catch {} };
      if (typeof this.#eventBus?.subscribePattern !== 'function') { reject(new Error('eventBus lacks subscribePattern')); return; }
      unsubscribe = this.#eventBus.subscribePattern((candidate) => candidate === topic, (payload) => {
        let result; try { result = project(payload); } catch { return; }
        if (result === undefined) return; cleanup(); resolve(result);
      });
      timer = this.#setTimer(() => { cleanup(); const error = new Error(message); error.code = code; reject(error); }, timeoutMs);
    });
  }

  /** @param {boolean} [options.everyScreen] also each screen of a device with several, by its address */
  subscribeDeviceStates(listener, { everyScreen = false } = {}) {
    if (typeof this.#eventBus?.subscribePattern !== 'function') return null;
    return this.#eventBus.subscribePattern((topic) => parseDeviceTopic(topic)?.kind === 'device-state',
      (payload, topic) => (everyScreen || !this.#screens.isInside(payload?.deviceId)) && listener({ deviceId: payload?.deviceId, snapshot: payload?.snapshot, reason: payload?.reason, ts: payload?.ts, topic }));
  }
  /** WakeAndLoad `wake-progress` events on homeline:<deviceId> (RQ-HOUSE-04): the only thing that topic carries. */
  subscribeWakeProgress(listener) {
    if (typeof this.#eventBus?.subscribePattern !== 'function') return () => {};
    return this.#eventBus.subscribePattern(
      (topic) => parseDeviceTopic(topic)?.kind === 'homeline',
      (payload, topic) => { if (payload?.type === 'wake-progress') listener(parseDeviceTopic(topic).deviceId, payload); },
    );
  }
  publishStartStatus(deviceId, status) {
    const publish = this.#eventBus.broadcast?.bind(this.#eventBus) ?? this.#eventBus.publish?.bind(this.#eventBus);
    return publish?.(DEVICE_START_TOPIC(deviceId), status);
  }
  publishDeviceState({ deviceId, snapshot, reason, ts, ageMs }) {
    const publish = (this.#screens.isInside(deviceId) ? null : this.#eventBus.broadcast?.bind(this.#eventBus)) ?? this.#eventBus.publish?.bind(this.#eventBus);
    // `ageMs`: how long ago the device was last heard (server clock), as the subscribe replay carries it.
    return publish?.(DEVICE_STATE_TOPIC(deviceId), {
      ...buildDeviceStateBroadcast({ deviceId, snapshot, reason, ts }),
      ...(Number.isFinite(ageMs) ? { ageMs } : {}),
    });
  }
  subscribeHandlerActivity(listener) {
    return this.#eventBus.onClientMessage((_clientId, message) => {
      const topic = message?.topic; if (typeof topic !== 'string') return;
      if (topic.startsWith(COMMAND_HANDLER_PRESENCE_TOPIC_PREFIX)) {
        const deviceId = message.deviceId || topic.slice(COMMAND_HANDLER_PRESENCE_TOPIC_PREFIX.length);
        if (deviceId) for (const id of this.#screens.heardAs(deviceId)) listener({ kind: 'presence', deviceId: id, online: message.online !== false, capabilities: normalizeCapabilities(message.capabilities) });
      } else if (topic === 'device-ack' && message.deviceId) {
        for (const deviceId of this.#screens.heardAs(message.deviceId)) listener({ kind: 'ack', deviceId, commandId: message.commandId });
      }
    });
  }
  subscribeScreenPresence(listener) {
    return this.#eventBus.onClientMessage((clientId, message) => {
      if (message?.type !== 'screen.presence' || !message.deviceId) return;
      const value = message.scene;
      const scene = value && ['home','art','active','media','other'].includes(value.kind) &&
        typeof value.ready === 'boolean' && (value.ref === undefined || typeof value.ref === 'string') &&
        (value.paused === undefined || typeof value.paused === 'boolean') &&
        (value.visitId === undefined || (typeof value.visitId === 'string' && value.visitId.length > 0 && value.visitId.length <= 128))
        ? {kind:value.kind,ready:value.ready,...(value.ref !== undefined ? {ref:value.ref} : {}),...(value.paused !== undefined ? {paused:value.paused} : {}),...(value.visitId !== undefined ? {visitId:value.visitId} : {}),...openAppOf(value.app)} : null;
      listener({
        clientId,
        deviceId: message.deviceId,
        countsFor: this.#screens.heardAs(message.deviceId),
        ...(scene ? {scene} : {}),
        active: message.active === true,
        playing: message.playing === true,
      });
    });
  }
  subscribeScreenDisconnections(listener) {
    return this.#eventBus.onClientDisconnection((clientId) => listener(clientId));
  }
  /** Subscribers on the topic every command to the device goes on (`screen:<id>`); null when the bus cannot count them. */
  screenSubscriberCount(deviceId) {
    if (typeof this.#eventBus?.getTopicSubscriberCount !== 'function') return null;
    return this.#eventBus.getTopicSubscriberCount(SCREEN_COMMAND_TOPIC(this.#screens.pageOf(this.#screens.placeOf(deviceId))));
  }
  /**
   * Deliver an already-built command envelope to the device: `screen:<id>`, the one topic every command goes on
   * (remote-control protocol step 6). `homeline:<id>` carries only wake-progress.
   */
  publishScreenCommand(deviceId, envelope) {
    const emit = this.#broadcastEvent ?? ((payload) => this.#eventBus.broadcast(payload.topic, payload));
    const page = this.#screens.pageOf(this.#screens.placeOf(deviceId));
    emit({ topic: SCREEN_COMMAND_TOPIC(page), ...forPage(envelope, page) });
  }
  /**
   * The ONE ack wait: the answer to one command on `device-ack:<id>`, the same topic sendCommand waits on (an inbound
   * device-ack frame is republished there by the client ingress). Resolves with the ack frame, rejects when none
   * arrives in time; null when the bus cannot subscribe.
   */
  awaitCommandAck(deviceId, commandId, timeoutMs) {
    if (typeof this.#eventBus?.subscribePattern !== 'function') return null;
    const answersOn = DEVICE_ACK_TOPIC(this.#screens.placeOf(deviceId));
    return new Promise((resolve, reject) => {
      let unsubscribe = null; let timer = null; let settled = false;
      const cleanup = () => { settled = true; if (timer != null) this.#clearTimer(timer); try { unsubscribe?.(); } catch {} };
      unsubscribe = this.#eventBus.subscribePattern((topic) => topic === answersOn, (payload) => {
        if (settled || payload?.commandId !== commandId) return;
        cleanup(); resolve(payload);
      });
      timer = this.#setTimer(() => { if (settled) return; cleanup(); reject(new Error(`waitForMessage timed out after ${timeoutMs}ms`)); }, timeoutMs);
    });
  }
  canObserveDeviceState() { return typeof this.#eventBus?.subscribe === 'function'; }
  /** One device's state broadcasts ({ deviceId, snapshot, ... }); returns the unsubscribe. */
  subscribeDeviceState(deviceId, listener) {
    return this.#eventBus.subscribe(DEVICE_STATE_TOPIC(deviceId), listener);
  }
  async deliverQueue({ deviceId, commandId, params, awaitAck = false, timeoutMs = 4000 }) {
    const moved = this.#screens.settled(deviceId);
    if (moved) await moved;
    const envelope = this.buildCommand({ targetDevice: deviceId, command: 'queue', commandId, params });
    if (!awaitAck) { this.publishScreenCommand(deviceId, envelope); return { ok: true }; }
    const startedAt = Date.now();
    const ack = this.awaitCommandAck(deviceId, commandId, timeoutMs);
    if (!ack) { const error = new Error('eventBus lacks subscribePattern'); error.code = 'BUS_MISCONFIGURED'; throw error; }
    try { this.publishScreenCommand(deviceId, envelope); } catch (error) { ack.catch(() => {}); throw error; }
    await ack;
    return { ok: true, ackMs: Date.now() - startedAt };
  }
  publishProgress({ deviceId, ...progress }) {
    const emit = this.#broadcastEvent ?? ((payload) => this.#eventBus.broadcast(payload.topic, payload));
    emit({ topic: HOMELINE_TOPIC(deviceId), type: 'wake-progress', ...progress });
  }
  watchPlayback({ expectedContentIds, timeoutMs, onConfirmed, onTimeout }) {
    let settled = false; let timer;
    const unsubscribe = this.#eventBus?.subscribe?.('playback.log', (payload) => {
      if (settled || !payload?.contentId) return;
      const incoming = payload.contentId;
      if (!expectedContentIds.some((expected) => incoming === expected || incoming.startsWith(`${expected}:`) || expected.startsWith(`${incoming}:`))) return;
      settled = true; this.#clearTimer(timer); unsubscribe?.(); onConfirmed?.(incoming);
    });
    if (!unsubscribe) return () => {};
    timer = this.#setTimer(() => { if (settled) return; settled = true; unsubscribe?.(); onTimeout?.(); }, timeoutMs); timer?.unref?.();
    return () => { settled = true; this.#clearTimer(timer); unsubscribe?.(); };
  }
}
export default EventBusDeviceTransportGateway;
