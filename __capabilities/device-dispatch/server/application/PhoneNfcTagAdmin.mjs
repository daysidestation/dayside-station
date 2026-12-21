/**
 * Device policy, proof and replay boundary for the shared NFC manager.
 * A revision selects the typed mutation protocol. Only legacy media operations
 * retain the original subject and mapped/removed response shape.
 */
import { completeUid, normalizeCommand, mutationSubject, NfcTagManager } from './NfcTagManager.mjs';
import { canonicalizeNfcUid } from '../domain/nfcUid.mjs';
import { phoneNotice } from '../domain/PhoneResponse.mjs';

export const PHONE_ADMIN_CONTEXT = 'nfc:admin';
const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
// Short on purpose: the id rides in a proof's subject, which is one line of at most 200 characters.
const CONTENT_ID = /^([a-z][a-z0-9_-]{0,15}):([^\s:][^\s]{0,62})$/i;
const LOCK_STATES = new Set(['locked', 'unlocked', 'unknown']);
const OPS = new Set(['map', 'remove']);
const LEVELS = new Set(['none', 'unlock', 'biometric']);
const KEEP_MS = 120_000;
const KEEP_MAX = 200;
const RETRY_STATUSES = new Set(['UNLOCK_REQUIRED', 'CONFIRMATION_REQUIRED', 'PROOF_REFUSED', 'BAD_REQUEST']);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `plex:620681` -> {key: 'plex', value: 620681}; a number-looking id is written as a number, as books.yml has it. */
export function splitContentId(contentId) {
  const m = typeof contentId === 'string' ? CONTENT_ID.exec(contentId.trim()) : null;
  if (!m) return null;
  const raw = m[2];
  return { key: m[1].toLowerCase(), value: /^[0-9]{1,15}$/.test(raw) ? Number(raw) : raw };
}

export class PhoneNfcTagAdmin {
  manager;
  #tags; #adminOf; #describeContent; #recordObserved; #issueChallenge; #verifyProof; #clock; #logger;
  #answers = new Map();
  #inFlight = new Map();
  #projections = new WeakMap();

  /**
   * @param {Object} deps
   * @param {{describeNfcTag: Function, setNfcContent: Function, removeNfcContent: Function}} deps.tags the tag registry's admin surface
   * @param {(deviceId: string) => null|{require: 'none'|'unlock'|'biometric'}} deps.adminOf null: not an admin phone
   * @param {(contentId: string) => Promise<{title?: string, thumb?: string}|null>} [deps.describeContent]
   * @param {(uid: string, scannedAt: string) => Promise<unknown>} [deps.recordObserved] noted when an admin phone reads a tag home has never seen
   * @param {Function} [deps.issueChallenge] device trust's single-use challenge
   * @param {Function} [deps.verifyProof] device trust's proof check
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   */
  constructor({
    tags, manager, adminOf, describeContent = async () => null, recordObserved = null, issueChallenge = null, verifyProof = null,
    clock = () => Date.now(), logger = console,
  }) {
    for (const fn of ['describeNfcTag', 'setNfcContent', 'removeNfcContent']) {
      if (typeof tags?.[fn] !== 'function') throw new TypeError(`PhoneNfcTagAdmin requires tags.${fn}`);
    }
    if (typeof adminOf !== 'function') throw new TypeError('PhoneNfcTagAdmin requires adminOf');
    this.manager = manager ?? new NfcTagManager({tags,describeContent});
    this.#tags = tags;
    this.#adminOf = adminOf;
    this.#describeContent = describeContent;
    this.#recordObserved = typeof recordObserved === 'function' ? recordObserved : null;
    this.#issueChallenge = issueChallenge;
    this.#verifyProof = verifyProof;
    this.#clock = clock;
    this.#logger = logger;
  }

  /** Is this device an admin phone? (the tap ingress asks before it dispatches anything) */
  isAdmin(deviceId) {
    return this.#policy(deviceId) !== null;
  }

  /**
   * The admin view's data for a tag a tap just read. Null for a device that is not an
   * admin phone, and for a sticker (it fires as it always did).
   */
  actionRevision(uid) {
    return this.isAction(uid) ? this.#tags.revisionFor(uid) : null;
  }

