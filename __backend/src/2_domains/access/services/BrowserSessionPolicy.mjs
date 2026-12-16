import { ValidationError } from '#domains/core/errors/index.mjs';

export const defaultBrowserSessions = Object.freeze({ absoluteLifetime: '10y', idleTimeout: null, offlineGrace: '30d' });

const unitMs = {
  s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000, y: 31_536_000_000,
};

function parseSetting(value, name, optional) {
  if (optional && value === null) return null;
  const match = typeof value === 'string' && /^([1-9]\d*)([smhdwy])$/.exec(value);
  const ms = match ? Number(match[1]) * unitMs[match[2]] : NaN;
  if (!Number.isSafeInteger(ms)) {
    throw new ValidationError('Invalid browser session duration', { code: 'invalid_session_policy', field: name });
  }
  return ms;
}

export function resolveBrowserSessionPolicy(installation = {}, household = {}) {
  const settings = { ...defaultBrowserSessions, ...installation, ...household };
  return Object.freeze({
    absoluteLifetimeMs: parseSetting(settings.absoluteLifetime, 'absoluteLifetime', false),
    idleTimeoutMs: parseSetting(settings.idleTimeout, 'idleTimeout', true),
    offlineGraceMs: parseSetting(settings.offlineGrace, 'offlineGrace', true),
  });
}

export function capBrowserSession(row, policy) {
  const absoluteDeadline = Math.min(row.absoluteDeadline, row.issuedAt + policy.absoluteLifetimeMs);
  const idleLimitMs = row.idleLimitMs === null ? policy.idleTimeoutMs
    : Math.min(row.idleLimitMs, policy.idleTimeoutMs ?? Infinity);
  return { ...row, absoluteDeadline, idleLimitMs };
}

export function sessionDeadline(row) {
  return Math.min(row.absoluteDeadline, row.idleLimitMs === null ? Infinity : row.lastActivityAt + row.idleLimitMs);
}
