import { createHash } from 'node:crypto';

const receiptLifetime = 86400000;

// Shard by digest so each atomic rewrite touches only a small portion of the
// day's receipts. Store no event payload, provider identifier or response.
function receiptBucket(household, home, key, now) {
  const path = 'auth/dispatch-receipts/' + key.slice(0, 2);
  function read() {
    const { found, value } = household.readStrictEntry(path, home);
    if (!found) return {};
    if (!value?.entries || typeof value.entries !== 'object' || Array.isArray(value.entries)
        || !Object.values(value.entries).every(Number.isSafeInteger)) throw new Error('Invalid dispatch receipts');
    return value.entries;
  }
  return {
    seen: () => read()[key] > now(),
    save() {
      // Read again after the effect so concurrent completions retain one another.
      const time = now();
      const entries = Object.fromEntries(Object.entries(read()).filter(([, expiry]) => expiry > time));
      entries[key] = time + receiptLifetime;
      if (!household.writeAtomic(path, { entries }, home)) throw new Error('Dispatch receipt unavailable');
    },
  };
}

const denied = Object.freeze({ ok: false, code: 'AUTHORIZE_DENIED', kind: 'rejected' });

// The installed reader registry and fitness pipeline belong to the primary household.
// Verify every delivery, including retries, before consulting an earlier receipt.
export function createVerifiedDispatch({ householdId, household, enrollment, runAuthorized, now = Date.now }) {
  const receipts = new Map();
  return async function dispatchVerified({ sender, target, eventId, operation, providerEvent }, effect) {
    if (!householdId || target?.householdId !== householdId || typeof eventId !== 'string'
        || !eventId.trim() || eventId.length > 512) return denied;
    const verify = async () => {
      const principal = await sender.verifyWorkload(operation, target);
      if (principal?.householdId !== householdId) return null;
      if (operation === 'fitness.webhook') {
        const row = enrollment(householdId, principal.credentialId);
        if (principal.kind !== 'service' || row?.enabled !== true || row.provider !== target.id
          || !row.ownerId || !row.subscriptionId || String(row.ownerId) !== String(providerEvent?.ownerId)
          || String(row.subscriptionId) !== String(providerEvent?.subscriptionId)) return null;
      }
      return principal;
    };
    const principal = await verify();
    if (!principal) return denied;
    const { kind, id, credentialId, version, grants } = principal;
    const key = createHash('sha256').update(JSON.stringify([householdId, operation, target.type, target.id,
      providerEvent ? null : id, eventId])).digest('hex');
    try {
      return await runAuthorized({
        action: operation, resource: target,
        ctx: { householdId, actor: { kind, id }, credentialGrants: grants, surface: 'service',
          evidence: [{ kind, expiresAt: now() + 30000 }] },
        revalidate: async () => {
          const current = await verify();
          return !!current && current.credentialId === credentialId && current.version === version
            && current.bindingRevision === principal.bindingRevision;
        },
      }, async () => {
        const prior = receipts.get(key);
        if (prior) return prior;
        const bucket = household && receiptBucket(household, householdId, key, now);
        if (bucket?.seen()) return { ok: true, duplicate: true, kind: providerEvent ? 'accepted' : 'deduped' };
        const pending = Promise.resolve().then(effect);
        receipts.set(key, pending);
        let completed = false;
        try {
          const result = await pending;
          if (result?.ok === false || result?.dispatch?.retryable) receipts.delete(key);
          else {
            const timer = setTimeout(() => receipts.delete(key), receiptLifetime);
            timer.unref?.();
            completed = true;
            bucket?.save();
          }
          return result;
        } catch (error) {
          if (!completed) receipts.delete(key);
          throw error;
        }
      });
    } catch (error) {
      if (error.accessDecision) return denied;
      throw error;
    }
  };
}

export function installedDispatch({ runtime, dataService, householdId }) {
  for (const id of ['trigger.fire', 'trigger.note', 'trigger.voice', 'trigger.confirm', 'trigger.marker', 'fitness.webhook']) {
    runtime.catalog.registerAction({ id, scope: 'household', surfaces: ['service'],
      callerKinds: ['device', 'service'], proof: ['device', 'service'] });
  }
  const dispatchVerified = createVerifiedDispatch({
    householdId, household: dataService?.household, runAuthorized: runtime.accessService.runAuthorized.bind(runtime.accessService),
    enrollment(home, credentialId) {
      const rows = dataService.household.readStrictEntry('auth/workloads', home).value?.entries
        ?.filter(row => row.credentialId === credentialId);
      return rows?.length === 1 ? rows[0] : null;
    },
  });
  return (req, res, next) => {
    req.authorizeRemote = async effect => {
      const identity = req.authIdentity;
      if (identity?.actor?.kind !== 'account' || !identity.session || identity.householdId !== householdId) {
        return res.sendStatus(403);
      }
      try {
        return await runtime.accessService.runAuthorized({
          ctx: { ...identity, surface: 'browser' }, action: 'admin.enter',
          resource: { type: 'device', id: req.params.deviceId, householdId },
          revalidate: () => runtime.routes.isCurrent(identity) && !!runtime.sessionStore.resolve({
            householdId, accountId: identity.actor.id, sid: identity.session.id,
          }),
        }, effect);
      } catch (error) {
        if (error.accessDecision) return res.sendStatus(403);
        throw error;
      }
    };
    req.dispatchVerified = dispatchVerified;
    req.dispatchHouseholdId = householdId;
    next();
  };
}
