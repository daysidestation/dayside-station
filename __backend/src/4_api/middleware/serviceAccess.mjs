import { matchesAdmittedTarget } from '../utils/admittedTarget.mjs';
import { markHttpMiddleware } from '#system/http/terminalHttpMount.mjs';
import { admitScopedApplication, resolveRouteApp } from './permissionGate.mjs';

// __backend/src/4_api/middleware/serviceAccess.mjs

const requests = new WeakMap();
// Read from the headers, because a live connection's request has no Express helpers.
export const bearer = req => /^Bearer (dlsc1~\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? null;

export function serviceHouseholdMatches(req, householdId) {
  const named = [req.query, req.body].flatMap(data => [data?.hid, data?.household, data?.householdId, data?.homeId]);
  return named.every(id => id === undefined || id === householdId);
}

/** The verified background service behind a request, with the listed calls it may be. */
export async function readService({ backgroundService, registry, householdId, facts, path = req => req.path }, req) {
  const { SERVICE_USAGE, serviceMatches } = backgroundService;
  const credential = bearer(req);
  if (!credential) return null;
  const found = await registry.verify({ credential, usage: SERVICE_USAGE, originHouseholdId: householdId });
  if (found?.kind !== 'service') return null;
  return { id: found.id, credentialId: found.credentialId, version: found.version,
    calls: serviceMatches(found.id, { method: req.method, path: path(req), body: req.body, facts: facts() }) };
}

/**
 * Lets an enrolled background service through to the calls on its list. A key of
 * another kind, such as a phone's, goes on to the check that owns it.
 */
export function serviceAccess({ backgroundService, registry, scopedAuth, installationHousehold, facts, appRoutes = {}, activity = null }) {
  return markHttpMiddleware(async (req, res, next) => {
    if (!scopedAuth.routes.enabledFor(req) || !bearer(req)) return next();
    const { householdId, path } = req;
    // Express changes req.path once a router takes the request.
    const read = () => readService({ backgroundService, registry, householdId, facts, path: () => path }, req);
    let service;
    try { service = await read(); } catch { return res.sendStatus(503); }
    if (!service) return next();
    res.set('Cache-Control', 'private, no-store');
    const matches = serviceHouseholdMatches(req, householdId);
    if (householdId !== installationHousehold || req.user || req.authIdentity || req.screen || !service.calls.length
        || !matches) return res.sendStatus(403);
    const row = { listed: false, id: service.id, method: req.method, url: req.originalUrl, target: req.baseUrl + req.url, householdId,
      async calls() {
        const latest = await read();
        return latest?.id === service.id && latest.credentialId === service.credentialId && latest.version === service.version
          && scopedAuth.routes.enabledFor(req) ? latest.calls : [];
      } };
    requests.set(req, row);
    // Only a handler that checked its own operation can count a completed call.
    if (activity) {
      try {
        res.once('finish', () => {
          if (!row.listed || res.statusCode >= 400) return;
          try { activity.record(householdId, row.id); } catch { /* Activity is optional. */ }
        });
      } catch { /* Observation must never prevent admission. */ }
    }
    // Its list is what it may do. A handler that finds this would look for grants, and it has none.
    req.verifyWorkload = undefined;
    admitScopedApplication(req, resolveRouteApp(req.path, appRoutes));
    return next();
  });
}

const admission = req => {
  const row = requests.get(req);
  return row && row.method === req.method && row.url === req.originalUrl && matchesAdmittedTarget(req, row.target)
    && row.householdId === req.householdId && !req.user && !req.authIdentity && !req.screen ? row : null;
};

export const isServiceRequest = req => requests.has(req);
export const serviceOf = req => admission(req)?.id ?? null;

/**
 * The second check, at the handler. The key is read again, so a revoked service
 * stops here. `operations` are the mounted routes the handler serves.
 */
export async function currentService(req, operations = null) {
  const row = requests.get(req);
  if (!row) return false;
  if (admission(req) !== row) {
    row.listed = false;
    return false;
  }
  if (operations) row.listed = false;
  try {
    const calls = await row.calls();
    const allowed = admission(req) === row && calls.some(call => !operations || operations.includes(call.operation));
    if (operations || !allowed) row.listed = allowed;
    return allowed;
  } catch {
    row.listed = false;
    return false;
  }
}
