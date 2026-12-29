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

// A stream's segments carry a random session name that only its checked start
// request hands out.
const segment = /^\/proxy\/plex\/video\/:\/transcode\/universal\/(?:session|stop|ping)(?:\/|$)/;

/** The film or episode a media-server link opens, or null when it names none. */
function filmKey(req, path, films) {
  const direct = path.match(/^\/proxy\/plex\/(?:library\/(?:metadata|collections)|playlists|subtitles)\/(\d+)(?:\/|$)/);
  if (direct) return direct[1];
  const part = path.match(/^\/proxy\/plex\/library\/parts\/(\d+)(?:\/|$)/);
  if (part) return films.itemForPart(part[1]);
  if (!/^\/proxy\/plex\/(?:video|photo|music)(?:\/|$)/.test(path)) return null;
  // Two names could disagree about which film is opened.
  const named = [req.query.path, req.query.url].filter(value => value !== undefined);
  if (named.length !== 1 || typeof named[0] !== 'string' || named[0].includes('..')) return null;
  return named[0].match(/^(?:https?:\/\/[^/]+)?\/library\/metadata\/(\d+)(?:[/?]|$)/)?.[1] ?? null;
}

// A private lesson socket has no HTTP request. Build the same caller limits
// from its verified identity each time it resolves a pinned catalog item.
export function contentAccessFor(caller, policy, catalog) {
  if (!policy || policy.householdId !== caller.householdId) return refuseAll;
  const sets = contentRulesFor(policy, rolePermissions(catalog), caller);
  if (!sets.length) return null;
  const labels = [...new Set(sets.flatMap(rules => [...rules.labels ?? [], ...rules.blockLabels ?? []]))];
  return { labels, decide: facts => decideContent(sets, facts) };
}

/**
 * Sets the caller's content limits for the rest of the request. A permission
 * decides whether the call may run. These limits decide which items it may name
 * and which it returns.
 */
export function contentAccessMiddleware({ readPolicy, enabledFor, catalog, itemFor, films }) {
  function accessFor(req) {
    const caller = enabledFor(req) ? contentCaller(req) : null;
    return caller ? contentAccessFor(caller, readPolicy(caller.householdId), catalog) : null;
  }
  return function contentAccess(req, res, next) {
    let access;
    try { access = accessFor(req); } catch { access = refuseAll; }
    if (!access) return next();
    // Routes match in any letter case, so the check does too.
    const path = req.path.toLowerCase();
    return runWithContentAccess(access, async () => {
      // Picture bytes are served by path, without reading the item first.
      const picture = path.match(/^\/proxy\/([a-z0-9_-]+)\/(?:api\/)?assets?\/([0-9a-f-]{36})(?:\/|$)/i);
      try {
        if (/^\/proxy\//.test(path) && /\.\.|%2e/.test(path)) return res.sendStatus(404);
        // The refusal matches a missing picture, so it does not confirm one exists.
        if (picture && !await itemFor(picture[1], picture[2])) return res.sendStatus(404);
        if (/^\/proxy\/plex\//.test(path) && !segment.test(path)) {
          // A link that names no known item could be a whole library listing.
          const key = films ? filmKey(req, path, films) : null;
          if (!key || !await films.permits(key, access)) return res.sendStatus(404);
        }
        // Live television has no rating to check.
        if (/^\/proxy\/plex-live\//.test(path)
            && access.decide({ labels: [], applies: { people: false } }).effect !== 'allow') return res.sendStatus(404);
      } catch { return res.sendStatus(404); }
      return next();
    });
  };
}
