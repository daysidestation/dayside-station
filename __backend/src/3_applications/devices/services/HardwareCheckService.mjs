/**
 * The hardware checklist: what to do around the house to prove each device works, answered by the device itself.
 *
 * It listens all the time, so every check knows when it last worked in normal use. While a round is open, a check
 * still waiting passes by itself when its proof arrives. What Station cannot see is answered by the person.
 *
 * The round and the last-worked times are kept in `store`, so a locked phone or a deploy loses nothing.
 */
import { matches, readChecklist } from '#domains/devices/hardwareCheck.mjs';

const SAVE_EVERY_MS = 10 * 60_000;
const ANSWERS = Object.freeze(['passed', 'failed', 'skipped', 'waiting']);

const iso = at => new Date(at).toISOString();

export class HardwareCheckService {
  #readChecks;
  #store;
  #clock;
  #logger;
  #checks = [];
  #saved = null;
  /** When a device was last heard at all, proof or not. */
  #heard = new Map();
  #savedAt = new Map();

  /**
   * @param {{ readChecks: () => unknown, store: { load(): object, save(value: object): void },
   *   clock?: { now(): number }, logger?: object }} deps
   */
  constructor({ readChecks, store, clock = Date, logger = null }) {
    this.#readChecks = readChecks;
    this.#store = store;
    this.#clock = clock;
    this.#logger = logger;
    this.#reload();
  }

  /** A message Station received. Called for every one, so it must stay cheap. */
  observe(message) {
    if (!message || typeof message !== 'object') return;
    for (const check of this.#checks) {
      if (check.seen && matches(check.seen, message)) this.#proved(check);
      else if (check.awake && matches(check.awake, message)) this.#heard.set(check.id, this.#clock.now());
    }
  }

  view() {
    this.#reload();
    const { round, lastWorked } = this.#state();
    return { at: iso(this.#clock.now()), startedAt: round?.startedAt ?? null, checks: this.#checks.map(check => {
      const answer = round?.answers[check.id];
      const heardAt = this.#heard.get(check.id);
      return { id: check.id, place: check.place, name: check.name, do: check.do, help: check.help, ask: check.ask,
        automatic: Boolean(check.seen), state: answer?.state ?? 'waiting', by: answer?.by ?? null, at: answer?.at ?? null,
        lastWorkedAt: lastWorked[check.id] ?? null, heardAt: heardAt ? iso(heardAt) : null };
    }) };
  }

  /** Opens a new round: every check waits again. When each last worked is kept. */
  start() {
    this.#state().round = { startedAt: iso(this.#clock.now()), answers: {} };
    this.#save();
    this.#logger?.info?.('devices.checks.started', { checks: this.#checks.length });
    return this.view();
  }

  /** A person's answer. Null for an unknown check; `waiting` asks for it again. */
  answer(id, state) {
    if (!ANSWERS.includes(state)) throw Object.assign(new Error('Unknown answer'), { code: 'INVALID_ANSWER' });
    const check = this.#checks.find(entry => entry.id === id);
    if (!check) return null;
    const { round, lastWorked } = this.#state();
    if (!round) throw Object.assign(new Error('Start a round first'), { code: 'NO_ROUND' });
    const at = iso(this.#clock.now());
    if (state === 'waiting') delete round.answers[id];
    else round.answers[id] = { state, by: 'person', at };
    if (state === 'passed') lastWorked[id] = at;
    this.#save();
    this.#logger?.info?.('devices.checks.answered', { id, state });
    return this.view();
  }

  #proved(check) {
    const now = this.#clock.now();
    const { round, lastWorked } = this.#state();
    lastWorked[check.id] = iso(now);
    this.#heard.set(check.id, now);
    const waiting = round && !round.answers[check.id];
    if (waiting) {
      round.answers[check.id] = { state: 'passed', by: 'signal', at: iso(now) };
      this.#logger?.info?.('devices.checks.proved', { id: check.id });
    }
    if (waiting || now - (this.#savedAt.get(check.id) ?? -Infinity) >= SAVE_EVERY_MS) {
      this.#savedAt.set(check.id, now);
      this.#save();
    }
  }

  #reload() {
    try { this.#checks = readChecklist(this.#readChecks()); } catch (err) {
      this.#logger?.warn?.('devices.checks.read-failed', { error: err.message });
    }
  }

  #state() {
    if (this.#saved) return this.#saved;
    let kept = null;
    try { kept = this.#store.load(); } catch (err) { this.#logger?.warn?.('devices.checks.load-failed', { error: err.message }); }
    const round = kept?.round?.startedAt ? { startedAt: kept.round.startedAt, answers: { ...kept.round.answers } } : null;
    this.#saved = { round, lastWorked: { ...kept?.lastWorked } };
    return this.#saved;
  }

  #save() {
    try { this.#store.save(this.#state()); } catch (err) {
      this.#logger?.warn?.('devices.checks.save-failed', { error: err.message });
    }
  }
}
