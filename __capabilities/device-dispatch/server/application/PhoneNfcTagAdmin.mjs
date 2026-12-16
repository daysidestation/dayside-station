/**
 * PhoneNfcTagAdmin: the phone, as an administrator of the household's NFC tags.
 *
 *   describe({deviceId, uid})   -> the admin view's data for a tag, or null (not an admin phone / a sticker)
 *   handle({deviceId, requestId, op, uid, contentId?, lockState?, proof?})
 *     -> {ok, status, admin?, response?, challenge?, code?}
 *
 * A tap on an admin phone administers the tag instead of playing it (see
 * PhoneNfcTapIngress). This service owns what the person can then do: map the tag to
 * a piece of content (Create and Edit are the same write) or remove its mapping. Home
 * decides everything: whether the device is an admin phone, what kind of tag this is
 * (a sticker is never edited here), and what the change has to prove.
 *
 * Gate: every change must meet the device's `nfc_admin_require` level, as a sticker's
 * `require` does. `none`; `unlock` (the phone said it is unlocked, else UNLOCK_REQUIRED);
 * `biometric` (a proof signed by the owner-confirmed biometric key, else 428 with a
 * single-use challenge). The proof's context is `nfc:admin` and its subject names the
 * change (`<op>:<uid>:<contentId|->:<requestId>`), so a proof signed for a sticker tap
 * or for one change cannot be used for another.
 *
 * A request is answered once per requestId: a final answer is kept for two minutes, so a
 * retry after a lost reply changes nothing twice. A refusal that asks for more (unlock, a
 * proof) is not kept, and a request that carries a proof is never answered from memory
 * (its nonce is single-use, so a replay is NONCE_USED).
 *
 * Statuses: mapped, removed, UNLOCK_REQUIRED, CONFIRMATION_REQUIRED, PROOF_REFUSED,
 * NOT_ADMIN, UNKNOWN_TAG, STICKER_TAG, BAD_REQUEST, FAILED.
 *
 * @module device-dispatch/application/PhoneNfcTagAdmin
 */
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
  #tags; #adminOf; #describeContent; #recordObserved; #issueChallenge; #verifyProof; #clock; #logger;
  #answers = new Map();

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
    tags, adminOf, describeContent = async () => null, recordObserved = null, issueChallenge = null, verifyProof = null,
    clock = () => Date.now(), logger = console,
  }) {
    for (const fn of ['describeNfcTag', 'setNfcContent', 'removeNfcContent']) {
      if (typeof tags?.[fn] !== 'function') throw new TypeError(`PhoneNfcTagAdmin requires tags.${fn}`);
    }
    if (typeof adminOf !== 'function') throw new TypeError('PhoneNfcTagAdmin requires adminOf');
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
  async describe({ deviceId, uid }) {
    if (!this.isAdmin(deviceId)) return null;
    const canonical = canonicalizeNfcUid(uid);
    const tag = this.#tags.describeNfcTag(canonical);
    if (tag.kind === 'sticker') return null;
    if (!tag.known && this.#recordObserved) {
      // A stranger: leave a trail, so a sheet closed without choosing still shows in the inbox.
      try { await this.#recordObserved(canonical, this.#formatScannedAt(this.#clock())); } catch (err) {
        this.#logger.warn?.('nfc.phone.admin.observe_failed', { uid: canonical, error: err?.message });
      }
    }
    return this.#view(canonical, tag);
  }

  async handle({ deviceId, requestId, op, uid, contentId, lockState, proof = null } = {}) {
    const policy = this.#policy(deviceId);
    if (!policy) return { ok: false, status: 'NOT_ADMIN', code: 'NOT_ADMIN', response: phoneNotice('This phone cannot change tags') };

    const canonical = typeof uid === 'string' ? canonicalizeNfcUid(uid) : null;
    if (!canonical) return this.#bad('uid must be the tag id');
    if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) return this.#bad('requestId must be 8-64 letters, digits, "-" or "_"');
    if (!OPS.has(op)) return this.#bad('op must be map or remove');
    const lock = lockState == null ? 'unknown' : lockState;
    if (!LOCK_STATES.has(lock)) return this.#bad('lockState must be locked, unlocked or unknown');
    if (proof !== null && proof !== undefined && !isPlainObject(proof)) return this.#bad('proof must be an object');
    let content = null;
    if (op === 'map') {
      content = splitContentId(contentId);
      if (!content) return this.#bad('contentId must look like plex:620681');
    } else if (contentId != null) {
      return this.#bad('remove takes no contentId');
    }
    // The subject carries the id exactly as the phone sent it (trimmed), not as it is written to the tag.
    const cid = op === 'map' ? contentId.trim() : null;

    const kept = proof ? null : this.#kept(deviceId, requestId);
    if (kept) {
      this.#logger.info?.('nfc.phone.admin', { deviceId, uid: canonical, requestId, op, status: kept.status, replayed: true });
      return kept;
    }

    const tag = this.#tags.describeNfcTag(canonical);
    if (tag.kind === 'sticker') return this.#finish(deviceId, requestId, canonical, op, { ok: false, status: 'STICKER_TAG', code: 'STICKER_TAG', response: phoneNotice('Stickers are changed at home') });
    if (op === 'remove' && !tag.known) return this.#finish(deviceId, requestId, canonical, op, { ok: false, status: 'UNKNOWN_TAG', code: 'UNKNOWN_TAG', response: phoneNotice('Home has not seen this tag') });

    const subject = `${op}:${canonical}:${cid ?? '-'}:${requestId}`;
    const gate = await this.#gate({ deviceId, level: policy.require, lock, proof, subject });
    if (gate) return this.#finish(deviceId, requestId, canonical, op, gate);

    try {
      if (op === 'map') {
        const info = await this.#safeDescribe(cid);
        const out = await this.#tags.setNfcContent(canonical, content, { noteIfEmpty: info?.title ?? '' });
        const after = this.#tags.describeNfcTag(canonical);
        const view = await this.#view(canonical, after, info);
        return this.#finish(deviceId, requestId, canonical, op, {
          ok: true, status: 'mapped', created: out.created, admin: view,
          response: phoneNotice(`Mapped: ${view.mapping?.title ?? view.note ?? cid}`, { vibration: 'tick' }),
        }, { contentId: cid, created: out.created });
      }
      const out = await this.#tags.removeNfcContent(canonical, { scannedAt: this.#formatScannedAt(this.#clock()) });
      const after = this.#tags.describeNfcTag(canonical);
      return this.#finish(deviceId, requestId, canonical, op, {
        ok: true, status: 'removed', changed: out.removed,
        admin: { state: 'unmapped', uid: canonical, note: after.note },
        response: phoneNotice('Mapping removed', { vibration: 'tick' }),
      });
    } catch (err) {
      const code = err?.code;
      if (code === 'STICKER_TAG' || code === 'UNKNOWN_TAG') {
        return this.#finish(deviceId, requestId, canonical, op, { ok: false, status: code, code, response: phoneNotice(code === 'STICKER_TAG' ? 'Stickers are changed at home' : 'Home has not seen this tag') });
      }
      if (code === 'BAD_CONTENT') return this.#bad('contentId is not something a tag can play');
      this.#logger.error?.('nfc.phone.admin.failed', { deviceId, uid: canonical, requestId, op, error: err?.message });
      return this.#finish(deviceId, requestId, canonical, op, { ok: false, status: 'FAILED', code: 'WRITE_FAILED', response: phoneNotice('Could not save the change') });
    }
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
      return { ok: false, status: 'CONFIRMATION_REQUIRED', code: 'CONFIRMATION_REQUIRED', challenge: issued.challenge };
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
    return { require: LEVELS.has(raw.require) ? raw.require : 'unlock' };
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

  #finish(deviceId, requestId, uid, op, answer, extra = {}) {
    this.#logger.info?.('nfc.phone.admin', {
      deviceId, uid, requestId, op, status: answer.status, code: answer.code ?? null, ...extra,
    });
    if (!RETRY_STATUSES.has(answer.status)) this.#keep(deviceId, requestId, answer);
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
