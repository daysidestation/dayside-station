/**
 * The guided-lesson answer judge. Modelled on CardLadderTypedJudge: rules
 * first, only where they are certain, and the typed-decision model
 * (IDecisionGateway, Jev) for everything else.
 *
 * CORRECTNESS, NOT LETTERS (owner ruling 2026-12-18). A good-faith learner's
 * slips (spacing, spelling, a language's own kinds) do not make an answer
 * wrong when the word and grammar are clearly the intended ones, and no
 * regex can tell those from a different word or the wrong grammar, so the
 * model reads the attempt with the lesson's context.
 *
 * Everything the model is asked is config: a judge profile (facts sent as
 * data, the questions and their instructions, and the verdict rules with
 * their thresholds; see domain/guidedLesson/judgeProfile.mjs and
 * __docs/reference/school/judge-profiles.md). The topic adapter supplies the
 * language name, its notes, extra slip kinds and the letter-by-letter
 * speller as data. This module holds no prompt text and knows no language.
 *
 * The judge only reports: right, close (`close: true`), a miss, not a real
 * try (`effort`), or unsure (neutral). The engine's grading policy decides
 * what earns credit. The learner's attempt and the lesson text reach the
 * model only as data fields, never in the instructions.
 */
import { choice, score, yesNo } from '#apps/common/ports/IDecisionGateway.mjs';
import { decide, missingAnswers, valuesOf } from '../../domain/guidedLesson/judgeProfile.mjs';

/** A hard wall clock over the model call, in case a gateway ignores `timeout`. */
export const DEADLINE_MS = 3500;
const ATTEMPT_MAX = 200;

/** The printed sentence with ___ for the blank, both sides kept. */
export function sentenceOf(prompt) {
  if (typeof prompt === 'string') return prompt;
  if (!Array.isArray(prompt)) return null;
  return prompt.map((part) => (typeof part === 'string' ? part : '___')).join(' ').replace(/\s+/g, ' ').trim();
}

/** Every fact a profile may send (JUDGE_FACTS), from the item, its step and target, and the topic. */
export function factsOf({ item, step, target, attempt, topic }) {
  const lines = (target?.context ?? []).map((line) => line.en).filter(Boolean);
  const examples = [item?.answer, ...(item?.accept ?? [])].filter((v) => typeof v === 'string');
  const spell = (text) => (typeof text === 'string' && topic?.spell ? topic.spell(text) : null);
  return {
    language: topic?.language ?? null,
    languageNotes: topic?.notes ?? null,
    point: [step?.title, step?.rule ?? step?.explain].filter(Boolean).join(': ') || null,
    rule: step?.rule ?? step?.explain ?? null,
    instruction: item?.ask ?? target?.ask ?? step?.ask ?? null,
    sentence: sentenceOf(item?.prompt),
    meaning: item?.gloss ?? (lines.length ? lines.join(' ') : null),
    answer: item?.answer ?? null,
    accepted: item?.accept ?? [],
    examples,
    open: Boolean(item?.open),
    attempt,
    answerSpelling: spell(item?.answer),
    attemptSpelling: spell(attempt),
  };
}

/** The profile's questions as IDecisionGateway questions (a choice gains the topic's slip kinds). */
export function questionsOf(profile, topic) {
  return Object.fromEntries(
    profile.questions.map((q) => [
      q.id,
      q.type === 'yesNo'
        ? yesNo(q.instructions)
        : q.type === 'score'
          ? score(q.instructions, [...q.levels])
          : choice(q.instructions, { ...q.options, ...(q.withTopicSlips ? topic?.slipKinds : {}) }),
    ]),
  );
}

// The judge could not decide: neutral, and the engine's policy says what follows.
const unsureVerdict = (by, extra = {}) => ({ correct: false, mistake: 'unsure', by, neutral: true, confidence: null, ...extra });
const rulesVerdict = (rules, by) => ({
  correct: Boolean(rules?.correct),
  mistake: rules?.correct ? null : (rules?.mistake ?? 'form'),
  by,
  confidence: null,
});

/** A profile's conclusion as the verdict the engine reads. */
function verdictOf({ outcome, mistake, slip, reason, confidence }) {
  const tail = { ...(slip ? { slip } : {}), by: 'model', confidence };
  if (outcome === 'right') return { correct: true, mistake: null, ...tail };
  if (outcome === 'close') return { correct: false, mistake: mistake ?? 'form', close: true, ...tail };
  if (outcome === 'miss') return { correct: false, mistake: mistake ?? 'form', ...tail };
  if (outcome === 'effort') return { correct: false, mistake: 'effort', by: 'model', confidence };
  return unsureVerdict('rules', { confidence, ...(reason ? { unsure: reason } : {}) });
}

/**
 * Judge one typed answer the rules could not settle.
 * @param {{decision?: object}} context - `context.decision` is an IDecisionGateway (or absent)
 * @param {{item, step?, target?, value: string, rules, profile?, topic?}} input
 *   `profile` is the validated judge profile for this item; `topic` its topic adapter
 * @param {{logger?: object, meta?: object, timeoutMs?: number, deadlineMs?: number}} [options]
 * @returns {Promise<{correct, mistake, slip?, close?, by: 'model'|'rules'|'fallback', confidence, neutral?}|null>}
 *   null when the rules are certain (no judgment needed).
 */
export async function judgeAnswer(context, { item, step, target, value, rules, profile, topic }, options = {}) {
  const { logger, meta = {}, timeoutMs = 3000, deadlineMs = DEADLINE_MS } = options;
  const now = Date.now;
  if (!rules?.provisional || typeof value !== 'string' || typeof item?.answer !== 'string') return null;
  const decision = context?.decision?.isConfigured?.() === false ? null : context?.decision;
  const open = Boolean(item.open);
  // With no model (or no profile), an open guess has nothing to judge it:
  // unsure, so the engine's policy decides. A closed one keeps the rules.
  if (!decision?.evaluate || !profile) return open ? unsureVerdict('rules') : rulesVerdict(rules, 'rules');
  const attempt = value.normalize('NFC').trim().slice(0, ATTEMPT_MAX);
  const all = factsOf({ item, step, target, attempt, topic });
  const facts = Object.fromEntries(profile.facts.map((name) => [name, all[name]]));
  const startedAt = now();
  const log = (level, event, data) => {
    try {
      logger?.[level]?.(event, {
        ...meta,
        profile: profile.id,
        ...(open ? { open: true } : {}),
        attempt,
        rules: rules.mistake,
        ...data,
        ms: now() - startedAt,
      });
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
      decision.evaluate(facts, questionsOf(profile, topic), { timeout: timeoutMs }),
      deadline,
    ]);
    const values = valuesOf(profile, result?.answers, topic);
    const missing = missingAnswers(profile, values);
    if (missing.length) throw new Error('malformed decision: ' + missing.join(', '));
    const decided = decide(profile, values, topic);
    const verdict = verdictOf(decided);
    // Every answer is logged, so a verdict can be audited against its profile.
    log('info', 'school.guided-lesson.judge', {
      model: result.model ?? null,
      ...values,
      outcome: decided.outcome,
      jev: decided.outcome === 'unsure' ? 'unsure' : 'decided',
      ...(decided.reason ? { unsure: decided.reason } : {}),
      correct: verdict.correct,
      mistake: verdict.mistake,
      ...(verdict.slip ? { slip: verdict.slip } : {}),
      ...(verdict.close ? { close: true } : {}),
      confidence: verdict.confidence,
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
