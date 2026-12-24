/**
 * Chores: a child marks today's job done, a grown-up says yes, and the job
 * pays its coins once.
 *
 * The chores are config (`market.chores`). What became of one chore, for one
 * person, on one household day is a `chore` item in the approvals a grown-up
 * already decides, under the id `chore:<chore>:<person>:<day>`:
 *
 *   (no item) to do → pending → approved
 *                       ↑  ↓
 *                      declined (sent back)
 *
 * That id is also the ref the payment is minted under, and EconomyService.mint
 * pays a ref once, whatever is asked of it. The payment comes first and the
 * saved `approved` second, so a crash between them leaves an item that is
 * still pending: approving it again pays nothing more, sending it back is
 * refused, and `recover()` at the next start finishes it.
 *
 * Whether coins move is the earning side's mode, as for every other earning:
 *   off      no chores anywhere, and nothing can be marked or approved
 *   dry-run  the steps are real, the coins are not: approved with `paid: 0`,
 *            and never paid later
 *   live     pays
 *
 * Port `earnings`: { mode(), mint(person, args), payment(person, ref) → entry | null }.
 */
import { CHORE_CURRENCY, choreIsOn, choreRef } from '../../domain/market/chores.mjs';
import { MarketError } from './MarketLedger.mjs';

const APPROVALS = 'approvals';
/** A decided chore is of no use after its day; the ledger keeps the payment. */
const KEEP_DECIDED_MS = 45 * 86400000;
const NAMES = { pending: 'waiting', approved: 'approved', declined: 'sent-back' };

export class ChoreService {
  #ledger; #calendar; #earnings; #people; #events; #logger;

  constructor({ ledger, calendar, earnings, people = null, events = null, logger = null }) {
    this.#ledger = ledger; this.#calendar = calendar; this.#earnings = earnings; this.#people = people;
    this.#events = events; this.#logger = logger;
  }

  mode() { return this.#earnings.mode(); }
  #store() { return this.#ledger.store; }
  #at() { return new Date(this.#ledger.now()).toISOString(); }
  #today() { const { date, weekday } = this.#calendar.at(this.#ledger.now()); return { day: date, weekday }; }
  #chores() { return this.#ledger.config().config.chores ?? []; }
  #items() { return this.#store().readState(APPROVALS); }

  #assertOpen() {
    const { valid, errors } = this.#ledger.config();
    if (!valid) throw new MarketError('CONFIG_INVALID', 'the market config is invalid; the economy is read-only', { errors });
    if (this.mode() === 'off') throw new MarketError('CHORES_OFF', 'Coins for jobs are switched off.');
  }

  /**
   * A child's jobs: today's, then any older one a grown-up has not looked at.
   * Null when there is nothing to show.
   */
  forPerson(person) {
    const mode = this.mode();
    if (mode === 'off' || !this.#ledger.config().valid) return null;
    const { day, weekday } = this.#today();
    const items = this.#items();
    const row = (item, { id, title, coins, approval }) => ({
      id, title, coins, day: item?.day ?? day, needsApproval: approval, state: NAMES[item?.state] ?? 'to-do',
      paid: item?.state === 'approved' ? item.paid : null, note: item?.state === 'declined' ? item.note ?? null : null,
    });
    const today = this.#chores().filter((c) => c.who.includes(person) && choreIsOn(c, weekday))
      .map((c) => ({ c, item: items[choreRef(c.id, person, day)] }))
      .map(({ c, item }) => row(item, { ...c, coins: item && item.state !== 'declined' ? item.amount : c.coins }));
    const shown = new Set(today.map((r) => choreRef(r.id, person, day)));
    const older = Object.values(items)
      .filter((a) => a.kind === 'chore' && a.state === 'pending' && a.person === person && !shown.has(a.id))
      .map((a) => row(a, { id: a.chore, title: a.title, coins: a.amount, approval: a.approval }));
    return today.length || older.length ? { mode, day, items: [...today, ...older] } : null;
  }

  /**
   * A child says a job is done. Saying it again changes nothing. `day` is the
   * day the child was looking at: a list left open over midnight does not mark
   * the next day's job.
   */
  async markDone({ person, chore: choreId, day: seen = null }) {
    return this.#store().withLock(async () => {
      this.#assertOpen();
      if (this.#people?.isKnown && !this.#people.isKnown(person)) throw new MarketError('UNKNOWN_PERSON', `unknown person ${person}`);
      const chore = this.#chores().find((c) => c.id === choreId);
      if (!chore) throw new MarketError('NO_CHORE', 'There is no such job.');
      if (!chore.who.includes(person)) throw new MarketError('NOT_YOURS', 'That job is for somebody else.');
      const { day, weekday } = this.#today();
      if (seen && seen !== day) throw new MarketError('NOT_TODAY', 'A new day has started. Look at your jobs again.');
      if (!choreIsOn(chore, weekday)) throw new MarketError('NOT_TODAY', 'That job is not for today.');

      const id = choreRef(chore.id, person, day);
      const before = this.#items()[id];
      if (!before || before.state === 'declined') {
        const item = {
          id, kind: 'chore', state: 'pending', chore: chore.id, title: chore.title, person, day,
          currency: CHORE_CURRENCY, amount: chore.coins, approval: chore.approval, createdAt: this.#at(),
        };
        const oldest = this.#ledger.now() - KEEP_DECIDED_MS;
        await this.#store().updateState(APPROVALS, (s) => Object.fromEntries([
          ...Object.entries(s).filter(([key, a]) => key !== id
            && !(a.kind === 'chore' && a.state !== 'pending' && Date.parse(a.decidedAt) < oldest)),
          [id, item],
        ]));
        this.#logger?.info?.('economy.chore.done', { chore: chore.id, person, day, again: !!before });
        if (this.#payment(item)) await this.#finish(item);
        else if (chore.approval) this.#events?.publish?.('economy.approval.requested', { id, kind: 'chore', person, currency: item.currency, amount: item.amount });
      }
      const item = this.#items()[id];
      if (item.state === 'pending' && !item.approval) await this.#approve(item, null);
      return { state: NAMES[this.#items()[id].state] };
    });
  }

