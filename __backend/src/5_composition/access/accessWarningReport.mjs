import { LogStoreAccessWarningSource } from '#adapters/auth/LogStoreAccessWarningSource.mjs';
import { logStoreBaseFromSinkUrl } from '#adapters/logging/logStoreQuery.mjs';
import { buildReport, periodMs } from '#apps/auth/warningReport.mjs';

/**
 * What enforcement would refuse, read back from the log store for Admin and
 * for the `report` command. __docs/reference/iam/warning-mode.md
 */

/** Where the log store is: named outright, or the store the server ships its log to. */
export function logStoreBase({ env = process.env, configService = null } = {}) {
  if (env.DAYSIDE_LOGSTORE) return env.DAYSIDE_LOGSTORE;
  try {
    const sink = configService?.get?.('logging.remoteSink');
    return sink?.enabled ? logStoreBaseFromSinkUrl(sink.url) : null;
  } catch { return null; }
}

const EMPTY = Object.freeze({ total: 0, refusals: 0, kinds: [], callers: [], routes: [], notJudged: null });
const CALLER_KINDS = ['person', 'screen', 'service', 'program', 'anonymous'];
const word = value => (typeof value === 'string' && value !== '' ? value.slice(0, 200) : null);

/**
 * `read({ since, matchesCaller, callerKind, callerId, operationId, permission, limit })` gives
 * `{ available: true, since, from, until, ...report }`. A log store that is not
 * set up or cannot be asked gives `{ available: false, reason }` and never
 * throws: the page that asked has other things to show. A period that is not
 * one gives `{ invalid: 'invalid_period' }`.
 */
/** An address that is not one is the same as none: the server must start and the page be told. */
function sourceAt(baseUrl, fetchImpl) {
  try { return baseUrl ? new LogStoreAccessWarningSource({ baseUrl, fetchImpl }) : null; } catch { return null; }
}

export function createRefusalsReader({ baseUrl = null, fetchImpl, clock = Date.now, operationIdOf = () => null, logger = null, keepMs = 30_000,
  source = sourceAt(baseUrl, fetchImpl) }) {
  // One page asks for several views of the same period, often at once: they share one question to the store.
  const kept = new Map();
  function events(length) {
    const known = kept.get(length);
    if (known && clock() - known.until < keepMs) return known.read;
    for (const [period, entry] of kept) if (clock() - entry.until >= keepMs) kept.delete(period);
    const until = clock();
    const read = source.read({ since: until - length, until }).then(found => ({ until, from: until - length, ...found }));
    kept.set(length, { until, read });
    // A failed read is asked again by the next request.
    read.catch(() => { if (kept.get(length)?.read === read) kept.delete(length); });
    return read;
  }
  return async function read({ since = '24h', matchesCaller = null, callerKind = null, callerId = null, operationId = null, permission = null, limit = 100 } = {}) {
    const length = periodMs(since);
    if (length === null || (callerKind !== null && !CALLER_KINDS.includes(callerKind))) return { invalid: length === null ? 'invalid_period' : 'invalid_caller_kind' };
    const unavailable = reason => ({ available: false, reason, since, ...EMPTY });
    if (!source) return unavailable('log_store_not_configured');
    let found;
    try { found = await events(length); } catch (error) {
      logger?.warn?.('access.refusals.unavailable', { error: error.cause?.message ?? error.message });
      return unavailable('log_store_unreachable');
    }
    const { from, until, ...read } = found;
    const size = Number.parseInt(limit, 10);
    const report = buildReport({ ...read, operationIdOf, limit: Number.isSafeInteger(size) && size > 0 ? Math.min(size, 500) : 100,
      filter: { matchesCaller, callerKind: word(callerKind), callerId: word(callerId), operationId: word(operationId), permission: word(permission) } });
    return { available: true, since, from: new Date(from).toISOString(), until: new Date(until).toISOString(), ...report };
  };
}
