import { Router } from 'express';
import { cookieValue } from '../../middleware/tokenResolver.mjs';

const nonce = '__Host-dayside_factor';
const denied = res => res.status(401).json({ code: 'unauthenticated' });

// A single installed writer handles the factor ceremonies. Bound memory even
// when callers submit arbitrary usernames or arrive from many addresses.
function throttle(clock) {
  const buckets = new Map();
  return (key, limit) => {
    const now = clock();
    for (const [name, entry] of buckets) {
      if (entry.until > now) break;
      buckets.delete(name);
    }
    if (!buckets.has(key)) {
      if (buckets.size >= 10000) return false;
      buckets.set(key, { until: now + 60000, count: 0 });
    }
    return ++buckets.get(key).count <= limit;
  };
}

export function createFactorSessionRouter({ accountFactors, authService, newSession, clock }) {
  const router = Router();
  const allow = throttle(clock);
  router.use((req, res, next) => {
    const purpose = req.body?.purpose;
    if (!req.householdId || req.get('origin') !== 'https://' + req.get('host')
        || !['step-up', 'sign-in'].includes(purpose) || req.get('authorization')) return denied(res);
    if (purpose === 'step-up' && (req.authIdentity?.actor?.kind !== 'account' || !req.authIdentity.session?.id)) return denied(res);
    if (!allow('ip:' + req.ip, 60)) return res.sendStatus(429);
    next();
  });

  router.post('/options', async (req, res) => {
    const { purpose, method, username, password } = req.body;
    const step = purpose === 'step-up';
    if (!['passkey','totp'].includes(method)
        || (!step && (typeof username !== 'string' || !username || username.length > 128))) return denied(res);
    const user = authService.factorAccount(req.householdId, step
      ? { accountId: req.authIdentity.actor.id } : { loginName: username });
    if (!user) return denied(res);
    if (!allow('account:' + user.accountId, 10)) return res.sendStatus(429);
    if (method === 'totp') {
      if (typeof password !== 'string' || !password || password.length > 1024) return denied(res);
      const login = await authService.login({ householdId: req.householdId, loginName: user.username, password });
      if (login?.accountId !== user.accountId || login.credentialRevision !== user.credentialRevision) return denied(res);
    }
    const browserId = step ? req.authIdentity.session.id : globalThis.crypto.randomUUID();
    try {
      const options = await accountFactors.begin({
        method, purpose, browserId, origin: req.get('origin'), accountId: user.accountId, householdId: req.householdId,
        authorization: { credentialRevision: user.credentialRevision, membershipRevision: user.membershipRevision },
      });
      if (!step) res.cookie(nonce, browserId, { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: 300000 });
      return res.json(options);
    } catch { return denied(res); }
  });

  router.post('/finish', async (req, res) => {
    const { purpose, ceremonyId, response } = req.body;
    const step = purpose === 'step-up';
    const browserId = step ? req.authIdentity.session.id : cookieValue(req, nonce);
    if (!browserId || typeof ceremonyId !== 'string') return denied(res);
    let proof;
    try {
      proof = await accountFactors.finish({
        purpose, ceremonyId, response, browserId, origin: req.get('origin'), householdId: req.householdId,
      });
    } catch { return denied(res); }
    if (proof?.householdId !== req.householdId || !['password-totp','passkey'].includes(proof.authMethod)
        || (step && proof.accountId !== req.authIdentity.actor.id)) return denied(res);
    const user = authService.factorAccount(req.householdId, { accountId: proof.accountId });
    if (!user || user.accountId !== proof.accountId || user.membershipRevision !== proof.membershipRevision
        || user.credentialRevision !== proof.credentialRevision) return denied(res);
    return newSession(req, res, {
      ...user, authMethod: proof.authMethod, factorRevision: proof.factorRevision, replaceSid: step ? browserId : null,
    }, false);
  });
  return router;
}