  isAction(uid, revision) {
    return ['action','sticker'].includes(this.#tags.describeNfcTag(uid).kind)
      && (revision === undefined || this.#tags.revisionFor(uid) === revision);
  }

  async describe({ deviceId, uid, edit = false, grants }) {
    if (!this.isAdmin(deviceId) || (!edit && this.isAction(uid))) return null;
    const context = { householdId:this.manager.householdId, canRead:true, canMap:true, canRemove:true, ...await grants?.() };
    return (await this.manager.handle(context,{op:'read',uid}, { physicalScan: !edit })).admin;
  }

  /** The authorized tap submission records an unknown scan after its read check. */
  async noteUnknownScan({ deviceId, uid }) {
    if (!this.isAdmin(deviceId) || !this.#recordObserved) return;
    const canonical = canonicalizeNfcUid(uid);
    const tag = this.#tags.describeNfcTag(canonical);
    if (!tag.known && tag.kind !== 'sticker') {
      try { await this.#recordObserved(canonical, this.#formatScannedAt(this.#clock())); }
      catch (err) { this.#logger.warn?.('nfc.phone.admin.observe_failed', { deviceId, code: err?.code }); }
    }
  }

  async handle(input = {}) {
    const { deviceId, requestId, op } = input;
    if (!OPS.has(op) || typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) return this.#handle(input);
    // Both protocols share request IDs. Wait for the prior receipt before
    // checking current eligibility, grants, proof and the bound subject.
    const key = JSON.stringify([deviceId, requestId]);
    const perform = () => this.#handle(input);
    const pending = (this.#inFlight.get(key) ?? Promise.resolve()).then(perform, perform);
    this.#inFlight.set(key, pending);
    try { return await pending; }
    finally { if (this.#inFlight.get(key) === pending) this.#inFlight.delete(key); }
  }

  async #handle({ deviceId, requestId, op, uid, revision, personId, trigger, contentId, lockState, proof = null, authorize = null } = {}) {
    const policy = this.#policy(deviceId);
    if (!policy) return { ok: false, status: 'NOT_ADMIN', code: 'NOT_ADMIN', response: phoneNotice('This phone cannot change tags') };

    if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) return this.#bad('Invalid requestId');
    const lock = lockState ?? 'unknown';
    if (!LOCK_STATES.has(lock) || (proof !== null && !isPlainObject(proof))) return this.#bad('Invalid lock or proof');
    const modern = op === 'read' || revision !== undefined || personId !== undefined || trigger !== undefined;
    let command, canonical;
    try {
      if (modern) {
        command = normalizeCommand({ op, uid, revision, personId, trigger, contentId });
        canonical = command.uid;
      } else canonical = completeUid(uid);
    } catch { return this.#bad('Invalid command'); }
    const content = !modern && op === 'map' ? splitContentId(contentId) : null;
    if (!modern && (!OPS.has(op) || (op === 'map' ? !content : contentId !== undefined))) return this.#bad('Invalid media command');
    const cid = content ? contentId.trim() : null;
    const subject = op === 'read' ? null : modern ? mutationSubject(requestId, command) : `${op}:${canonical}:${cid ?? '-'}:${requestId}`;
    const current = () => {
      const fresh = this.#policy(deviceId);
      return fresh?.require === policy.require && fresh.ownerKey === policy.ownerKey;
    };
    const run = effect => authorize ? authorize({ ownerKey: policy.ownerKey, current, operationId: requestId }, effect) : effect({});
    return run(async ({ authorizeAdditional, partition = null, grants }) => {
      if (modern) {
        const context = {householdId:this.manager.householdId,canRead:true,canMap:true,canRemove:true,...await grants?.()};
        if (op === 'read') {
          try { return { ok:true, ...await this.manager.handle(context,command) }; }
          catch (error) {
            if (error.status === 400) return this.#bad('Invalid UID');
            throw error;
          }
        }
        const gate = await this.#gate({deviceId,level:policy.require,lock,proof,subject});
        if (gate) return gate;
        return run(async ({authorizeAdditional:read, partition:again = null}) => {
          if (again !== partition || !current()) return this.#bad('Device enrollment changed');
          const change = async () => {
            const cacheSubject = JSON.stringify([partition,subject]);
            const kept = this.#kept(deviceId,requestId);
            if (kept) return kept.subject === cacheSubject ? kept.answer : this.#bad('Request already used');
            try {
              const answer = {ok:true,...await this.manager.handle(context,command)};
              return this.#finish(deviceId,requestId,canonical,op,answer,{},cacheSubject);
            } catch (err) {
              if (err.status === 409) return {ok:false,status:'STALE_REVISION'};
              if (err.status === 403) return {ok:false,status:'PROTECTED'};
              if (err.status === 400) return this.#bad('Invalid assignment');
              throw err;
            }
          };
          return read ? read('nfc.tags.read',change) : change();
        });
      }
      // Legacy media clients display a generic refusal in a 200 response.
      // Require read access before revealing or changing an assignment.
      const read = async effect => {
        if (!authorizeAdditional) return effect();
        try { return await authorizeAdditional('nfc.tags.read', effect); }
        catch (error) {
          if (error.accessDecision?.effect !== 'deny') throw error;
          return null;
        }
      };
      const gate = await this.#gate({deviceId,level:policy.require,lock,proof,subject});
      if (gate) return gate;
      // Short IDs can reveal a registry entry. Only resolve them inside the read grant.
      const accepted = await read(() => this.manager.acceptsUid(canonical));
      if (accepted === null) return {ok:false,status:'FAILED',code:'READ_REQUIRED'};
      if (!accepted) return this.#bad('Invalid UID');
      let info;
      const describeForWrite = async () => {
        info = await read(() => this.#safeDescribe(cid));
        return info;
      };
      const result = await this.#change({ deviceId, requestId, op, canonical, cid, content,
        subject, run, partition, describeForWrite });
      if (!result.ok) return result;
      const projected = await read(async () => {
        const cached = this.#projections.get(result);
        if (cached) return cached;
        const after = this.#tags.describeNfcTag(canonical);
        const view = op === 'map' ? await this.#view(canonical, after, info ?? undefined)
          : { state: 'unmapped', uid: canonical, note: after.note };
        const response = op === 'map'
          ? phoneNotice(`Mapped: ${view.mapping?.title ?? view.note ?? cid}`, { vibration: 'tick' })
          : phoneNotice('Mapping removed', { vibration: 'tick' });
        const projection = { ...result, admin: view, response };
        this.#projections.set(result, projection);
        return projection;
      });
      if (projected) return projected;
      const { created, changed, ...safe } = result;
      return { ...safe, response: phoneNotice(op === 'map' ? 'Mapped tag' : 'Mapping removed', { vibration: 'tick' }) };
    });
  }

  async #change({ deviceId, requestId, op, canonical, cid, content, subject, run, partition, describeForWrite }) {
    return run(async ({ partition: currentPartition = null }) => {
      if (partition !== currentPartition) return this.#bad('Device enrollment changed');
      const cacheSubject = JSON.stringify([partition, subject]);
      const kept = this.#kept(deviceId, requestId);
      if (kept) {
        if (kept.subject !== cacheSubject) return this.#bad('requestId already used for another change');
        this.#logger.info?.('nfc.phone.admin', { deviceId, requestId, op, status: kept.answer.status, replayed: true });
        return kept.answer;
      }
      const tag = this.#tags.describeNfcTag(canonical);
      const revision = this.#tags.revisionFor(canonical);
      if (!['content','unmapped'].includes(tag.kind) || !tag.editable) return this.#finish(deviceId, requestId, canonical, op, { ok: false, status: 'STICKER_TAG', code: 'STICKER_TAG', response: phoneNotice('Stickers are changed at home') }, {}, cacheSubject);
      if (op === 'remove' && !tag.known) return this.#finish(deviceId, requestId, canonical, op, { ok: false, status: 'UNKNOWN_TAG', code: 'UNKNOWN_TAG', response: phoneNotice('Home has not seen this tag') }, {}, cacheSubject);

      try {
        if (op === 'map') {
          const info = await describeForWrite();
          const out = await run(({ partition: writePartition = null,authorizeAdditional }) => {
            if (writePartition !== partition) return null;
            const save = () => this.#tags.setNfcContent(canonical, content, { revision, noteIfEmpty: info?.title ?? '' });
            return authorizeAdditional ? authorizeAdditional('nfc.tags.read', save) : save();
          });
          if (!out) return this.#bad('Device enrollment changed');
          return this.#finish(deviceId, requestId, canonical, op, {
            ok: true, status: 'mapped', created: out.created,
          }, { created: out.created }, cacheSubject);
        }
        const out = await this.#tags.removeNfcContent(canonical, { revision, scannedAt: this.#formatScannedAt(this.#clock()) });
        return this.#finish(deviceId, requestId, canonical, op, {
          ok: true, status: 'removed', changed: out.removed,
        }, {}, cacheSubject);
      } catch (err) {
        if (err?.accessDecision || ['stale_revision', 'policy_adapter_unavailable', 'store_unreadable'].includes(err?.code)) throw err;
        const code = err?.code;
        if (code === 'STICKER_TAG' || code === 'UNKNOWN_TAG') {
          return this.#finish(deviceId, requestId, canonical, op, { ok: false, status: code, code, response: phoneNotice(code === 'STICKER_TAG' ? 'Stickers are changed at home' : 'Home has not seen this tag') }, {}, cacheSubject);
        }
        if (code === 'STALE_REVISION') return {ok:false,status:code};
        if (code === 'BAD_CONTENT') return this.#bad('contentId is not something a tag can play');
        this.#logger.error?.('nfc.phone.admin.failed', { deviceId, requestId, op, code: err?.code });
        return this.#finish(deviceId, requestId, canonical, op, { ok: false, status: 'FAILED', code: 'WRITE_FAILED', response: phoneNotice('Could not save the change') }, {}, cacheSubject);
      }
    });
  }

  // --- gate ---------------------------------------------------------------

  async #gate({ deviceId, level, lock, proof, subject }) {
    if (level === 'none') return null;
    if (level === 'unlock') {
      if (lock === 'unlocked') return null;
      return { ok: false, status: 'UNLOCK_REQUIRED', code: 'UNLOCK_REQUIRED', response: phoneNotice('Unlock to change tags') };
    }
    // biometric
    if (!proof) {
      if (!this.#issueChallenge) return { ok: false, status: 'FAILED', code: 'CONFIRMATION_UNAVAILABLE', response: phoneNotice('Tag changes need a fingerprint') };
      const issued = this.#issueChallenge({ deviceId, context: PHONE_ADMIN_CONTEXT, subject });
      if (!issued?.ok) return { ok: false, status: 'FAILED', code: issued?.code ?? 'CHALLENGE_FAILED', response: phoneNotice('Could not ask for a fingerprint') };
      return { ok: false, status: 'CONFIRMATION_REQUIRED', code: 'CONFIRMATION_REQUIRED', challenge: { ...issued.challenge, subject } };
    }
    if (!this.#verifyProof) return { ok: false, status: 'PROOF_REFUSED', code: 'PROOF_UNSUPPORTED' };
    const verdict = await this.#verifyProof({ deviceId, context: PHONE_ADMIN_CONTEXT, subject, proof, needs: 'biometric' });
    if (!verdict?.ok) {
      return { ok: false, status: 'PROOF_REFUSED', code: verdict?.code ?? 'PROOF_INVALID', response: phoneNotice('Fingerprint not accepted') };
    }
    return null;
  }

  // --- helpers ------------------------------------------------------------

  #policy(deviceId) {
    let raw = null;
    try { raw = this.#adminOf(deviceId) ?? null; } catch { raw = null; }
    if (!raw) return null;
    return { require: LEVELS.has(raw.require) ? raw.require : 'unlock', ownerKey: raw.ownerKey ?? null };
  }

  async #safeDescribe(contentId) {
    try { return (await this.#describeContent(contentId)) ?? null; } catch { return null; }
  }

  async #view(uid, tag, info = undefined) {
    if (tag.kind !== 'content' || !tag.content) return { state: 'unmapped', uid, note: tag.note ?? null };
    const found = info === undefined ? await this.#safeDescribe(tag.content.contentId) : info;
    const mapping = { contentId: tag.content.contentId, title: found?.title ?? tag.note ?? tag.content.contentId };
    if (found?.thumb) mapping.thumb = found.thumb;
    return { state: 'mapped', uid, note: tag.note ?? null, mapping };
  }

  #bad(message) {
    return { ok: false, status: 'BAD_REQUEST', code: 'BAD_REQUEST', message };
  }

  #finish(deviceId, requestId, uid, op, answer, extra = {}, subject = null) {
    this.#logger.info?.('nfc.phone.admin', {
      deviceId, requestId, op, status: answer.status, code: answer.code ?? null, ...extra,
    });
    if (subject && !RETRY_STATUSES.has(answer.status)) this.#keep(deviceId, requestId, { answer, subject });
    return answer;
  }

  #kept(deviceId, requestId) {
    const key = `${deviceId}:${requestId}`;
    const entry = this.#answers.get(key);
    if (!entry) return null;
    if (this.#clock() - entry.at > KEEP_MS) {
      this.#answers.delete(key);
      return null;
    }
    return entry.answer;
  }

  #keep(deviceId, requestId, answer) {
    const now = this.#clock();
    for (const [key, entry] of this.#answers) {
      if (now - entry.at > KEEP_MS || this.#answers.size >= KEEP_MAX) this.#answers.delete(key);
      else break;
    }
    this.#answers.set(`${deviceId}:${requestId}`, { at: now, answer });
  }

  #formatScannedAt(ms) {
    return new Date(ms).toLocaleString('sv-SE', { hour12: false });
  }
}

export default PhoneNfcTagAdmin;
