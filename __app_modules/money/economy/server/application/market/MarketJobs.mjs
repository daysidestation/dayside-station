/**
 * Scheduled market work (spec §4.3, §14, §15): the sweep (grants, entitlement
 * expiry, intents, pools, instruments, deposits), monthly reserve funding,
 * and the hourly integrity check. Each job is idempotent; a missed run
 * catches up on the next tick.
 */
import { settleWeeklyAwards } from './weeklyAwardSettlement.mjs';

export class MarketJobs {
  #contestResults; #weekTerms;
  #reportedStatementWeek;
  useContestResults(results) { this.#contestResults = results; }
  #ledger; #market; #money; #savings; #intents; #logger; #events; #scheduler; #calendar; #bank; #isParent; #lastIntegrity = null; #cancels = []; #running = false;

  /** scheduler: IApplicationScheduler ({ every(ms, task) → cancel, after(ms, task) → cancel }) */
  constructor({ ledger, market, money, savings, intents, scheduler = null, calendar = null, weekTerms = null, bank = null, isParent = null, logger = null, events = null }) {
    this.#weekTerms = weekTerms;
    this.#calendar = calendar; this.#bank = bank; this.#isParent = isParent;
    this.#ledger = ledger; this.#market = market; this.#money = money; this.#savings = savings; this.#intents = intents; this.#scheduler = scheduler;
    this.#logger = logger; this.#events = events;
  }

  #cfg() { return this.#ledger.config(); }

  /** One sweep. Never throws; each step is logged on failure. */
  async sweep() {
    if (this.#running) return { skipped: true };
    this.#running = true;
    const out = {};
    const step = async (name, fn) => {
      try { out[name] = await fn(); } catch (e) { out[name] = { error: e.message }; this.#logger?.warn?.('economy.jobs.step-failed', { step: name, error: e.message, code: e.code || null }); }
    };
    try {
      const { valid, config } = this.#cfg();
      if (!valid || config.mode === 'off') return { skipped: 'off' };
      await step('grants', () => this.#market.reapOrphanGrants());
      await step('entitlements', () => this.#market.expireEntitlements());
      await step('intents', () => this.#intents.prune());
      await step('pools', () => this.#money.sweepPools());
      await step('instruments', () => this.#money.sweepInstruments());
      await step('deposits', () => this.#savings.accrueAndMature());
      await step('reserve', () => this.fundReserveIfDue());
      await step('awards', () => this.settleAwards());
      await step('statements', () => this.printStatementsIfDue());
    } finally { this.#running = false; }
    return out;
  }

  /** Fund the reserve once per month on the configured day (ref is the month). */
  async fundReserveIfDue() {
    const { config } = this.#cfg();
    if (!config.reserve?.funding) return null;
    const d = new Date(this.#ledger.now());
    if (d.getUTCDate() < (config.jobs.reserve_funding_day ?? 1)) return null;
    const ref = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    return this.#money.fundReserve({ periodRef: ref });
  }

  // New awards carry their own weekly value. Only older, unpriced entries
  // can use an explicitly configured fixed exchange by rule.
  async settleAwards() {
    const { config } = this.#cfg();
    const types = config.currencies?.gems?.types || {};
    const rules = Object.entries(types).filter(([, t]) => t?.value?.settle_to);
    let n = await settleWeeklyAwards({ ledger: this.#ledger, config, calendar: this.#calendar, results: this.#contestResults, weekTerms: this.#weekTerms });
    if (!rules.length) return n;
    const lastClose = this.#lastWeekCloseMs();
    if (!lastClose) return n;
    for (const t of this.#ledger.transactions()) {
      if (t.meta?.legacy?.meta?.weeklyAward || !['payout', 'prize'].includes(t.type) || Date.parse(t.at) >= lastClose) continue;
      const ruleId = t.meta?.legacy?.ruleId ?? t.links?.ruleId ?? null;
      const typeEntry = rules.find(([key, ty]) => key === ruleId || ty.match?.rule === ruleId);
      if (!typeEntry) continue;
      const [typeId, ty] = typeEntry;
      for (const l of t.lines) {
        if (!l.account.startsWith('acct:') || !l.account.endsWith(':gems') || !(l.delta > 0)) continue;
        const ref = `gem-settle:${t.id}:${l.account}`;
        if (this.#ledger.findByRef(ref)) continue;
        const person = l.account.split(':')[1];
        const to = ty.value.settle_to;
        const prec = config.currencies[to]?.precision ?? 0;
        const amount = Math.round(l.delta * (ty.value.rate ?? 1) * 10 ** prec) / 10 ** prec;
        if (!(amount > 0)) continue;
        await this.#ledger.post({
          type: 'gem-settlement', ref, authorizedBy: { kind: 'system', job: 'gem-settlement' },
          links: { gemType: typeId, source: t.id, gems: l.delta },
          lines: [
            { account: l.account, delta: -l.delta, tranche: 'earned' },
            { account: `house:mint:gems`, delta: l.delta },
            { account: `house:mint:${to}`, delta: -amount },
            { account: `acct:${person}:wallet:${to}`, delta: amount, tranche: 'earned' },
          ],
        });
        n++;
      }
    }
    if (n) this.#logger?.info?.('economy.gems.settled', { count: n });
    return n;
  }

  /** Print every child's statement once per week, after the week close (config statements.print_at_week_close). */
  async printStatementsIfDue() {
    const { config } = this.#cfg();
    if (!config.statements?.print_at_week_close || !this.#bank) return 0;
    const close = this.#lastWeekCloseMs();
    if (!close || this.#ledger.now() < close) return 0;
    const done = this.#ledger.store.readState('statements');
    const key = new Date(close).toISOString().slice(0, 10);
    if (done[key]) {
      if (done[key].startedAt && done[key].printed == null && this.#reportedStatementWeek !== key) {
        this.#logger?.warn?.('economy.statement.delivery-uncertain', { week: key });
        this.#reportedStatementWeek = key;
      }
      return 0;
    }
    const statements = [];
    const people = new Set();
    for (const t of this.#ledger.transactions()) for (const l of t.lines) if (l.account.startsWith('acct:')) people.add(l.account.split(':')[1]);
    for (const person of people) {
      if (this.#isParent?.(person)) continue;
      const st = this.#bank.statementFor(person, close - 7 * 86400000, close);
      if (!st.lines.length) continue;
      statements.push({ person, statement: st });
    }

    // Reserve the week under the collection lock before sending any physical job.
    // A failed read or write must not turn the minute sweep into a print loop.
    let reserved = false;
    await this.#ledger.store.updateState('statements', state => {
      if (state[key]) return state;
      reserved = true;
      return { ...state, [key]: { startedAt: new Date(this.#ledger.now()).toISOString() } };
    });
    if (!reserved) return 0;
    let n = 0;
    for (const { person, statement } of statements) {
      try { await this.#money.printStatement({ person, statement }); n++; } catch (e) { this.#logger?.warn?.('economy.statement.print-failed', { person, error: e.message }); }
    }
    await this.#ledger.store.updateState('statements', (s) => ({ ...s, [key]: { printed: n, at: new Date(this.#ledger.now()).toISOString() } }));
    return n;
  }

  #lastWeekCloseMs() {
    return this.#calendar?.windowStart?.('week', this.#ledger.now()) ?? null;
  }

  /**
   * The last integrity result without running the check again (the overview
   * reads this; the hourly job and `integrity()` refresh it). Runs once when
   * nothing has been checked yet.
   */
  lastIntegrity() {
    if (!this.#lastIntegrity) this.integrity();
    return this.#lastIntegrity;
  }

  integrity() {
    const problems = this.#ledger.integrity({ escrowExpected: this.#expectedEscrow() });
    this.#lastIntegrity = { problems, checkedAt: new Date(this.#ledger.now()).toISOString() };
    if (problems.length) {
      this.#logger?.error?.('economy.integrity.mismatch', { count: problems.length, problems: problems.slice(0, 20) });
      this.#events?.publish?.('economy.integrity.mismatch', { count: problems.length });
    } else this.#logger?.info?.('economy.integrity.ok', {});
    return problems;
  }

  #expectedEscrow() {
    const out = { ...this.#market.expectedEscrow() };
    for (const i of Object.values(this.#money.instruments())) {
      if (i.kind === 'certificate' && ['pending-print', 'issued'].includes(i.state)) out[i.escrow] = (out[i.escrow] || 0) + i.amount.coins;
    }
    for (const a of this.#money.approvals('pending')) if (a.kind === 'transfer') out[a.escrow] = (out[a.escrow] || 0) + a.amount;
    // Pool-bought entitlements are already in market.expectedEscrow via entitlements state.
    return out;
  }

  start() {
    if (!this.#scheduler) throw new Error('MarketJobs.start requires a scheduler');
    const { config } = this.#cfg();
    const sweepMs = config.jobs?.sweep_every_ms ?? 60000;
    const integrityMs = config.jobs?.integrity_every_ms ?? 3600000;
    this.#cancels.push(
      this.#scheduler.every(sweepMs, () => this.sweep()),
      this.#scheduler.every(integrityMs, () => { try { this.integrity(); } catch (e) { this.#logger?.warn?.('economy.integrity.failed', { error: e.message }); } }),
      this.#scheduler.after(5000, () => this.sweep()),
    );
  }

  stop() { for (const c of this.#cancels) c?.(); this.#cancels = []; }
}
