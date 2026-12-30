/**
 * What warning mode has seen: requests that worked, and that the access rules
 * would have refused. The first of each kind is logged at once. Repeats are
 * counted, because a kiosk asks for the same thing every few seconds.
 *
 * Only route patterns, operation ids, permission names and bounded caller labels
 * are kept. A caller is named by its id in the access model: a member id, a
 * paired screen or a background service. Never a display name, an address with
 * its values, a body or a credential.
 */
const label = value => typeof value === 'string' && /^[A-Za-z0-9][\w.:-]{0,63}$/.test(value) ? value : null;
// An operation id may carry its variant after a tilde.
const operationLabel = value => typeof value === 'string' && /^[A-Za-z0-9][\w.:~-]{0,159}$/.test(value) ? value : null;
const fields = ['route', 'operationId', 'permission', 'reason', 'needs', 'caller', 'callerKind', 'callerId', 'roles', 'device', 'app', 'screenArea'];

/** Whether a person's warning names the member. Off, people are reported by their roles only. */
export const WARN_WITH_MEMBER_ID = true;

/**
 * Who asked, in the words the access model uses for its pages: a `person`, a
 * paired `screen` or a `service`, each with its id there. Nobody signed in is
 * `anonymous`, or a `program` when no page asked, and has no id: a device name a
 * request merely claims is not one.
 */
export function callerOf({ caller, device = null, memberId = null, app = null }, withMemberId = WARN_WITH_MEMBER_ID) {
  if (caller === 'screen' || caller === 'service') return { callerKind: caller, callerId: label(device) };
  if (caller === 'member' || caller === 'member without an account') return { callerKind: 'person', callerId: withMemberId ? label(memberId) : null };
  return { callerKind: typeof app === 'string' && app.startsWith('program:') ? 'program' : 'anonymous', callerId: null };
}

const quietly = read => { try { return read(); } catch { return null; } };

// Both log writers and readers use this vocabulary. No free text from a request.
const uncheckedReasons = new Set(['route_check', 'connection_check', 'missed_start']);
export const uncheckedReason = value => uncheckedReasons.has(value) ? value : 'unknown';
const isLiveReason = reason => reason === 'connection_check' || reason === 'missed_start';
export const uncheckedHttpRoute = (route, reason) => !isLiveReason(reason) && httpApi(route) ? route : null;

export const API_LIST_LIMIT = 100;
export const SUMMARY_DETAIL_LIMIT = 16_384;

