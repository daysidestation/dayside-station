import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { candidateSteps, isApproverPhoneKey } from '../../domain/services/ApproverPresence.mjs';
import { validId, otpPolicy } from '../../domain/services/ScopedTotp.mjs';
import { activeTotpKeys, totpCode } from './TotpApproverCodeVerifier.mjs';
import { assignmentSubject, resolveCardAssignments, validOwners } from './OtpCardAssignments.mjs';
import defaults from './otp-policy.json' with { type: 'json' };

const CONTEXT = 'otp:enroll';
const TTL = 180_000;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const allowed = (obj, fields) => obj && typeof obj === 'object' && !Array.isArray(obj)
  && Object.keys(obj).every(name => fields.includes(name));
const ok = fields => ({ status: 200, body: { ok: true, ...fields } });
const fail = (status, code, fields) => ({ status, body: { ok: false, code, ...fields } });
const denied = () => fail(403, 'FORBIDDEN');
const invalid = () => fail(400, 'BAD_REQUEST');
const expired = () => fail(410, 'EXPIRED');
const unavailable = () => fail(503, 'UNAVAILABLE');

// Exactly 160 bits, so no partial symbol or padding.
function base32(key) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let buffer = 0, bits = 0, result = '';
  for (const byte of key) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += alphabet[(buffer >>> bits) & 31];
    }
  }
  return result;
}

