import { contentHash } from '../../portable/practice/lessonExpectation.mjs';
import yaml from 'js-yaml';
import { choice } from '#apps/common/ports/IDecisionGateway.mjs';
import { MOOD_LABELS, moodActs, moodDue, moodSummary, normalizeMoodConfig } from '#shared/music/learnMood.mjs';

const MOOD_INSTRUCTIONS = [
  'The state summarises a child\'s current piano practice sitting on the Learn coach, a ladder of steps (bars, hands, mode).',
  'A drill (`drillDepth` > 0) is a smaller step the coach chose after misses; `drillReason` says why (same-spot: the same notes went wrong twice).',
  '`outcomes` read P pass, M miss, A assisted (a note was shown after a long wait).',
  '`steps` bins the takes per step; `touch` is how the keys were pressed (`simultaneousShare` well above `scoreChordShare` with very short gaps is mashing).',
  'Which best describes the child right now?',
].join(' ');

const MOOD_OPTIONS = Object.freeze({
  trying: 'Working at it with ordinary effort: some misses, mistakes that vary or shrink, a normal pace.',
  flowing: 'Going well: passing or nearly, clean and steady, climbing the ladder.',
  frustrated: 'Trying hard and stuck: the same red notes again, many takes since a pass, cleanliness or pass rate falling, long waits or reveals.',
  disengaged: 'Not really playing the music: mashing keys, barely playing (low completeness, stalls, idle waits) or flicking through takes.',
});

/** The one `choice` question the mood judge asks. */
export function moodQuestion() {
  return choice(MOOD_INSTRUCTIONS, { ...MOOD_OPTIONS });
}

/** `{ label, confidence, probabilities }` from a choice answer, or null when unusable. */
export function moodFromAnswer(answer) {
  if (!answer || typeof answer !== 'object' || !MOOD_LABELS.includes(answer.choice)) return null;
  const confidence = Number(answer.confidence);
  if (!Number.isFinite(confidence)) return null;
  return { label: answer.choice, confidence: Math.round(confidence * 1000) / 1000, probabilities: answer.probabilities ?? null };
}

/** The YAML the judge reads (the summary), and its digest for the log. */
export function moodState(summary) {
  const text = yaml.dump(summary, { lineWidth: 160, noRefs: true });
  return { text, digest: contentHash(text).slice(0, 12) };
}

/**
 * JudgeLearnMood — the Learn coach's mood judge (design 2026-12-18). After a recorded take the coach service asks it,
 * without waiting: when `sheetmusic.moodJudge` is on and the throttle says a judgement is due, one scoped decision-gateway
 * `choice` call ({ app: 'piano', feature: 'learn-mood' }) reads the sitting's YAML summary (`moodSummary`) and names the
 * learner's state. A timeout, an error, a missing gateway or an unusable answer is null: nothing is kept and the coach
 * runs as it would without the judge. One judgement per learner and piece is in flight at a time.
 */
export class JudgeLearnMood {
  #gateway; #config; #timeoutMs; #scheduler; #logger; #clock;
  #inFlight = new Set();

  constructor({ decisionGateway, config = () => null, timeoutMs = 8000, scheduler = null, logger = console, clock = () => Date.now() }) {
    this.#gateway = decisionGateway;
    this.#config = typeof config === 'function' ? config : () => config;
    this.#timeoutMs = timeoutMs;
    this.#scheduler = scheduler;
    this.#logger = logger;
    this.#clock = clock;
  }

  /** The household's `sheetmusic.moodJudge`, normalised (read per call, so a config reload applies). */
  config() {
    try { return normalizeMoodConfig(this.#config()); } catch { return normalizeMoodConfig(null); }
  }

  /**
   * After a take: `takes` are the current sitting's coach evidence entries (oldest first), `mood` the state's last
   * judgement, `now` the take's ISO time, `loadAttempt(id)` the take's attempt record. Resolves to the judgement to keep
   * (`{ label, confidence, at, dayKey, basis, takes, acts }`) or null. Never rejects.
   */
  async afterTake({ userId, scoreId, scoreKey, takes, mood = null, now, dayKey, loadAttempt = null }) {
    const config = this.config();
    if (!config.enabled || !moodDue({ takes, mood, now, config })) return null;
    const key = `${userId}|${scoreKey}`;
    if (this.#inFlight.has(key)) return null;
    this.#inFlight.add(key);
    const started = this.#clock();
    const facts = { learnerId: userId, scoreId, takes: takes.length };
    const fallback = (reason, extra = {}) => {
      this.#logger.warn?.('piano.learn.mood.fallback', { ...facts, reason, ms: this.#clock() - started, ...extra });
      return null;
    };
    try {
      const items = await Promise.all(takes.map(async (entry) => {
        let attempt = null;
        try { attempt = loadAttempt ? await loadAttempt(entry.id) : null; } catch { attempt = null; }
        return { entry, attempt };
      }));
      const summary = moodSummary({ takes: items, now });
      if (!summary) return fallback('no-summary');
      if (!this.#gateway || typeof this.#gateway.evaluate !== 'function') return fallback('no-gateway');
      const { text, digest } = moodState(summary);
      const call = this.#gateway.evaluate(text, { mood: moodQuestion() }, { timeout: this.#timeoutMs });
      const res = this.#scheduler?.withDeadline
        ? await this.#scheduler.withDeadline(call, { milliseconds: this.#timeoutMs, description: 'learn-mood' })
        : await call;
      const answer = moodFromAnswer(res?.answers?.mood);
      if (!answer) return fallback('no-answer', { inputsDigest: digest });
      // `wouldAct`: the label and confidence call for the earlier win. `acted`: the coach will take it (`act: true`).
      const wouldAct = moodActs(answer, config.minConfidence);
      const acts = wouldAct && config.act;
      this.#logger.info?.('piano.learn.mood', {
        ...facts, label: answer.label, confidence: answer.confidence, acted: acts, wouldAct, inputsDigest: digest,
        probabilities: answer.probabilities, model: res?.model ?? null, inputTokens: res?.usage?.inputTokens ?? null, ms: this.#clock() - started,
      });
      return { label: answer.label, confidence: answer.confidence, at: now, dayKey, basis: takes.at(-1).id, takes: takes.length, acts };
    } catch (err) {
      return fallback(/timed out|deadline|timeout/i.test(err?.message || '') ? 'timeout' : 'error', { error: err?.message });
    } finally {
      this.#inFlight.delete(key);
    }
  }
}

export default JudgeLearnMood;