/** Only a registered HTTP pattern. An optional path parameter can end in '?'. */
export function registeredHttpPattern(route, id) {
  if (typeof route !== 'string' || /[\x00-\x1f\x7f]/.test(route)) return null;
  const match = /^([A-Z][A-Z-]{0,15}|\*) (\/[^\s#]*)$/.exec(route);
  if (!match) return null;
  const path = match[2];
  // A slash can start a query value. Only a whole :name? segment
  // represents an optional parameter in legacy route patterns.
  if (path.includes('?') && (/[=&]/.test(path)
    || path.split('/').some(segment => segment.includes('?') && !/^:[A-Za-z_]\w*\?$/.test(segment)))) return null;
  return { id: operationLabel(id), method: match[1], path };
}

/** Warnings has a separate size limit for log and summary labels. */
export function httpApi(route, id) {
  return typeof route === 'string' && route.length <= 512 ? registeredHttpPattern(route, id) : null;
}

export class AccessWarnings {
  #rows = new Map();
  #unchecked = new Map();
  // At most two entries. HTTP traffic must never crowd missed starts out of the report.
  #liveUnchecked = new Map();
  #alreadyRefused = new Map();
  #failed = new Map();
  #totals = {
    checked: 0, wouldRefuse: 0, unchecked: 0, failed: 0, alreadyRefused: 0,
    alreadyRefused401: 0, alreadyRefused403: 0, alreadyRefused409: 0, alreadyRefusedOther4xx: 0, alreadyRefused5xx: 0,
  };
  #reported = { ...this.#totals };
  #capped = false;

  /**
   * `operationIdOf(route)` gives the route's operation id in the contracts,
   * `policyRevision()` the revision and `catalogVersion()` the catalog judged by, and `live()` the live switch.
   */
  constructor({ logger, clock, limit = 2000, uncheckedLimit = 500, withMemberId = WARN_WITH_MEMBER_ID,
    operationIdOf = () => null, policyRevision = () => null, catalogVersion = () => null, live = () => null }) {
    Object.assign(this, { logger, clock, limit, uncheckedLimit, withMemberId, operationIdOf, policyRevision, catalogVersion, live });
  }

  #operationId(route) {
    return operationLabel(quietly(() => this.operationIdOf(route)));
  }

  #revision() {
    const revision = quietly(() => this.policyRevision());
    return Number.isSafeInteger(revision) ? revision : null;
  }

  /** Which rules a request was judged by. */
  #judgedBy() {
    return { policyRevision: this.#revision(), catalogVersion: label(quietly(() => this.catalogVersion())) };
  }

  /** A request today's checks had already answered 400 or above. It is counted and not judged. */
  skipped(route, status) {
    this.#totals.alreadyRefused += 1;
    this.#countApi(this.#alreadyRefused, route);
    // An unknown code still counts toward the total. The report can detect the missing detail.
    if (!Number.isInteger(status) || status < 400 || status > 599) return;
    if (status === 401) this.#totals.alreadyRefused401 += 1;
    else if (status === 403) this.#totals.alreadyRefused403 += 1;
    else if (status === 409) this.#totals.alreadyRefused409 += 1;
    else if (status < 500) this.#totals.alreadyRefusedOther4xx += 1;
    else this.#totals.alreadyRefused5xx += 1;
  }

  #countApi(counts, route) {
    if (counts.has(route)) counts.set(route, counts.get(route) + 1);
    else if (counts.size < this.uncheckedLimit && httpApi(route)) counts.set(route, 1);
  }

  // Keep each delta with its summary, including across restarts and time-range
  // boundaries. A single bounded JSON field survives the log store's flattening.
  #apiDeltas(counts) {
    if (!counts.size) return undefined;
    const rows = [];
    let bytes = 2;
    for (const [route, count] of [...counts].sort((a, b) => b[1] - a[1])) {
      const row = JSON.stringify({ ...httpApi(route, this.#operationId(route)), count });
      bytes += Buffer.byteLength(row) + 1;
      if (bytes > SUMMARY_DETAIL_LIMIT || rows.length >= API_LIST_LIMIT) break;
      rows.push(row);
    }
    counts.clear();
    return '[' + rows.join(',') + ']';
  }

  #uncheckedRoute(outcome) {
    const reason = uncheckedReason(outcome.reason);
    const live = isLiveReason(reason);
    const route = uncheckedHttpRoute(outcome.route, reason);
    const rows = live ? this.#liveUnchecked : this.#unchecked;
    const key = JSON.stringify([route, reason]);
    const known = rows.get(key);
    if (known) known.count += 1;
    else if (live || rows.size < this.uncheckedLimit) rows.set(key, { route, reason, count: 1, reported: 0 });
  }

  record(outcome) {
    this.#totals.checked += 1;
    if (outcome.effect === 'unchecked') {
      this.#totals.unchecked += 1;
      this.#uncheckedRoute(outcome);
    }
    if (outcome.effect === 'failed') {
      this.#totals.failed += 1;
      this.#countApi(this.#failed, outcome.route);
    }
    if (outcome.effect !== 'refuse') return;
    this.#totals.wouldRefuse += 1;
    const row = {
      route: outcome.route, operationId: operationLabel(outcome.operationId) ?? this.#operationId(outcome.route), permission: outcome.permission ?? null, reason: outcome.reason,
      needs: [...(outcome.needs ?? [])].sort().join(' or ') || null,
      caller: outcome.caller, ...callerOf(outcome, this.withMemberId),
      roles: [...(outcome.roles ?? [])].map(label).filter(Boolean).sort().join(',') || null,
      device: label(outcome.device), app: label(outcome.app), screenArea: label(outcome.screenArea),
    };
    // A fixed list of fields, so nothing of the request itself can make a new kind.
    const key = JSON.stringify(fields.map(field => row[field]));
    const known = this.#rows.get(key);
    if (known) {
      known.count += 1;
      known.lastAt = this.clock();
      Object.assign(known, this.#judgedBy());
      return;
    }
    // Past the limit the totals still count, and the summary says some are not listed.
    if (this.#rows.size >= this.limit) {
      if (!this.#capped) this.logger?.warn?.('iam.warning.kinds_capped', { limit: this.limit });
      this.#capped = true;
      return;
    }
    const now = this.clock();
    const judgedBy = this.#judgedBy();
    this.#rows.set(key, { ...row, ...judgedBy, count: 1, reported: 1, firstAt: now, lastAt: now });
    this.logger?.warn?.('iam.warning.would_refuse', { ...row, ...judgedBy, count: 1 });
  }

  /** Logged on a timer even when nothing is wrong, so no warnings never means not looking. */
  summarize() {
    for (const row of this.#rows.values()) {
      if (row.count === row.reported) continue;
      this.logger?.warn?.('iam.warning.repeated', {
        ...Object.fromEntries(fields.map(field => [field, row[field]])), policyRevision: row.policyRevision, catalogVersion: row.catalogVersion,
        count: row.count - row.reported, total: row.count });
      row.reported = row.count;
    }
    // The routes the judge could not speak for, by name: a count alone says nothing to try.
    for (const row of [...this.#unchecked.values(), ...this.#liveUnchecked.values()]) {
      if (row.count === row.reported) continue;
      this.logger?.info?.('iam.warning.unchecked', { route: row.route, operationId: row.route ? this.#operationId(row.route) : null, reason: row.reason,
        count: row.count - row.reported, total: row.count });
      row.reported = row.count;
    }
    const since = Object.fromEntries(Object.entries(this.#totals).map(([name, total]) => [name, total - this.#reported[name]]));
    this.#reported = { ...this.#totals };
    const alreadyRefusedRoutes = this.#apiDeltas(this.#alreadyRefused);
    const failedRoutes = this.#apiDeltas(this.#failed);
    this.logger?.info?.('iam.warning.summary', { ...since, kinds: this.#rows.size, listIsFull: this.#rows.size >= this.limit,
      ...(alreadyRefusedRoutes && { alreadyRefusedRoutes }), ...(failedRoutes && { failedRoutes }),
      live: label(quietly(() => this.live())), ...this.#judgedBy() });
  }

  list() {
    return [...this.#rows.values()].map(({ reported: _reported, ...row }) => row).sort((a, b) => b.count - a.count);
  }
}
