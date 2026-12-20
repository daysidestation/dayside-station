/**
 * Asking the typed-decision model (IDecisionGateway) what a judge profile
 * says to ask: the profile's facts as data, its questions as gateway
 * questions, and its verdict rules over the answers. The wording is all in
 * the profile (config); see __docs/reference/school/judge-profiles.md.
 */
import { choice, score, yesNo } from '#apps/common/ports/IDecisionGateway.mjs';
import { decide, missingAnswers, optionsOf, valuesOf } from '../../domain/guidedLesson/judgeProfile.mjs';

/**
 * The profile's questions as gateway questions. A choice gains the topic's
 * slip kinds (`withTopicSlips`) and the caller's options (`withOptions`,
 * `supplied[id]`). `asked` limits them to some ids.
 */
export function questionsOf(profile, topic, supplied = {}, asked = null) {
  return Object.fromEntries(
    profile.questions
      .filter((q) => !asked || asked.includes(q.id))
      .map((q) => [
        q.id,
        q.type === 'yesNo'
          ? yesNo(q.instructions)
          : q.type === 'score'
            ? score(q.instructions, [...q.levels])
            : choice(q.instructions, optionsOf(q, topic, supplied)),
      ]),
  );
}

/** Only the facts the profile sends. */
export const factsFor = (profile, all) => Object.fromEntries(profile.facts.map((name) => [name, all[name] ?? null]));

/**
 * Ask the model and apply the profile's rules.
 * @returns {Promise<{decided, values, model}|null>} null when there is no
 *   model or profile, or the call failed or came back empty. A reply missing
 *   a required answer decides `unsure` (reason `malformed`).
 */
export async function askProfile(decision, profile, facts, { topic, supplied = {}, asked = null, timeout = 3000 } = {}) {
  if (!profile || !decision?.evaluate) return null;
  try {
    const result = await decision.evaluate(factsFor(profile, facts), questionsOf(profile, topic, supplied, asked), {
      timeout,
    });
    if (!result?.answers) return null;
    const values = valuesOf(profile, result.answers, topic, supplied);
    if (missingAnswers(profile, values, asked).length)
      return { decided: { outcome: 'unsure', reason: 'malformed', confidence: null }, values, model: result.model ?? null };
    return { decided: decide(profile, values, topic), values, model: result.model ?? null };
  } catch {
    return null;
  }
}