  /** A grown-up says yes or sends the job back. Only a waiting job can be decided. */
  async decide(id, { approve, parent, note = null }) {
    return this.#store().withLock(async () => {
      const item = this.#items()[id];
      if (item?.kind !== 'chore' || item.state !== 'pending') throw new MarketError('NO_APPROVAL', 'nothing waiting with that id');
      if (String(parent).replace(/^admin:/, '') === item.person) throw new MarketError('NOT_PARENT', 'Somebody else has to look at your own job.');
      if (approve) {
        this.#assertOpen();
        await this.#approve(item, parent, note);
        return { state: 'approved' };
      }
      if (this.#payment(item)) {
        await this.#finish(item);
        throw new MarketError('ALREADY_PAID', 'That job was already approved and paid.');
      }
      await this.#save(item, { state: 'declined', decidedBy: parent, note });
      return { state: 'declined' };
    });
  }

  /** Finish what a crash cut short: jobs that were paid, and jobs that need nobody's yes. */
  async recover() {
    return this.#store().withLock(async () => {
      const open = Object.values(this.#items()).filter((a) => a.kind === 'chore' && a.state === 'pending');
      for (const item of open) {
        if (this.#payment(item)) await this.#finish(item);
        else if (!item.approval && this.mode() !== 'off' && this.#ledger.config().valid) await this.#approve(item, null);
      }
    });
  }

  #payment(item) { return this.#earnings.payment(item.person, item.id); }

  async #approve(item, parent, note = null) {
    if (this.mode() === 'live') {
      await this.#earnings.mint(item.person, {
        currency: item.currency, amount: item.amount, ref: item.id, ruleId: 'chore', evidenceRef: item.id,
        meta: { kind: 'chore', chore: { id: item.chore, title: item.title, day: item.day }, ...(parent ? { approvedBy: parent } : {}) },
      });
      await this.#finish(item, { decidedBy: parent, note });
    } else await this.#save(item, { state: 'approved', decidedBy: parent, note, paid: 0 });
  }

  /** The coins are in the ledger: save what the entry says. */
  async #finish(item, { decidedBy = null, note = null } = {}) {
    const entry = this.#payment(item);
    await this.#save(item, { state: 'approved', decidedBy: entry?.meta?.approvedBy ?? decidedBy, note, paid: item.amount });
  }

  async #save(item, decision) {
    await this.#store().updateState(APPROVALS, (s) => ({ ...s, [item.id]: { ...item, ...decision, decidedAt: this.#at() } }));
    const { chore, person, day } = item;
    this.#logger?.info?.('economy.chore.decided', { chore, person, day, state: decision.state, paid: decision.paid ?? 0, mode: this.mode(), by: decision.decidedBy });
    this.#events?.publish?.('economy.chore.decided', { id: item.id, chore, person, day, state: decision.state });
  }
}
