/**
 * What warning mode has seen: requests that worked, and that the access rules
 * would have refused. The first of each kind is logged at once. Repeats are
 * counted, because a kiosk asks for the same thing every few seconds.
 *
 * Only route patterns, permission names and bounded caller labels are kept.
 * Never an address with its values, a body, a credential or a person's name.
 */
const label = value => typeof value === 'string' && /^[A-Za-z0-9][\w.:-]{0,63}$/.test(value) ? value : null;
const fields = ['route', 'permission', 'reason', 'needs', 'caller', 'roles', 'device', 'app', 'screenArea'];

export class AccessWarnings {
  #rows = new Map();
  #totals = { checked: 0, wouldRefuse: 0, unchecked: 0, failed: 0 };
  #reported = { ...this.#totals };

  constructor({ logger, clock, limit = 2000 }) {
    Object.assign(this, { logger, clock, limit });
  }

  record(outcome) {
    this.#totals.checked += 1;
    if (outcome.effect === 'unchecked') this.#totals.unchecked += 1;
    if (outcome.effect === 'failed') this.#totals.failed += 1;
    if (outcome.effect !== 'refuse') return;
    this.#totals.wouldRefuse += 1;
    const row = {
      route: outcome.route, permission: outcome.permission ?? null, reason: outcome.reason,
      needs: [...(outcome.needs ?? [])].sort().join(' or ') || null,
      caller: outcome.caller, roles: [...(outcome.roles ?? [])].map(label).filter(Boolean).sort().join(',') || null,
      device: label(outcome.device), app: label(outcome.app), screenArea: label(outcome.screenArea),
    };
    const key = JSON.stringify(fields.map(field => row[field]));
    const known = this.#rows.get(key);
    if (known) {
      known.count += 1;
      known.lastAt = this.clock();
      return;
    }
    // Past the limit the totals still count, and the summary says some are not listed.
    if (this.#rows.size >= this.limit) return;
    const now = this.clock();
    this.#rows.set(key, { ...row, count: 1, reported: 1, firstAt: now, lastAt: now });
    this.logger?.warn?.('iam.warning.would_refuse', { ...row, count: 1 });
  }

  /** Logged on a timer even when nothing is wrong, so no warnings never means not looking. */
  summarize() {
    for (const row of this.#rows.values()) {
      if (row.count === row.reported) continue;
      this.logger?.warn?.('iam.warning.repeated', {
        ...Object.fromEntries(fields.map(field => [field, row[field]])), count: row.count - row.reported, total: row.count });
      row.reported = row.count;
    }
    const since = Object.fromEntries(Object.entries(this.#totals).map(([name, total]) => [name, total - this.#reported[name]]));
    this.#reported = { ...this.#totals };
    this.logger?.info?.('iam.warning.summary', { ...since, kinds: this.#rows.size, listIsFull: this.#rows.size >= this.limit });
  }

  list() {
    return [...this.#rows.values()].map(({ reported: _reported, ...row }) => row).sort((a, b) => b.count - a.count);
  }
}
