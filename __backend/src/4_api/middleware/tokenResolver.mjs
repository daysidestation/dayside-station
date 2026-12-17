// __backend/src/4_api/middleware/tokenResolver.mjs
import { verifyToken } from '#system/auth/jwt.mjs';

export const SESSION_COOKIE = 'dayside_session';

/**
 * One cookie, read without a parser. `cookie-parser` is a dependency but is
 * mounted nowhere, and `school.mjs` already hand-rolls this for the teacher
 * cookie — matching it rather than introducing a second convention.
 */
export function cookieValue(req, name) {
  const raw = req.headers?.cookie ?? '';
  let value = null;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    if (value !== null) return null;
    try {
      value = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return null;
    }
  }
  return value;
}

function scopedUser(req, payload, sessionStore, memberships, credentialRevision) {
  if (!payload.sid || !payload.aid || payload.hid !== req.householdId || !Number.isFinite(payload.exp)) return null;
  const selector = { sid: payload.sid, accountId: payload.aid, householdId: req.householdId };
  const session = sessionStore.resolve(selector);
  if (!session || (credentialRevision && credentialRevision(selector.accountId) !== session.credentialRevision)) return null;
  const membership = memberships.forAccount(selector.householdId, selector.accountId);
  if (!membership?.active || membership.ageClass !== 'adult' || membership.accountId !== selector.accountId
      || membership.householdId !== selector.householdId || membership.personId !== payload.sub) return null;
  const expiresAt = Math.min(payload.exp * 1000, session.expiresAt);
  return {
    user: { sub: membership.personId, accountId: membership.accountId, hid: membership.householdId, sid: payload.sid, roles: membership.roles },
    identity: {
      actor: { kind: 'account', id: membership.accountId },
      householdId: membership.householdId, membership, session,
      evidence: [{ kind: 'session', ref: payload.sid, expiresAt }],
    },
  };
}

export function tokenResolver({ jwtSecret, jwtConfig, sessionStore = null, scopedSessions = null }) {
  return (req, res, next) => {
    // Header first, cookie second. A CLI or the agent mounts send a Bearer
    // token; a browser cannot attach one to an ordinary navigation or fetch
    // without carrying it in JS, which is why one sign-in never covered the
    // other adult apps. The cookie is the same token on a different transport,
    // HttpOnly so no script — ours or anyone's — can read it back out.
    const authHeader = req.headers.authorization;
    const bearer = typeof authHeader === 'string' ? /^Bearer ([^\s]+)$/i.exec(authHeader)?.[1] : null;
    const scoped = scopedSessions && (scopedSessions.enabledFor?.(req) ?? true);
    if (scoped && scopedSessions.boundFor && !scopedSessions.boundFor(req)) return next();
    const token = bearer ?? (scoped && authHeader !== undefined ? null : cookieValue(req, SESSION_COOKIE));
    if (!token) {
      return next();
    }

    if (scoped && scopedSessions.accountSessions) {
      const identity = scopedSessions.accountSessions.authenticate({ token, householdId: req.householdId, householdBinding: req.householdBinding });
      if (identity) {
        const { membership, householdId, session } = identity;
        req.scope = scopedSessions.resolveScope({ origin: householdId, actorId: membership.personId });
        req.user = { sub: membership.personId, accountId: membership.accountId, hid: householdId, sid: session.id, roles: membership.roles };
        req.authIdentity = identity;
        req.roles = [...membership.roles];
      }
      return next();
    }

    const current = scoped ? scopedSessions.signingConfig?.() : null;
    const payload = verifyToken(token, scoped ? current?.secret ?? jwtSecret : jwtSecret, {
      issuer: current?.issuer ?? jwtConfig.issuer,
      algorithms: [current?.algorithm ?? jwtConfig.algorithm]
    });

    if (!payload) {
      return next();
    }

    if (scoped) {
      const resolved = scopedUser(req, payload, sessionStore, scopedSessions.memberships, scopedSessions.credentialRevision);
      if (resolved) {
        if (scopedSessions.resolveScope) {
          req.scope = scopedSessions.resolveScope({ origin: req.householdId, actorId: resolved.user.sub });
        }
        req.user = resolved.user;
        req.authIdentity = resolved.identity;
        req.roles = [...resolved.user.roles];
      }
      return next();
    }

    // Account sessions must always pass the scoped membership and
    // credential checks, even when a household switches session mode.
    if (req.householdBinding?.isolated && (!payload.hid || payload.hid !== req.householdId)) return next();
    if (payload.aid != null || (payload.hid && req.householdId && payload.hid !== req.householdId)) return next();

    // A REVOKED SESSION IS NOT A USER. The JWT is configured for ten years, so
    // nothing expires on its own — signing out on a lost device works only
    // because the record behind `sid` can be deleted. A token minted before
    // sessions existed, or a CLI/agent bearer, carries no `sid` and keeps
    // working; one that names a session must name a live one.
    if (payload.sid && sessionStore && !sessionStore.isActive(payload.sid)) {
      return next();
    }
    if (payload.sid && sessionStore) sessionStore.touch(payload.sid);

    req.user = {
      sub: payload.sub,
      expiresAt: payload.exp * 1000,
      hid: payload.hid,
      sid: payload.sid ?? null,
      roles: payload.roles || []
    };

    // Merge token roles into existing roles (from networkTrustResolver), deduplicated
    const merged = new Set([...(req.roles || []), ...req.user.roles]);
    req.roles = [...merged];

    next();
  };
}
