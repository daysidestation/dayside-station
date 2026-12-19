/**
 * The guided-lesson answer judge. Modelled on CardLadderTypedJudge: rules
 * first, only where they are certain, and the typed-decision model
 * (IDecisionGateway, Jev) for everything else.
 *
 * CORRECTNESS, NOT LETTERS (owner ruling 2026-12-18). A child filling in a
 * workbook blank is a good-faith learner: wrong spacing, a spelling slip or a
 * wrong/missing 받침 does not make the answer wrong when the word and grammar
 * are clearly the intended ones. He may also type the whole sentence around
 * the blank. No regex can tell those from a different word, a negation or the
 * wrong grammar for the point being practised, so the model reads the attempt
 * with the lesson's context.
 *
 *   rules certain (korean.grade): empty, personal, count, exact, spacing only
 *     (right with a slip), exact answer + printed suffix → no call
 *   everything else is provisional → Jev, two atomic questions:
 *     `correct`  Score on CORRECT_LEVELS → the verdict
 *     `slip`     Choice on SLIP_KINDS   → what kind of slip; it shapes the
 *                feedback and must not contradict the score
 *
 * Jev's score stands only when its confidence is at least MIN_CONFIDENCE and
 * the two answers agree. Otherwise the rules decide and the attempt is
 * neutral (not counted as a miss). With no decision model the rules decide as
 * before. The learner's attempt and the lesson text reach the model only as
 * data fields, never in the instructions.
 */
import { choice as choiceQuestion, score as scoreQuestion } from '#apps/common/ports/IDecisionGateway.mjs';
import { jamoBySyllable } from '../../domain/cardLadder/index.mjs';

/** How right the attempt is, lowest first. */
export const CORRECT_LEVELS = Object.freeze([
  'Wrong: a different word, the wrong grammar for `point`, a negated or opposite meaning, several guesses, the answer buried inside a different word, or junk',
  'Partly right: `point` is attempted, but the form is wrong',
  'Right with slips: the intended word and grammar, with spacing, spelling or 받침 off',
  'Fully right: the intended answer, or another valid wording that fits the blank, alone or inside the whole sentence',
]);
const [WRONG, PARTLY, SLIPS, FULLY] = [0, 1, 2, 3];

/** What kind of slip the attempt has. Informational, but checked against the score. */
export const SLIP_KINDS = Object.freeze({
  none: 'No slip: written as the answer is printed',
  spacing: 'Only the spacing differs',
  spelling: 'A spelling or typing slip in the intended word',
  batchim: 'A wrong or missing 받침 (final consonant) in the intended word',
  'printed-suffix': 'The answer plus the words already printed after the blank, typed into the blank',
  sentence: 'The whole sentence typed out, with the intended answer in the blank',
  form: 'The intended word with a wrong ending, tense or particle',
  different: 'A different word or meaning, or not an answer',
});
const SLIPS_THAT_COUNT = new Set(['spacing', 'spelling', 'batchim']);

// The card ladder's floor, from its replay of every past typed answer
// (CardLadderTypedJudge, 2026-11-03): Jev's wrong verdicts were its unsure ones.
export const MIN_CONFIDENCE = 0.4;
/** A hard wall clock over the model call, in case a gateway ignores `timeout`. */
export const DEADLINE_MS = 3500;
const ATTEMPT_MAX = 200;

const INSTRUCTIONS =
  'A child learning Korean is filling in a workbook blank that practises `point`. ' +
  'Judge whether `attempt` shows they produced the intended answer and used `point` correctly. ' +
  'This is a good-faith learner: spacing, a spelling slip or a wrong/missing 받침 does not make an answer wrong ' +
  'if the word and grammar are clearly the intended ones. A different word, the wrong grammar form for `point`, ' +
  'a negated/opposite meaning, or junk is wrong. A list of several guesses is wrong, and so is the answer buried ' +
  'inside a different word (나가요 for 가요). The attempt may be just the blank or the whole sentence; words ' +
  'printed in `sentence` around the blank (such as 안 or 못) belong to the sentence, not to the attempt. ' +
  '`answerJamo` and `attemptJamo` spell both out letter by letter, to tell a 받침 slip from a different word.';
const SLIP_INSTRUCTIONS =
  'How does `attempt` differ from `answer` (or the `accepted` wordings)? The attempt may be the whole sentence; that is not a slip.';


/** The printed sentence with ___ for the blank, both sides kept. */
export function sentenceOf(prompt) {
  if (typeof prompt === 'string') return prompt;
  if (!Array.isArray(prompt)) return null;
  return prompt.map((part) => (typeof part === 'string' ? part : '___')).join(' ').replace(/\s+/g, ' ').trim();
}

