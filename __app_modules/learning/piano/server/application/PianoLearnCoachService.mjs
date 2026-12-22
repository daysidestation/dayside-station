import { applyCoachEvent, coachSummary, createCoachPlan, coachTaskKey, isGoldWork, projectCoach, reviewsPlayedOn, COACH_VERSION, MAX_DRILL_DEPTH } from '#shared/music/learnCoach.mjs';
import { resolveSkipMode, stepAccess } from '#shared/music/learnSkipping.mjs';
import { sittingTakes } from '#shared/music/learnCoach.mjs';
import { applyMoodJudgement, moodBasisLive } from '#shared/music/learnMood.mjs';
import { practiceKeyOfScore as keyOfScore } from '../../portable/music/practiceKey.mjs';
import { alreadyEarned, coinsEarned } from './PianoCoinLog.mjs';
import { coinsBeforeLog, coinsInOlderRecord } from './coinsBeforeLog.mjs';

const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const SCORE = /^[a-z0-9-]{1,120}$/;
const identity = (state) => JSON.stringify([state?.scoreId, state?.fingerprint]);
const canonical = (value) => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

export class PianoLearnCoachService {
  #queues = new Map();
  #seeded = new Set(); // players whose coins from before the log are known to be written
  #owed = new Map(); // player -> pieces whose pending save still has coins to note
  #owedRead = new Set(); // players whose pending saves from before a restart have been looked for
  /** `skipping` reads the household's `sheetmusic.learn.skipping` policy on each call, so a config reload applies. */
  constructor({ datastore, receiptStore, attemptStore, clock, timezone, logger, pieceLog = null, coinLog = null, skipping = null, moodJudge = null }) {
    this.moodJudge = moodJudge;
    if (!datastore || !receiptStore || !attemptStore || typeof clock !== 'function') throw new Error('Coaching persistence requires stores and clock');
    this.datastore = datastore;this.receiptStore = receiptStore;this.attemptStore = attemptStore;
    this.clock = clock;this.timezone = timezone;this.logger = logger;this.pieceLog = pieceLog;this.coinLog = coinLog;
    this.skipping = typeof skipping === 'function' ? skipping : () => skipping;
  }
  /**
   * Notes a chosen or played step that the child's skipping mode locks, judged on the
   * projection before this event. The kiosk enforces the lock; the server records the
   * take anyway and reports it, because the policy can change while a kiosk is open and a
   * refused item would block every later take in the kiosk's save queue. A recovery drill
   * is judged by the step it came from, and a review of a mastered passage is never locked.
   * A task that is no plan step (an old saved tempo) only meets the Silver gate on Gold work.
   */
  #noteLocked({ userId, plan, event, before }) {
    if (event.type !== 'selection' && event.type !== 'outcome') return;
    let root = event.task;
    while (root?.parent) root = root.parent;
    if (root.review) return;
    const segment = before.segments.find((item) => item.id === root.passageId);
    if (!segment) return;
    let mode;
    try { mode = resolveSkipMode({ skipping: this.skipping(), userId, scoreId: plan.scoreId, authored: segment.authoredLadder }); }
    catch { mode = resolveSkipMode({ userId, scoreId: plan.scoreId, authored: segment.authoredLadder }); }
    const key = coachTaskKey(root);
    const step = segment.skills.find((skill) => skill.key === key);
    const open = step ? stepAccess(segment, step, mode) === 'open'
      : mode === 'open' || !isGoldWork(root) || Boolean(segment.certification.silver);
    if (open) return;
    this.logger?.warn?.('piano.learn.coach.locked', { userId, scoreId: plan.scoreId, passageId: segment.id, skill: root.skill ?? null, type: event.type, mode });
  }
  /**
   * What this one take earned: its coins, and the piece levels it completed (all Bronze, all Silver, all Gold). It is
   * saved with the pending take, so a stop before the logs are written loses none of it. Null when it earned nothing.
   * `before` and `after` share a plan and a legacy record, so legacy credit, a
   * plan edit or a policy change can never be the cause. The legacy record credits a passage only under its old id;
   * after a new cut its bars are drawn again here, and still pay nothing.
   */
  #earned({ userId, plan, event, record, before, after, now, seeded }) {
    if (event.type !== 'outcome') return null;
    const total = after.piece.total;
    const older = coinsInOlderRecord(record);
    const units = after.segments.map((segment) => ({ id: segment.id, join: segment.kind === 'join', start: segment.inMeasure, end: segment.outMeasure }));
    const had = (unitId, metal) => older.length > 0 && alreadyEarned({ unit: units.find((unit) => unit.id === unitId), metal }, older, units);
    // With the older credit, as the piece would read had its passages kept their ids.
    const allBronze = ({ segments }) => segments.every((segment) => segment.kind === 'join' || Boolean(segment.certification.silver) || had(segment.id, 'bronze'));
    // A one-passage piece is that passage at every level.
    const hadPiece = total === 1 && had(units[0].id, 'bronze');
    // Without the older coins nobody can say whether these passages are new: no coin and no Bronze is dated then.
    // Piece Bronze is every passage's first certificate (stored `silver`; joins are not counted in it).
    // Piece Silver is the whole piece played: the final join (or the one passage of a one-passage piece).
    // Piece Gold is Polish open: every passage and join below the top Gold. Credit an old all-Silver piece earned before joins existed
    // is never paid again: the piece log keeps one entry per level.
    const reached = { bronze: seeded && allBronze(after) && !allBronze(before),
      silver: !hadPiece && after.piece.pieceSilver && !before.piece.pieceSilver,
      gold: !hadPiece && after.piece.polishReady === true && before.piece.polishReady !== true };
    const levels = total > 0 ? ['bronze', 'silver', 'gold'].filter((level) => reached[level]) : [];
    for (const level of levels) this.logger?.info?.('piano.learn.piece-certified', { userId, scoreId: plan.scoreId, level, passages: total });
    const coins = seeded && this.coinLog ? coinsEarned(before, after).filter(({ unitId, metal }) => !had(unitId, metal)) : [];
    if (!levels.length && !coins.length) return null;
    return { at: now, scoreId: plan.scoreId, fingerprint: plan.fingerprint, passages: total, levels, coins,
      // The coin log compares the coins' bars with every unit of the plan.
      segments: coins.length ? after.segments.map(({ id, kind, inMeasure, outMeasure }) => ({ id, ...(kind ? { kind } : {}), inMeasure, outMeasure })) : [] };
  }
  /**
   * Dates what a saved take earned. Both logs keep one entry per coin and level, so noting it again adds nothing.
   * False when something could not be written.
   */
  #note(userId, { at, scoreId, fingerprint, passages, levels, coins, segments }) {
    // Bronze and coins are judged against the older ones, so they wait until those are written down.
    const afterSeed = (write) => () => {
      if (this.coinLog?.seed && !this.coinLog.isSeeded(userId)) throw new Error('the coins from before the log are not written down');
      write();
    };
    const levelWrite = (level) => () => this.pieceLog?.note({ userId, scoreId, level, passages, fingerprint, at, strict: true });
    const writes = [...levels.map((level) => (level === 'bronze' ? afterSeed(levelWrite(level)) : levelWrite(level))),
      ...(coins.length ? [afterSeed(() => this.coinLog?.note({ userId, scoreId, coins, segments, fingerprint, at, strict: true }))] : [])];
    let noted = true;
    for (const write of writes) {
      try { write(); } catch (error) {
        noted = false;
        this.logger?.warn?.('piano.learn.coins-not-noted', { userId, scoreId, error: error?.message ?? String(error) });
      }
    }
    return noted;
  }
  /** This piece's coins are written or not; the contests wait for a player who is owed any. */
  #setOwed(userId, scoreKey, owed) {
    const pieces = this.#owed.get(userId) ?? new Set();
    this.#owed.set(userId, pieces);
    if (owed) pieces.add(scoreKey); else pieces.delete(scoreKey);
    if (pieces.size) this.coinLog?.hold?.(userId, 'an earned coin could not be written');
    else this.coinLog?.release?.(userId);
  }
  /**
   * Notes what the player's other pieces are owed, also from before a restart (looked for once per player). None of it
   * may cost the take at hand.
   */
  #noteOwed(userId, scoreKey) {
    const guard = (work) => {
      try { work(); } catch (error) { this.logger?.warn?.('piano.learn.coins-not-noted', { userId, error: error?.message ?? String(error) }); }
    };
    guard(() => {
      if (this.#owedRead.has(userId)) return;
      for (const key of this.receiptStore.listPending?.(userId) ?? []) {
        if (this.receiptStore.loadPending(userId, key)?.earned) this.#setOwed(userId, key, true);
      }
      this.#owedRead.add(userId);
    });
    for (const other of [...(this.#owed.get(userId) ?? [])]) if (other !== scoreKey) guard(() => this.#recover(userId, other));
  }
  /**
   * Writes down, once per player, the coins and piece levels held before coins were dated. It must run before a save:
   * the save replaces the summary they are read from. A failure is tried once more here, for one that lasts a moment. False
   * when that failed too: the contests are told, and it is tried again at the next event, which
   * then finds this take's coins in the summary too, so they stay undated. A take still pending here that carries no
   * dated coins (`seeded` not set) is read with the rest, for the same reason.
   * A log that is there and cannot be read is no failed seed: this take's coins wait for it like any that could not be
   * written.
   */
  #seedCoins(userId, scoreKey, again = true) {
    if (!this.coinLog?.seed || this.#seeded.has(userId)) return true;
    let seeded;
    try { seeded = this.coinLog.isSeeded(userId); } catch (error) {
      if (again) return this.#seedCoins(userId, scoreKey, false);
      this.logger?.warn?.('piano.learn.coin-log-unreadable', { userId, error: error?.message ?? String(error) });
      return true;
    }
    try {
      if (!seeded) {
        const pending = this.receiptStore.loadPending(userId, scoreKey);
        const unread = pending && !pending.seeded ? [{ record: { learnCoach: pending.stateAfter } }] : [];
        const { coins, levels } = coinsBeforeLog([...(this.datastore.listPractice(userId, { strict: true }) ?? []), ...unread]);
        this.pieceLog?.seed?.(userId, levels);
        this.coinLog.seed(userId, coins);
      }
      this.#seeded.add(userId);
      return true;
    } catch (error) {
      if (again) return this.#seedCoins(userId, scoreKey, false);
      this.coinLog.seedFailed?.(userId);
      this.logger?.warn?.('piano.learn.coins-not-seeded', { userId, error: error?.message ?? String(error) });
      return false;
    }
  }
  async #serial(userId, scoreKey, operation) {
    const key = `${userId}/${scoreKey}`;
    const previous = this.#queues.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(operation);
    this.#queues.set(key, next);
    try { return await next; }
    finally { if (this.#queues.get(key) === next) this.#queues.delete(key); }
  }
  #scope(userId, scoreKey) {
    if (!ID.test(String(userId)) || userId === 'guest' || !SCORE.test(String(scoreKey))) fail('Invalid coaching scope');
    const record = this.datastore.getPractice(userId, scoreKey);
    if (record === null) fail('Unknown piano profile');
    return record;
  }
  #state(record, wanted) {
    if (!wanted || identity(record.learnCoach) === identity(wanted)) return record.learnCoach ?? null;
    return record.learnCoachArchive?.[identity(wanted)] ?? null;
  }
  #saveState(userId, scoreKey, state) {
    const record = this.#scope(userId, scoreKey);
    const archive = { ...record.learnCoachArchive };
    if (record.learnCoach && identity(record.learnCoach) !== identity(state)) archive[identity(record.learnCoach)] = record.learnCoach;
    delete archive[identity(state)];
    const save = this.datastore.savePracticeAtomic ?? this.datastore.savePractice;
    if (save.call(this.datastore, userId, scoreKey, { ...record, learnCoach: state, learnCoachArchive: archive }) === false) fail('Could not save piano coaching progress', 503);
  }
  #recover(userId, scoreKey) {
    const pending = this.receiptStore.loadPending(userId, scoreKey);
    if (!pending) return void this.#setOwed(userId, scoreKey, false);
    const current = this.#state(this.#scope(userId, scoreKey), pending.stateAfter);
    if (!current || current.revision < pending.stateAfter.revision) this.#saveState(userId, scoreKey, pending.stateAfter);
    this.receiptStore.saveReceipt(userId, scoreKey, pending.id, pending.receipt);
    // Only once the take is durably saved, and before the pending record goes. It stays while a coin could not be
    // written, and the contests wait for it. Takes are noted in order: a later one is judged against the earlier.
    if (!(pending.earned ?? []).every((take) => this.#note(userId, take))) return void this.#setOwed(userId, scoreKey, true);
    this.receiptStore.clearPending(userId, scoreKey);
    this.#setOwed(userId, scoreKey, false);
  }
  #response(record, wanted = null, duplicate = false) {
    const state = this.#state(record, wanted);
    return { state, revision: state?.revision ?? 0, duplicate,
      legacy: { fingerprint: record.fingerprint, learn: record.learn, measures: record.measures, polish: record.polish } };
  }
  /**
   * Reviews the learner played today in their OTHER pieces (Stage 5): the household day's two reviews are one cap across
   * pieces, so the kiosk projects this piece with them (`projectCoach({ reviewedElsewhere })`) when the day still matches.
   * Null without a household timezone or when the records cannot be listed (the kiosk then caps per piece).
   */
  #reviewsToday(userId, scoreKey) {
    if (!this.timezone || typeof this.datastore.listPractice !== 'function') return null;
    try {
      const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: this.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(this.clock());
      const elsewhere = (this.datastore.listPractice(userId) ?? []).filter((entry) => entry?.scoreKey !== scoreKey)
        .reduce((sum, entry) => sum + reviewsPlayedOn(entry.record?.learnCoach, dayKey), 0);
      return { dayKey, elsewhere };
    } catch (error) {
      this.logger?.warn?.('piano.learn.coach.reviews-today-unreadable', { userId, scoreKey, error: error.message });
      return null;
    }
  }
  async get(userId, scoreKey, wanted = null) {
    return this.#serial(userId, scoreKey, () => {
      this.#scope(userId, scoreKey);
      if (this.receiptStore.loadPending(userId, scoreKey)) this.#seedCoins(userId, scoreKey); // finishing that save replaces a summary
      this.#recover(userId, scoreKey);
      return { ...this.#response(this.#scope(userId, scoreKey), wanted?.fingerprint ? wanted : null), reviewsToday: this.#reviewsToday(userId, scoreKey) };
    });
  }
  #plan(source, scoreKey) {
    if (source?.version !== COACH_VERSION || typeof source.fingerprint !== 'string' || !source.fingerprint.length
      || source.fingerprint.length > 256 || keyOfScore(source.scoreId) !== scoreKey
      || !Array.isArray(source.segments) || source.segments.length > 2000) fail('Invalid coaching plan');
    let plan;
    try { plan = createCoachPlan(source); } catch { fail('Invalid coaching plan'); }
    if (!plan.tasks.length || plan.tasks.some((task) => task.required != null && (!Number.isInteger(task.required) || task.required < 1 || task.required > 1000))) fail('Invalid coaching requirements');
    return plan;
  }
  #task(plan, task) {
    let current = task;let parentCount = 0;
    while (current) {
      const segment = plan.segments.find((item) => item.id === current.passageId);
      // A drill at the deepest allowed level (MAX_DRILL_DEPTH) has that many parents above it: the chain is one longer.
      if (++parentCount > MAX_DRILL_DEPTH + 1 || !segment || current.scoreId !== plan.scoreId || current.fingerprint !== plan.fingerprint
        || !Number.isInteger(current.range?.start) || !Number.isInteger(current.range?.end)
        || current.range.start < segment.inMeasure || current.range.end > segment.outMeasure || current.range.end < current.range.start
        || !Array.isArray(current.parts) || !current.parts.length || current.parts.some((part) => !segment.playableParts.includes(part))
        || !['free', 'metronome', 'cued'].includes(current.mode)
        || (current.assist != null && current.assist !== 'none')
        || (current.mode !== 'free' && (!Number.isFinite(current.tempoPercent) || current.tempoPercent <= 0 || current.tempoPercent > 100))
        || !current.criteria || Object.values(current.criteria).some((n) => !Number.isFinite(n) || n < 0 || n > 1)
        // A step down names the half it practises, and plays exactly that half's bars.
        || (current.stepDown != null && !plan.segments.some((item) => item.id === current.stepDown
          && item.inMeasure === current.range.start && item.outMeasure === current.range.end))) fail('Invalid coaching task');
      current = current.parent;
    }
    if (!task) fail('Missing coaching task');
  }
  #logMastery({ userId, plan, event, before, after, state }) {
    const passageId = event.task.passageId;
    const base = { userId, scoreId: plan.scoreId, passageId };
    if (event.type === 'set-aside') this.logger?.info?.('piano.learn.set-aside', base);
    if (event.type === 'skip-rhythm') this.logger?.info?.('piano.learn.rhythm.skip', base);
    if (event.type === 'review-skip') this.logger?.info?.('piano.learn.review.skip', base);
    // The coach's own exit (fall budget): no event of its own, so it is read off the state.
    if (event.type === 'outcome' && state.exits?.[passageId]?.win && !before.state.exits?.[passageId]?.win) {
      this.logger?.info?.('piano.learn.exit', { ...base, skill: event.task.skill ?? null, depth: event.task.depth ?? 0,
        effect: event.task.review ? 'review-skip' : state.setAside?.[passageId] === state.exits[passageId].dayKey ? 'set-aside' : 'skip-rhythm',
        ...(state.mood?.acted && state.mood.acted !== before.state.mood?.acted ? { mood: state.mood.label } : {}) });
    }
    const entry = state.evidence.at(-1);
    if (event.type === 'outcome' && event.task.assist === 'none' && entry?.id === event.id) {
      this.logger?.info?.('piano.learn.silver-check', { ...base, passed: entry.passedCredits.includes(entry.task.key),
        cleanliness: entry.result.criteria?.cleanliness ?? null });
    }
    for (const segment of after.segments) {
      for (const level of ['silver', 'gold']) {
        const earned = segment.certification[level];
        if (earned && !before.certifications[segment.id]?.[level]) {
          // Reading progress: how many takes the first (Bronze) certificate of a passage cost, so a child's
          // takes-to-Bronze can be read across pieces. One take is one evidence entry (a take that credits
          // several steps is still one), over the retained window.
          const takes = level === 'silver' && segment.kind !== 'join'
            ? state.evidence.filter((item) => item.task?.passageId === segment.id && (item.task.mode === 'free' || item.task.track === 'silver')).length
            : undefined;
          this.logger?.info?.('piano.learn.certified', { userId, scoreId: plan.scoreId, passageId: segment.id, level, provenance: earned.provenance,
            ...(segment.kind === 'join' ? { join: true } : {}), ...(takes !== undefined ? { takes } : {}) });
        }
      }
    }
  }
  /** The mood judge, after a saved take: never awaited, never fails the take. A judgement lands in the state through the queue. */
  #askMood({ userId, scoreKey, plan, state, now, dayKey }) {
    if (!this.moodJudge) return;
    const takes = sittingTakes(state.evidence, dayKey, now);
    Promise.resolve().then(() => this.moodJudge.afterTake({ userId, scoreId: plan.scoreId, scoreKey, takes, mood: state.mood ?? null, now, dayKey,
      loadAttempt: (id) => this.attemptStore.get(userId, id) }))
      .then((judgement) => (judgement ? this.noteMood(userId, scoreKey, plan, judgement) : null))
      .catch((error) => this.logger?.warn?.('piano.learn.mood.dropped', { learnerId: userId, reason: 'error', error: error.message }));
  }
  /** Keep a mood judgement in the coach state, unless the sitting it describes has ended or the plan changed. */
  async noteMood(userId, scoreKey, plan, judgement) {
    return this.#serial(userId, scoreKey, () => {
      const state = this.#state(this.#scope(userId, scoreKey), plan);
      const live = state && moodBasisLive(sittingTakes(state.evidence, judgement.dayKey, this.clock().toISOString()), judgement.basis);
      if (!live) { this.logger?.info?.('piano.learn.mood.dropped', { learnerId: userId, reason: state ? 'sitting-moved-on' : 'no-state' }); return null; }
      const next = applyMoodJudgement(state, judgement);
      this.#saveState(userId, scoreKey, next);
      return next.mood;
    });
  }
  async record(userId, scoreKey, body) {
    return this.#serial(userId, scoreKey, async () => {
      this.#scope(userId, scoreKey);
      // Once, and before anything is saved: tried again after this take's save, it would miss the take's coins.
      const seeded = this.#seedCoins(userId, scoreKey);
      this.#noteOwed(userId, scoreKey);
      this.#recover(userId, scoreKey);
      const event = body?.event;
      if (!ID.test(String(event?.id)) || event.profileId !== userId || !['selection', 'outcome', 'set-aside', 'skip-rhythm', 'review-skip'].includes(event.type)) fail('Invalid coaching event');
      const plan = this.#plan(body.plan, scoreKey);
      const signature = JSON.stringify(canonical(body));
      const receipt = this.receiptStore.getReceipt(userId, scoreKey, event.id);
      if (receipt) {
        if (receipt.signature !== signature) fail('Coaching event idempotency conflict', 409);
        return this.#response(this.#scope(userId, scoreKey), plan, true);
      }
      this.#task(plan, event.task);
      let result = null;
      if (event.type === 'outcome') {
        const attempt = await this.attemptStore.get(userId, event.id);
        if (!attempt) fail('Save the assessment before its coaching outcome', 409);
        if (attempt.user_id !== userId || attempt.prompt?.exercise_id !== plan.scoreId
          || !attempt.context?.learnCoachTask || coachTaskKey(attempt.context.learnCoachTask) !== coachTaskKey(event.task)) fail('Assessment does not belong to this coaching task');
        result = { ...attempt, ...(attempt.voided ? { validity: 'invalid' } : {}), inputContractVersion: attempt.context.inputContractVersion };
      }
      const record = this.#scope(userId, scoreKey);
      if (!this.timezone) fail('Household timezone is unavailable; progress was not saved', 503);
      const at = this.clock();
      const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: this.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
      const now = at.toISOString();
      const previous = this.#state(record, plan);
      const before = projectCoach({ plan, state: previous, legacy: record, dayKey });
      this.#noteLocked({ userId, plan, event, before });
      const applied = applyCoachEvent(previous, { ...event, result }, { plan, now, dayKey, legacy: record });
      const after = projectCoach({ plan, state: applied, legacy: record, dayKey });
      const state = { ...applied, summary: coachSummary(after, { now, state: applied }) };
      this.#logMastery({ userId, plan, event, before, after, state });
      const acknowledged = { signature, revision: state.revision, fingerprint: plan.fingerprint, scoreId: plan.scoreId };
      const earned = this.#earned({ userId, plan, event, record, before, after, now, seeded });
      // This save takes the place of one whose coins could not be noted, and takes its coins along.
      const owed = this.#owed.get(userId)?.has(scoreKey) ? this.receiptStore.loadPending(userId, scoreKey)?.earned ?? [] : [];
      const takes = [...owed, ...(earned ? [earned] : [])];
      this.receiptStore.savePending(userId, scoreKey, { id: event.id, stateAfter: state, receipt: acknowledged, seeded, ...(takes.length ? { earned: takes } : {}) });
      this.#recover(userId, scoreKey);
      this.logger?.info?.('piano.learn.saved', { userId, scoreId: plan.scoreId, eventId: event.id, revision: state.revision });
      if (event.type === 'outcome') this.#askMood({ userId, scoreKey, plan, state, now, dayKey });
      return this.#response(this.#scope(userId, scoreKey), plan);
    });
  }
}
