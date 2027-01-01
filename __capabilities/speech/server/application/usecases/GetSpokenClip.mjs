/**
 * GetSpokenClip — the audio for a line, made once and kept.
 *
 * A kept clip is answered as it is. Otherwise the gateway makes it, it is
 * kept, and it is answered. Keeping is best-effort: a store that cannot be
 * written still answers the clip it just made (and warns), because a screen
 * waiting to talk to a child outranks the cache.
 *
 * Two requests for the same line at once share one synthesis: a screen that
 * asks twice (a re-render, a double tap) must not pay twice.
 *
 * A gateway failure is `SpeechUnavailableError`, answered quickly so the
 * screen can show its words without a voice.
 *
 * SPEND IS BOUNDED. Kept clips are free; only NEW lines cost. At most
 * `maxNewClipsPerHour` new lines are made in any rolling hour (a screen in a
 * loop, or a page asking for every line it can think of, stops there), and
 * after a provider failure no new line is attempted for `failureBackoffMs`,
 * so an outage is not hammered by every screen. Both answer
 * `SpeechUnavailableError` at once; kept clips are still served.
 *
 * MONEY IS BOUNDED. Each voice account has a daily and a monthly dollar
 * budget (`SpeechBudget`). Before a new line is made its estimated cost is
 * checked against what the account has spent this day and month (a durable
 * ledger, so a restart does not reset it); a line that would cross either
 * limit is refused (`speech.budget.exhausted`), and crossing 80% warns once
 * (`speech.budget.nearly-spent`). The spend is recorded after a line is made.
 *
 * A LANGUAGE MAY HAVE ITS OWN GATEWAY (`routes`), e.g. Korean on another
 * provider. Its clips are kept under that gateway's source, checked and
 * charged against that gateway's account and budget, and a failure backs off
 * that gateway only, so one provider's outage never silences the other. The
 * hourly cap on new lines stays shared: it guards against a runaway screen,
 * whichever voice it asks for.
 */
import { SpokenLine } from '../../domain/SpokenLine.mjs';
import { SpokenClip } from '../../domain/SpokenClip.mjs';
import { SpeechUnavailableError } from '../../domain/errors.mjs';
import { SpeechBudget } from '../../domain/SpeechBudget.mjs';

const errText = (err) => (err && err.message) ? err.message : String(err);

export class GetSpokenClip {
  #gateway; #routes; #repository; #profile; #profiles; #logger; #now; #maxNewPerHour; #backoffMs; #budget; #ledger; #periodOf;
  /** epoch ms of each new line made in the last hour */
  #made = [];
  /** gateway -> epoch ms before which no new line is tried on it */
  #blockedUntil = new Map();
  /** profile and line text -> Promise<SpokenClip> while a synthesis is running */
  #inFlight = new Map();
  #ledgerTurn = Promise.resolve();
  #pending = new Set();
  // A line may have been paid for even if recording it failed. Keep a lower
  // bound per account and billing period until the ledger confirms the cost.
  #unconfirmed = new Map();

  /**
   * @param {object} deps
   * @param {import('../ports/ISpeechSynthesisGateway.mjs').ISpeechSynthesisGateway} deps.gateway
   * @param {import('../ports/ISpokenClipRepository.mjs').ISpokenClipRepository} deps.repository
   * @param {import('../../domain/VoiceProfile.mjs').VoiceProfile} deps.profile the household voice
   * @param {object} [deps.logger]
   * @param {() => number} [deps.now] epoch ms
   * @param {number} [deps.maxNewClipsPerHour] new lines made per rolling hour (default 120)
   * @param {number} [deps.failureBackoffMs] no new line after a provider failure for this long (default 30s)
   * @param {import('../ports/ISpeechSpendLedger.mjs').ISpeechSpendLedger} deps.spendLedger
   * @param {SpeechBudget} [deps.budget] this account's limits (default: SpeechBudget defaults)
   * @param {(epochMs: number) => {day: string, month: string}} deps.periodOf household day and month of an instant
   * @param {Object<string, {gateway: object, budget?: SpeechBudget}>} [deps.routes] languages made by another gateway
   */
  constructor({
    gateway, routes = {}, repository, profile, profiles = {}, logger = console, now = () => Date.now(),
    maxNewClipsPerHour = 120, failureBackoffMs = 30_000,
    spendLedger, budget = new SpeechBudget(), periodOf,
  } = {}) {
    if (!gateway || typeof gateway.synthesize !== 'function') throw new Error('GetSpokenClip requires a gateway');
    if (!repository || typeof repository.find !== 'function' || typeof repository.save !== 'function') throw new Error('GetSpokenClip requires a repository');
    if (!profile) throw new Error('GetSpokenClip requires a voice profile');
    if (!spendLedger || typeof spendLedger.spent !== 'function' || typeof spendLedger.record !== 'function') {
      throw new Error('GetSpokenClip requires a spend ledger: speech is never made without a budget');
    }
    if (typeof periodOf !== 'function') throw new Error('GetSpokenClip requires periodOf');
    this.#gateway = gateway;
    this.#routes = routes;
    this.#repository = repository;
    this.#profile = profile;
    this.#profiles = profiles;
    this.#logger = logger;
    this.#now = now;
    this.#maxNewPerHour = maxNewClipsPerHour;
    this.#backoffMs = failureBackoffMs;
    this.#ledger = spendLedger;
    this.#budget = budget;
    this.#periodOf = periodOf;
  }

