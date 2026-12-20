/**
 * PhoneNfcTapIngress: a sticker tapped with the phone enters the house as an NFC
 * tap at the `phone` reader location, carrying who tapped it.
 *
 *   handleTap({deviceId, uid, tapId, lockState, proof})
 *     -> {ok, status, label?, response?, challenge?, code?}
 *
 * The phone is the reader; the sticker's binding (TagBinding) decides what it
 * means. The actor is the device's owner (devices.yml `owner:`), never a value the
 * phone sends. The tap reaches TriggerDispatchService as
 * `TriggerEvent {source: nfc, location: phone, value: uid, meta: {actor, transport:
 * 'phone', tapId, lockState, biometric}}`, with the `phone` location's own secret,
 * which only this ingress holds (so the GET trigger route cannot fire a sticker as
 * the phone without it).
 *
 * `require: biometric`: a tap without a proof is answered CONFIRMATION_REQUIRED with a
 * single-use challenge (device trust, context `nfc:tap`, subject the tapId). The phone
 * signs it with its biometric key and sends the same tap again with `proof`; a proof
 * that does not verify is PROOF_REFUSED with device trust's code (NONCE_USED for a
 * replay). `biometric` is set on the event only after a proof verified.
 *
 * A tap is answered once per tapId: a final answer is kept for two minutes, so the
 * phone's retry after a lost reply gets the same answer and fires nothing again. A
 * refusal that asks for more (unlock, a proof) is not kept, since its retry is the
 * point. A tap that carries a proof is never answered from that memory: its proof is
 * checked first, so a replayed body is refused NONCE_USED (and the phone does not
 * retry a proof, whose nonce is single-use).
 *
 * Every answer carries `response`, the card the phone shows (PhoneResponse): the
 * sticker's `phone_response`, or one made here for the outcome.
 *
 * An admin phone (devices.yml `nfc_admin`, see PhoneNfcTagAdmin) administers a tag
 * that is not a sticker instead of playing it: the answer is status `admin` with the
 * admin view's data, and nothing is dispatched. A sticker fires as it always did.
 *
 * Statuses: triggered, debounced, unknown, admin, CONDITION_NOT_MET, UNLOCK_REQUIRED,
 * CONFIRMATION_REQUIRED, PROOF_REFUSED, BAD_REQUEST, NOT_SET_UP, FAILED.
 *
 * @module device-dispatch/application/PhoneNfcTapIngress
 */
import { completeUid } from './NfcTagManager.mjs';
import { TriggerEvent } from '../domain/TriggerEvent.mjs';
import { canonicalizeNfcUid } from '../domain/nfcUid.mjs';
import { phoneNotice } from '../domain/PhoneResponse.mjs';