/** Every piece of context the item, its step and its target carry, as data. */
export function contextOf({ item, step, target }) {
  const point = [step?.title, step?.rule ?? step?.explain].filter(Boolean).join(': ') || null;
  const lines = (target?.context ?? []).map((line) => line.en).filter(Boolean);
  return {
    point,
    instruction: item?.ask ?? target?.ask ?? step?.ask ?? null,
    sentence: sentenceOf(item?.prompt),
    meaning: item?.gloss ?? (lines.length ? lines.join(' ') : null),
    answer: item?.answer,
    accepted: item?.accept ?? [],
  };
}

// The judge could not decide: the rules' verdict is kept for the record, the
// attempt is neutral and the screen says it could not check.
const unsureVerdict = (by, extra = {}) => ({ correct: false, mistake: 'unsure', by, neutral: true, confidence: null, ...extra });
const rulesVerdict = (rules, by, extra = {}) => ({
  correct: Boolean(rules?.correct),
  mistake: rules?.correct ? null : (rules?.mistake ?? 'form'),
  by,
  confidence: null,
  ...extra,
});

/**
 * Judge one typed answer the rules could not settle.
 * @param {{decision?: object}} context - `context.decision` is an IDecisionGateway (or absent)
 * @param {{item, step?, target?, value: string, rules: {correct, mistake, provisional?}}} input
 * @param {{logger?: object, meta?: object, timeoutMs?: number, now?: () => number}} [options]
 * @returns {Promise<{correct, mistake, slip?, by: 'model'|'rules'|'fallback', confidence, neutral?}|null>}
 *   null when the rules are certain (no judgment needed).
 */
export async function judgeAnswer(context, { item, step, target, value, rules }, options = {}) {
  const { logger, meta = {}, timeoutMs = 3000, deadlineMs = DEADLINE_MS } = options;
  const now = Date.now;
  if (!rules?.provisional || typeof value !== 'string' || typeof item?.answer !== 'string') return null;
  const decision = context?.decision?.isConfigured?.() === false ? null : context?.decision;
  if (!decision?.evaluate) return rulesVerdict(rules, 'rules');
  const attempt = value.normalize('NFC').trim().slice(0, ATTEMPT_MAX);
  const facts = {
    ...contextOf({ item, step, target }),
    attempt,
    answerJamo: jamoBySyllable(item.answer),
    attemptJamo: jamoBySyllable(attempt),
  };
  const startedAt = now();
  const log = (level, event, data) => {
    try {
      logger?.[level]?.(event, { ...meta, attempt, rules: rules.mistake, ...data, ms: now() - startedAt });
    } catch {
      /* A logger fault never fails a judged answer. */
    }
  };
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('deadline')), deadlineMs);
    });
    const result = await Promise.race([
      decision.evaluate(
        facts,
        {
          correct: scoreQuestion(INSTRUCTIONS, [...CORRECT_LEVELS]),
          slip: choiceQuestion(SLIP_INSTRUCTIONS, { ...SLIP_KINDS }),
        },
        { timeout: timeoutMs },
      ),
      deadline,
    ]);
    const correct = result?.answers?.correct;
    if (!Number.isFinite(correct?.score)) throw new Error('malformed decision');
    const level = Math.min(FULLY, Math.max(WRONG, Math.round(correct.score)));
    const slipChoice = result.answers.slip?.choice;
    const slip = Object.hasOwn(SLIP_KINDS, slipChoice ?? '') ? slipChoice : null;
    const confidence = Number.isFinite(correct.confidence) ? correct.confidence : null;
    const passes = level >= SLIPS;
    const contradiction =
      (passes && ['different', 'form'].includes(slip)) ||
      (!passes && (['none', 'sentence'].includes(slip) || SLIPS_THAT_COUNT.has(slip)));
    const unsure = confidence == null || confidence < MIN_CONFIDENCE ? 'low-confidence' : contradiction ? 'contradiction' : null;
    const verdict = unsure
      ? unsureVerdict('rules', { confidence })
      : passes
        ? {
            correct: true,
            mistake: null,
            by: 'model',
            confidence,
            ...(level === SLIPS || SLIPS_THAT_COUNT.has(slip)
              ? { slip: SLIPS_THAT_COUNT.has(slip) ? slip : 'spelling' }
              : {}),
          }
        : {
            correct: false,
            mistake: slip === 'printed-suffix' ? 'printed' : 'form',
            ...(slip && slip !== 'none' ? { slip } : {}),
            by: 'model',
            confidence,
          };
    log('info', 'school.guided-lesson.judge', {
      model: result.model ?? null,
      level: correct.score,
      jevSlip: slip,
      confidence,
      jev: unsure ? 'unsure' : 'decided',
      ...(unsure ? { unsure } : {}),
      correct: verdict.correct,
      mistake: verdict.mistake,
      by: verdict.by,
    });
    return verdict;
  } catch (error) {
    log('warn', 'school.guided-lesson.judge-fallback', { error: error?.message ?? String(error) });
    return unsureVerdict('fallback');
  } finally {
    clearTimeout(timer);
  }
}