// One instance per household. The store must commit synchronously and publish
// the visible snapshot to the verifier. Pending keys never enter the store.
export function createOtpCardEnrollment({ adminOf, users, read, commit, householdId,
  readCards, commitAssignments, deviceProofs, now = Date.now }) {
  const pending = new Map();
  const challenges = new Map();
  let queue = Promise.resolve();

  function forget(id) {
    const item = pending.get(id);
    if (!item) return;
    pending.delete(id);
    clearTimeout(item.timer);
    item.key.fill(0);
  }

  function choices(policy) {
    const roles = Object.keys(policy?.roles ?? defaults.roles);
    return [...users().map(id => ({ type: 'user', id })), ...roles.map(id => ({ type: 'role', id }))];
  }

  function catalog({ credentials, document, policy, legacy }) {
    const parsed = otpPolicy(policy, defaults);
    if (!parsed) return null;
    const active = activeTotpKeys(legacy, credentials, parsed.legacyRole);
    if (!active) return null;
    const result = resolveCardAssignments({ householdId, credentials, active, document });
    return result.cards && { ...result, owners: choices(policy), document };
  }

  function snapshot() {
    const { policy, legacy, otp } = read();
    const parsed = otpPolicy(policy, defaults);
    const entries = otp == null ? [] : otp.credentials;
    if (!parsed || !Array.isArray(entries) || !activeTotpKeys(legacy, entries, parsed.legacyRole)) return null;
    return { otp, entries, owners: choices(policy), legacy, legacyRole: parsed.legacyRole };
  }

  const eligible = (data, owner) => data.owners.some(item => item.type === owner?.type && item.id === owner?.id);
  async function strongKey(deviceId, ownerKey, keyId) {
    const keys = await deviceProofs.listKeys({ deviceId });
    return keys.some(key => isApproverPhoneKey(key) && key.deviceId === deviceId && key.confirmedBy === ownerKey
      && (keyId === undefined || key.keyId === keyId));
  }

  async function withProof({ deviceId, ownerKey, binding, context, subject, requestId, proof }, effect) {
    const parameters = { deviceId, context, subject };
    for (const [id, record] of challenges) if (record.expires <= now()) challenges.delete(id);
    if (proof === undefined) {
      if (challenges.has(requestId)) return fail(409, 'USED');
      if (challenges.size >= 256) return fail(429, 'LIMIT');
      if (!await strongKey(deviceId, ownerKey)) return denied();
      const result = deviceProofs.issueChallenge(parameters);
      if (!result?.ok) return unavailable();
      challenges.set(requestId, { binding, subject, nonceId: result.challenge.id, expires: now() + TTL });
      return fail(428, 'CONFIRMATION_REQUIRED', { context, subject, challenge: result.challenge });
    }
    const ticket = challenges.get(requestId);
    if (!ticket || ticket.binding !== binding || ticket.subject !== subject || !ticket.nonceId
      || ticket.nonceId !== proof?.nonceId) return denied();
    ticket.nonceId = null;
    const verified = await deviceProofs.verifyProof({ ...parameters, proof, needs: 'biometric' });
    const actor = verified?.actor;
    if (!verified?.ok || actor?.biometric !== true || actor.deviceId !== deviceId || actor.userId !== ownerKey
      || actor.keyId !== proof.keyId || !await strongKey(deviceId, ownerKey, actor.keyId)) return denied();
    return effect(actor);
  }

  function validateChange(data, body) {
    if (!data) return unavailable();
    const card = data.cards.find(item => item.id === body.cardId);
    if (!card || body.revision !== card.revision) return fail(409, 'STALE_REVISION');
    return body.owners.every(owner => eligible(data, owner)) ? null : denied();
  }

  async function handle({ deviceId, body, authorize }) {
    const ownerKey = adminOf(deviceId);
    if (!validId(ownerKey) || typeof authorize !== 'function') return denied();
    const current = () => adminOf(deviceId) === ownerKey;
    const run = effect => authorize({ ownerKey, current }, ({ partition }) => {
      if (typeof partition !== 'string' || !partition || !current()) return denied();
      return effect(JSON.stringify([partition, deviceId, ownerKey]));
    });
    return run(async binding => {
      const op = body?.op;
      if (op === 'assignments' || op === 'assign') {
        if (op === 'assignments') {
          if (!allowed(body, ['op'])) return invalid();
          const data = catalog(await readCards());
          return data ? ok({ owners: data.owners, cards: data.cards }) : unavailable();
        }
        const { requestId, proof, owners, cardId, revision } = body;
        if (!allowed(body, ['op', 'requestId', 'proof', 'owners', 'cardId', 'revision'])
          || !validId(cardId) || !validOwners(owners) || typeof requestId !== 'string' || !UUID.test(requestId)
          || typeof revision !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(revision)) return invalid();
        const refusal = validateChange(catalog(await readCards()), body);
        if (refusal) return refusal;
        const subject = assignmentSubject(body);
        return withProof({ deviceId, ownerKey, binding, context: 'otp:assign', subject, requestId, proof }, async () => {
          const source = await readCards();
          return run(fresh => {
            if (fresh !== binding || assignmentSubject(body) !== subject) return denied();
            const latest = catalog(source);
            const failure = validateChange(latest, body);
            if (failure) return failure;
            const result = commitAssignments(latest.document, latest.change(cardId, owners));
            if (result === 'uncertain') return fail(500, 'COMMIT_UNCERTAIN');
            return result === true ? ok() : fail(409, 'STALE_REVISION');
          });
        });
      }
      if (op === 'cancel' || op === 'confirm') {
        const { enrollmentId, code } = body;
        if (!allowed(body, op === 'cancel' ? ['op', 'enrollmentId'] : ['op', 'enrollmentId', 'code'])
          || typeof enrollmentId !== 'string' || !UUID.test(enrollmentId)) return invalid();
        const item = pending.get(enrollmentId);
        if (!item) return expired();
        if (item.binding !== binding) return denied();
        if (op === 'cancel') {
          forget(enrollmentId);
          return ok();
        }
        if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return invalid();
        let retry = false;
        try {
          if (!await strongKey(deviceId, ownerKey, item.keyId)) return denied();
          return await run(fresh => {
            if (fresh !== binding) return denied();
            const data = snapshot();
            if (!data) return unavailable();
            if (!eligible(data, item.owner)) return denied();
            if (data.entries.length >= 32) return fail(409, 'FULL');
            const time = now();
            if (item.expires <= time || !pending.has(enrollmentId)) return expired();
            const matched = candidateSteps(time).filter(step =>
              timingSafeEqual(Buffer.from(totpCode(item.key, step)), Buffer.from(code)));
            if (matched.length !== 1) {
              retry = --item.attempts > 0;
              return fail(422, 'WRONG_CODE', { attemptsRemaining: item.attempts });
            }
            const credentials = [...data.entries, { id: randomUUID(), owner: item.owner, kind: 'card',
              enabled: true, enrollmentStep: matched[0], secret: base32(item.key) }];
            if (!activeTotpKeys(data.legacy, credentials, data.legacyRole)) return unavailable();
            const outcome = commit(data.otp, { ...data.otp, credentials });
            if (outcome === 'uncertain') return fail(500, 'COMMIT_UNCERTAIN');
            return outcome === true ? ok() : unavailable();
          });
        } finally {
          if (!retry) forget(enrollmentId);
        }
      }

      if (op !== 'issue' && op !== 'options') return invalid();
      const data = snapshot();
      if (!data) return unavailable();
      if (data.entries.length >= 32) return fail(409, 'FULL');
      if (op === 'options') return allowed(body, ['op']) ? ok({ owners: data.owners }) : invalid();
      const { owner, requestId, proof } = body;
      if (!allowed(body, ['op', 'owner', 'requestId', 'proof']) || !allowed(owner, ['type', 'id'])
        || typeof requestId !== 'string' || !UUID.test(requestId)) return invalid();
      if (!eligible(data, owner)) return denied();
      const subject = ['issue', owner.type, owner.id, requestId].join(':');
      return withProof({ deviceId, ownerKey, binding, context: CONTEXT, subject, requestId, proof }, actor =>
        run(fresh => {
          if (fresh !== binding) return denied();
          const latest = snapshot();
          if (!latest) return unavailable();
          if (!eligible(latest, owner)) return denied();
          if (latest.entries.length >= 32) return fail(409, 'FULL');
          for (const [id, item] of pending) if (item.binding === binding) forget(id);
          const enrollmentId = randomUUID();
          const key = randomBytes(20);
          const expires = now() + TTL;
          const timer = setTimeout(() => forget(enrollmentId), TTL);
          timer.unref?.();
          pending.set(enrollmentId, { binding, keyId: actor.keyId, key, expires, timer, attempts: 3,
            owner: { type: owner.type, id: owner.id } });
          return ok({ enrollmentId, secret: base32(key), algorithm: 'SHA1', digits: 6, period: 30,
            expiresAt: new Date(expires).toISOString() });
        }));
    });
  }

  return { handle(input) {
    const result = queue.then(() => handle(input)).catch(error => error?.accessDecision ? denied() : unavailable());
    // Do not retain the most recent response (potentially a seed) in the queue.
    queue = result.then(() => undefined);
    return result;
  } };
}
