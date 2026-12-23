import { contentRulesFor, decideContent, rolePermissions } from '../../../../__capabilities/iam/server/public.mjs';
import { runWithContentAccess } from '#system/runtime/contentAccess.mjs';

const refuseAll = Object.freeze({ labels: [], decide: () => ({ effect: 'deny', reason: 'content_policy_unavailable' }) });

/** The verified person, or the screen itself when nobody has signed in on it. */
function contentCaller(req) {
  const identity = req.authIdentity;
  if (identity?.actor && identity.householdId === req.householdId) return identity;
  if (req.screen?.id && req.householdId) return { householdId: req.householdId, actor: { kind: 'device', id: req.screen.id } };
  return null;
}

/**
 * Sets the caller's content limits for the rest of the request. A permission
 * decides whether the call may run. These limits decide which items it may name
 * and which it returns.
 */
export function contentAccessMiddleware({ readPolicy, enabledFor, catalog, itemFor }) {
  const permissions = () => rolePermissions(catalog);
  function accessFor(req) {
    const caller = enabledFor(req) ? contentCaller(req) : null;
    if (!caller) return null;
    const sets = contentRulesFor(readPolicy(caller.householdId), permissions(), caller);
    if (!sets.length) return null;
    const labels = [...new Set(sets.flatMap(rules => [...rules.labels ?? [], ...rules.blockLabels ?? []]))];
    return { labels, decide: facts => decideContent(sets, facts) };
  }
  return function contentAccess(req, res, next) {
    let access;
    try { access = accessFor(req); } catch { access = refuseAll; }
    if (!access) return next();
    return runWithContentAccess(access, async () => {
      // Picture bytes are served by path, without reading the item first.
      const picture = req.path.match(/^\/proxy\/([a-z0-9_-]+)\/(?:api\/)?assets?\/([0-9a-f-]{36})(?:\/|$)/i);
      try {
        // The refusal matches a missing picture, so it does not confirm one exists.
        if (picture && !await itemFor(picture[1], picture[2])) return res.sendStatus(404);
      } catch { return res.sendStatus(404); }
      return next();
    });
  };
}