  /**
   * @param {{text: string, lang?: string}} input
   * @returns {Promise<SpokenClip>}
   * @throws {import('../../domain/errors.mjs').InvalidSpokenLineError} a line that cannot be spoken
   * @throws {SpeechUnavailableError} the voice cannot be produced now
   */
  async execute({ text, lang } = {}) {
    if (lang !== undefined && !Object.hasOwn(this.#profiles, lang))
      throw new SpeechUnavailableError('Unsupported language');
    const profile = lang === undefined ? this.#profile : this.#profiles[lang];
    const line = SpokenLine.from(text);
    const started = this.#now();
    const route = this.#routeFor(lang);
    const sourceId = route.gateway.sourceId;

    let kept = null;
    try {
      kept = await this.#repository.find(sourceId, line, profile);
    } catch (err) {
      this.#log('warn', 'speech.clip.store-unreadable', { chars: line.length, error: errText(err) });
    }
    if (kept) {
      const clip = new SpokenClip({ ...kept, fromCache: true });
      this.#log('info', 'speech.clip.served', { chars: line.length, fromCache: true, bytes: clip.byteLength, ms: this.#now() - started });
      return clip;
    }

    const key = JSON.stringify([sourceId, profile.voice, profile.style, line.text]);
    const running = this.#inFlight.get(key);
    if (running) return running;
    const made = this.#make(route, line, started, profile);
    this.#inFlight.set(key, made);
    try {
      return await made;
    } finally {
      this.#inFlight.delete(key);
    }
  }

  /** The gateway and budget that make a language's lines. */
  #routeFor(lang) {
    const route = lang !== undefined && Object.hasOwn(this.#routes, lang) ? this.#routes[lang] : null;
    return route?.gateway
      ? { gateway: route.gateway, budget: route.budget ?? new SpeechBudget() }
      : { gateway: this.#gateway, budget: this.#budget };
  }

  // Serialize admission and settlement, leaving the provider calls parallel.
  // No read can observe a charge in both the ledger and the pending set.
  #withLedger(task) {
    const result = this.#ledgerTurn.then(task);
    this.#ledgerTurn = result.then(() => {}, () => {});
    return result;
  }

  async #reserve(gateway, budget, line) {
    const sourceId = gateway.sourceId;
    const now = this.#now();
    const blockedUntil = this.#blockedUntil.get(gateway) ?? 0;
    if (now < blockedUntil) {
      this.#log('debug', 'speech.clip.backing-off', { chars: line.length, source: sourceId, retryInMs: blockedUntil - now });
      throw new SpeechUnavailableError('The voice is unavailable right now');
    }
    this.#made = this.#made.filter((at) => now - at < 3_600_000);
    if (this.#made.length >= this.#maxNewPerHour) {
      this.#log('warn', 'speech.clip.over-budget', { chars: line.length, madeLastHour: this.#made.length, limit: this.#maxNewPerHour });
      throw new SpeechUnavailableError('Too many new lines this hour');
    }

    // Budget: refuse before spending, never after. An unreadable ledger
    // refuses too, since an unknown spend could already be over.
    const account = gateway.account;
    const period = this.#periodOf(now);
    const costUsd = gateway.estimateCostUsd(line);
    let spent;
    try {
      spent = await this.#ledger.spent(account, period);
    } catch (err) {
      this.#log('error', 'speech.budget.unreadable', { account, error: errText(err) });
      throw new SpeechUnavailableError('Speech spend could not be checked');
    }
    const minimum = this.#unconfirmed.get(account) ?? new Map();
    this.#unconfirmed.set(account, minimum);
    for (const key of minimum.keys()) if (key < period.month) minimum.delete(key);
    const before = { ...spent };
    for (const unit of ['day', 'month']) {
      const field = unit + 'Usd';
      const key = period[unit];
      if (before[field] >= (minimum.get(key) ?? 0)) minimum.delete(key);
      else before[field] = minimum.get(key);
    }
    spent = { ...before };
    for (const pending of this.#pending) {
      if (pending.account !== account) continue;
      if (pending.period.day === period.day) spent.dayUsd += pending.costUsd;
      if (pending.period.month === period.month) spent.monthUsd += pending.costUsd;
    }
    const verdict = budget.check(spent, costUsd);
    if (!verdict.allowed) {
      this.#log('warn', 'speech.budget.exhausted', {
        account, period: verdict.period, dayUsd: spent.dayUsd, monthUsd: spent.monthUsd,
        dailyUsd: budget.dailyUsd, monthlyUsd: budget.monthlyUsd, chars: line.length,
      });
      throw new SpeechUnavailableError('The speech budget is spent');
    }
    this.#made.push(now);
    const reservation = { account, period, costUsd, before, minimum };
    this.#pending.add(reservation);
    return reservation;
  }

  async #make({ gateway, budget }, line, started, profile) {
    const sourceId = gateway.sourceId;
    const reservation = await this.#withLedger(() => this.#reserve(gateway, budget, line));
    let clip;
    try {
      const produced = await gateway.synthesize(line, profile);
      clip = new SpokenClip({ audio: produced.audio, contentType: produced.contentType, fromCache: false });
    } catch (err) {
      this.#pending.delete(reservation);
      this.#blockedUntil.set(gateway, this.#now() + this.#backoffMs);
      this.#log('warn', 'speech.clip.failed', { chars: line.length, source: sourceId, error: errText(err), ms: this.#now() - started, backoffMs: this.#backoffMs });
      throw new SpeechUnavailableError('The voice is unavailable right now', { cause: err });
    }
    await this.#withLedger(() => this.#recordSpend(budget, reservation, line));
    try {
      await this.#repository.save(sourceId, line, profile, { audio: clip.audio, contentType: clip.contentType });
    } catch (err) {
      this.#log('warn', 'speech.clip.save-failed', { chars: line.length, error: errText(err) });
    }
    this.#log('info', 'speech.clip.served', { chars: line.length, fromCache: false, bytes: clip.byteLength, source: sourceId, ms: this.#now() - started });
    return clip;
  }

  /** Never throws: the line is made and paid for; a ledger hiccup must not lose it. */
  async #recordSpend(budget, reservation, line) {
    const { account, period, costUsd, before, minimum } = reservation;
    let failed = false;
    try {
      await this.#ledger.record(account, { ...period, usd: costUsd, chars: line.length });
    } catch (err) {
      failed = true;
      this.#log('error', 'speech.budget.record-failed', { account, usd: costUsd, error: errText(err) });
    } finally {
      this.#pending.delete(reservation);
    }
    const after = { dayUsd: before.dayUsd + costUsd, monthUsd: before.monthUsd + costUsd };
    for (const unit of ['day', 'month']) {
      const key = period[unit];
      const field = unit + 'Usd';
      if (failed || minimum.has(key)) minimum.set(key, after[field]);
      // Another line may finish out of order. Its warning should count only
      // completed lines, including this one, regardless of admission order.
      for (const pending of this.#pending) {
        if (pending.account === account && pending.period[unit] === key) pending.before[field] += costUsd;
      }
    }
    for (const p of budget.crossedWarning(before, after)) {
      this.#log('warn', 'speech.budget.nearly-spent', {
        account, period: p, spentUsd: p === 'day' ? after.dayUsd : after.monthUsd,
        limitUsd: p === 'day' ? budget.dailyUsd : budget.monthlyUsd,
      });
    }
  }

  #log(level, event, data) {
    try { this.#logger?.[level]?.(event, data); } catch { /* logging never breaks a clip */ }
  }
}

export default GetSpokenClip;