export const PHONE_TAP_CONTEXT = 'nfc:tap';
const TAP_ID = /^[A-Za-z0-9_-]{8,64}$/;
const LOCK_STATES = new Set(['locked', 'unlocked', 'unknown']);
const KEEP_MS = 120_000;
const KEEP_MAX = 200;
/** Answers that ask the phone to try again with more: never kept for the tapId. */
const RETRY_STATUSES = new Set(['admin', 'UNLOCK_REQUIRED', 'CONFIRMATION_REQUIRED', 'PROOF_REFUSED', 'BAD_REQUEST', 'NOT_SET_UP']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export class PhoneNfcTapIngress {
  #nfcUsage;
  #dispatch; #tagAdmin; #location; #locationToken; #ownerOf; #issueChallenge; #verifyProof; #clock; #logger;
  #answers = new Map();
  #inFlight = new Map();

  /**
   * @param {Object} deps
   * @param {{handleEvent: Function}} deps.triggerDispatchService
   * @param {(deviceId: string) => string|null} deps.ownerOf - devices.yml `owner:`
   * @param {() => string|null} [deps.locationToken] - the reader location's secret (sources.yml guards.authenticate)
   * @param {string} [deps.location] - the trigger location taps arrive at
   * @param {(input: {deviceId: string, context: string, subject: string}) => {ok: boolean, challenge?: Object, code?: string}} [deps.issueChallenge]
   *   device trust's single-use challenge
   * @param {(input: {deviceId: string, context: string, subject: string, proof: Object, needs: string}) => Promise<{ok: boolean, actor?: Object, code?: string}>} [deps.verifyProof]
   *   device trust's proof check
   * @param {() => number} [deps.clock]
   * @param {{isAdmin: Function, describe: Function}|null} [deps.tagAdmin] PhoneNfcTagAdmin: an admin phone administers a tag, not plays it
   * @param {Object} [deps.logger]
   */
  constructor({
    nfcUsage = null, triggerDispatchService, tagAdmin = null, ownerOf, locationToken = () => null, location = 'phone',
    issueChallenge = null, verifyProof = null, clock = () => Date.now(), logger = console,
  }) {
    if (typeof triggerDispatchService?.handleEvent !== 'function') throw new TypeError('PhoneNfcTapIngress requires triggerDispatchService');
    if (typeof ownerOf !== 'function') throw new TypeError('PhoneNfcTapIngress requires ownerOf');
    this.#nfcUsage = nfcUsage;
    this.#dispatch = triggerDispatchService;
    this.#tagAdmin = tagAdmin;
    this.#ownerOf = ownerOf;
    this.#locationToken = locationToken;
    this.#location = location;
    this.#issueChallenge = issueChallenge;
    this.#verifyProof = verifyProof;
    this.#clock = clock;
    this.#logger = logger;
  }

  /**
   * @param {{deviceId: string, uid?: unknown, tapId?: unknown, lockState?: unknown, proof?: unknown}} tap
   */
  async handleTap({ deviceId, uid, tapId, lockState, edit = false, runRevision, proof = null, authorize = null } = {}) {
    const canonical = typeof uid === 'string' ? canonicalizeNfcUid(uid) : null;
    if (!canonical) return this.#bad('uid must be the tag id');
    if (typeof tapId !== 'string' || !TAP_ID.test(tapId)) return this.#bad('tapId must be 8-64 letters, digits, "-" or "_"');
    const lock = lockState == null ? 'unknown' : lockState;
    if (!LOCK_STATES.has(lock)) return this.#bad('lockState must be locked, unlocked or unknown');
    if (proof !== null && !isPlainObject(proof)) return this.#bad('proof must be an object');

    if (typeof edit !== 'boolean' || (edit && (runRevision !== undefined || proof)) ||
      (runRevision !== undefined && (typeof runRevision !== 'string' || !/^[a-f0-9]{32}$/.test(runRevision)))) return this.#bad('Invalid inspection');
    if (edit || runRevision !== undefined) {
      try { completeUid(uid); } catch { return this.#bad('Invalid UID'); }
    }
    // A second transport attempt can arrive before the receipt is stored.
    // Queue only the same tap and recheck its principal and grants each time.
    const key = JSON.stringify([deviceId,tapId]);
    const perform = () => this.#authorizeTap({deviceId,uid,canonical,tapId,lock,proof,edit,runRevision,authorize});
    const pending = (this.#inFlight.get(key) ?? Promise.resolve()).then(perform,perform);
    this.#inFlight.set(key,pending);
    try { return await pending; }
    finally { if (this.#inFlight.get(key) === pending) this.#inFlight.delete(key); }
  }

  async #authorizeTap({deviceId,uid,canonical,tapId,lock,proof,edit,runRevision,authorize}) {
    let userId = null;
    try { userId = this.#ownerOf(deviceId) ?? null; } catch { userId = null; }
    const current = () => this.#ownerOf(deviceId) === userId;
    const run = effect => authorize ? authorize({ ownerKey: userId, current, operationId: tapId }, effect) : effect({});
    return run(async ({ authorizeAdditional, partition = null, grants }) => {
      if (edit || runRevision !== undefined) {
        if (!this.#tagAdmin?.isAdmin(deviceId)) return {ok:false,status:'NOT_ADMIN'};
        const inspect = async () => {
          if (edit) {
            const view = await this.#tagAdmin.describe({deviceId,uid,edit,grants});
            return view ? this.#adminAnswer(view) : this.#bad('Invalid inspection');
          }
          return this.#tap({deviceId,canonical,tapId,lock,proof,userId,authorizeAdditional,partition,run,runRevision,grants});
        };
        return authorizeAdditional ? authorizeAdditional('nfc.tags.read',inspect) : inspect();
      }
      return this.#tap({ grants,deviceId, canonical, tapId, lock, proof, userId, authorizeAdditional, partition, run });
    });
  }

  async #tap({ grants,runRevision,deviceId, canonical, tapId, lock, proof, userId, authorizeAdditional, partition, run }) {
    const adminPhone = this.#tagAdmin?.isAdmin(deviceId) === true;
    const cacheId = JSON.stringify([deviceId, partition]);
    const subject = runRevision ? `run:${canonical}:${tapId}:${runRevision}` : tapId;
    const validRun = () => !runRevision || (this.#tagAdmin.isAdmin(deviceId) && this.#tagAdmin.isAction(canonical,runRevision));
    if (!validRun()) return {ok:false,status:'STALE_REVISION'};
    const kept = proof ? null : this.#kept(cacheId, tapId);
    if (kept) {
      this.#logger.info?.('nfc.phone.tap', { deviceId, tapId, lockState: lock, status: kept.answer.status, replayed: true });
      if (kept.uid !== canonical || kept.lockState !== lock || kept.proved) return this.#bad('tapId already used for another tap');
      if (kept.answer.status === 'admin') {
        // A previously administered tap never becomes an execution on retry.
        // Refresh its view only under the current read grant and eligibility.
        return this.#project({ ok: true, status: 'admin', response: phoneNotice('Tag scanned') },
          authorizeAdditional, async () => {
            const view = await this.#tagAdmin?.describe({ deviceId, uid: canonical, grants });
            return view ? this.#adminAnswer(view) : { ok: true, status: 'admin', response: phoneNotice('Tag scanned') };
          });
      }
      // Receipt protection follows the original administration eligibility as
      // well as the current phone. Disabling nfc_admin cannot declassify a
      // cached receipt, while ordinary submit-only phones keep normal feedback.
      kept.requiresRead ||= adminPhone;
      return this.#project(kept.answer, kept.requiresRead ? authorizeAdditional : null);
    }

    if (adminPhone && !this.#tagAdmin.isAction(canonical)) {
      if (proof || runRevision) return this.#bad('Tag changed');
      let view = null;
      const describe = () => this.#tagAdmin.describe({ deviceId, uid: canonical, grants });
      try { view = authorizeAdditional ? await authorizeAdditional('nfc.tags.read', describe) : await describe(); }
      catch (err) {
        if (authorizeAdditional && err.accessDecision?.effect !== 'deny') throw err;
        this.#logger.error?.('nfc.phone.admin.describe_failed', { deviceId, tapId, code: err?.code });
      }
      if (!view) return {ok:false,status:'NOT_ADMIN'};
      // The read permission only describes. Inbox observation belongs to
      // the separately authorized submission, including on replay.
      if (typeof this.#tagAdmin.noteUnknownScan === 'function') {
        const recorded = await run(async ({ partition: currentPartition = null }) => {
          if (partition !== currentPartition) return false;
          await this.#tagAdmin.noteUnknownScan({ deviceId, uid: canonical });
          return true;
        });
        if (!recorded) return this.#bad('Device enrollment changed');
      }
      await this.#nfcUsage?.recordUse({ uid: canonical, eventId: tapId, reader: deviceId, kind: view.kind, outcome: 'previewed', atMs: this.#clock() });
      const answer = this.#adminAnswer(view);
      this.#finish(deviceId, tapId, canonical, lock, answer, null, false, cacheId);
      this.#keep(cacheId, tapId, { answer: { ok: true, status: 'admin' }, uid: canonical, lockState: lock, proved: false });
      return this.#project(answer, authorizeAdditional);
    }

    // Keep the ordinary tap proof subject unchanged, but bind dispatch to
    // the assignment recognized before proof verification and authorization.
    const dispatchRevision = runRevision ?? (adminPhone ? this.#tagAdmin.actionRevision(canonical) : undefined);
    let biometric = false;
    if (proof) {
      if (!this.#verifyProof) return this.#finish(deviceId, tapId, canonical, lock, { ok: false, status: 'PROOF_REFUSED', code: 'PROOF_UNSUPPORTED' });
      const verdict = await this.#verifyProof({ deviceId, context: PHONE_TAP_CONTEXT, subject, proof, needs: 'biometric' });
      if (!verdict?.ok) {
        return this.#finish(deviceId, tapId, canonical, lock, {
          ok: false, status: 'PROOF_REFUSED', code: verdict?.code ?? 'PROOF_INVALID',
          response: phoneNotice('Fingerprint not accepted'),
        });
      }
      biometric = verdict.actor?.biometric === true;
    }

    let token = null;
    try { token = this.#locationToken() ?? null; } catch { token = null; }
    const event = TriggerEvent.create({
      source: 'nfc',
      location: this.#location,
      value: canonical,
      meta: { actor: { userId, deviceId }, transport: 'phone', tapId, lockState: lock, biometric },
    });
    return run(async ({ partition: currentPartition = null }) => {
      if (partition !== currentPartition) return this.#bad('Device enrollment changed');
      if (!validRun() || (adminPhone && !this.#tagAdmin.isAction(canonical, dispatchRevision))) return {ok:false,status:'STALE_REVISION'};
      const outcome = await this.#dispatch.handleEvent(event, { token, ...(dispatchRevision ? { runRevision: dispatchRevision } : {}) });
      if (outcome?.code === 'STALE_REVISION') return { ok: false, status: 'STALE_REVISION' };
      const answer = this.#answer(outcome, { deviceId, subject, tapId, biometric, proved: !!proof });
      const requiresRead = adminPhone || this.#tagAdmin?.isAdmin(deviceId) === true;
      this.#finish(deviceId, tapId, canonical, lock, answer, outcome, !!proof, cacheId, requiresRead);
      return this.#project(answer, requiresRead ? authorizeAdditional : null);
    });
  }

  #adminAnswer(view) {
    const title = view.mapping?.title ?? 'New tag, not mapped';
    return { ok: true, status: 'admin', admin: view, response: phoneNotice(title, { timeoutSec: 0 }) };
  }

  async #project(answer, authorizeAdditional, materialize = () => answer) {
    if (!authorizeAdditional) return materialize();
    try { return await authorizeAdditional('nfc.tags.read', materialize); }
    catch (error) {
      if (error.accessDecision?.effect !== 'deny') throw error;
      const { label, response, admin, ...safe } = answer;
      // Preserve challenge and proof status. An execution receipt only needs
      // a generic card when the read grant cannot expose the sticker details.
      if (response) safe.response = phoneNotice(answer.ok ? 'Done' : 'Sticker response',
        { vibration: answer.ok ? 'tick' : undefined });
      return safe;
    }
  }

  #answer(outcome, { deviceId, subject, tapId, biometric, proved }) {
    const label = outcome?.label ?? null;
    const named = label || 'Sticker';
    if (outcome?.ok && outcome.debounced) {
      return { ok: true, status: 'debounced', label, response: phoneNotice(`${named}: already sent`, { attention: 'passive' }) };
    }
    if (outcome?.ok) {
      return { ok: true, status: 'triggered', label, response: outcome.phoneResponse ?? phoneNotice(label || 'Done', { vibration: 'tick' }) };
    }
    switch (outcome?.code) {
      case 'TRIGGER_NOT_REGISTERED':
        return { ok: false, status: 'unknown', response: phoneNotice('New sticker noted', { body: 'Name it at home to give it a job.' }) };
      case 'CONDITION_NOT_MET':
        return { ok: false, status: 'CONDITION_NOT_MET', label, response: phoneNotice(`${named}: not now`) };
      case 'UNLOCK_REQUIRED':
        return { ok: false, status: 'UNLOCK_REQUIRED', label, response: phoneNotice('Unlock to use this sticker') };
      case 'CONFIRMATION_REQUIRED': {
        // A verified biometric that still does not meet it cannot be fixed by asking again.
        if (biometric || proved || !this.#issueChallenge) {
          return { ok: false, status: 'FAILED', code: 'CONFIRMATION_UNAVAILABLE', label, response: phoneNotice(`${named} needs a fingerprint`) };
        }
        const issued = this.#issueChallenge({ deviceId, context: PHONE_TAP_CONTEXT, subject });
        if (!issued?.ok) {
          return { ok: false, status: 'FAILED', code: issued?.code ?? 'CHALLENGE_FAILED', label, response: phoneNotice(`${named} did not work`) };
        }
        return { ok: false, status: 'CONFIRMATION_REQUIRED', code: 'CONFIRMATION_REQUIRED', label, challenge: subject === tapId ? issued.challenge : {...issued.challenge,subject} };
      }
      case 'LOCATION_NOT_FOUND':
      case 'AUTH_FAILED':
      case 'UNKNOWN_MODALITY':
        this.#logger.error?.('nfc.phone.not_set_up', { location: this.#location, code: outcome.code });
        return { ok: false, status: 'NOT_SET_UP', code: outcome.code, response: phoneNotice('Stickers are not set up at home') };
      default:
        return { ok: false, status: 'FAILED', code: outcome?.code ?? 'TRIGGER_FAILED', label, response: phoneNotice(`${named} did not work`) };
    }
  }

  #finish(deviceId, tapId, uid, lockState, answer, outcome = null, proved = false, cacheId = deviceId, requiresRead = false) {
    this.#logger.info?.('nfc.phone.tap', {
      deviceId, tapId, lockState, status: answer.status, code: answer.code ?? null,
      dispatchId: outcome?.dispatchId ?? null,
    });
    if (!RETRY_STATUSES.has(answer.status)) this.#keep(cacheId, tapId, { answer, uid, lockState, proved, requiresRead });
    return answer;
  }

  #bad(message) {
    return { ok: false, status: 'BAD_REQUEST', code: 'BAD_REQUEST', message };
  }

  #kept(deviceId, tapId) {
    const key = `${deviceId}:${tapId}`;
    const entry = this.#answers.get(key);
    if (!entry) return null;
    if (this.#clock() - entry.at > KEEP_MS) {
      this.#answers.delete(key);
      return null;
    }
    return entry.answer;
  }

  #keep(deviceId, tapId, answer) {
    const now = this.#clock();
    for (const [key, entry] of this.#answers) {
      if (now - entry.at > KEEP_MS || this.#answers.size >= KEEP_MAX) this.#answers.delete(key);
      else break;
    }
    this.#answers.set(`${deviceId}:${tapId}`, { at: now, answer });
  }
}

export default PhoneNfcTapIngress;
