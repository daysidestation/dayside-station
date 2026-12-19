import { authorizeAction, current } from './interaction.mjs';
import { askProfile } from './profileQuestions.mjs';

const compact = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function safeText(text, forbidden) {
  if (typeof text !== 'string' || !text.trim() || !Array.isArray(forbidden)) return false;
  const normalized = compact(text);
  return !forbidden.some(word => {
    const answer = typeof word === 'string' && compact(word);
    return answer && normalized.includes(answer);
  });
}

/**
 * An item's rubric (`criteria`): asks the course's rubric judge profile only
 * the criteria the item sets. 'pass', 'fail', or 'uncertain' when the model
 * is unsure, absent or late.
 */
export async function judge(context, { value, criteria, situation }) {
  const asked = ['meaning', 'form', 'spacing'].filter((key) => {
    const rule = criteria?.[key];
    return rule === true || (typeof rule === 'string' && rule.trim());
  });
  const profile = context.judges?.rubric;
  if (!asked.length || !profile) return 'uncertain';
  const valid = current(context);
  const facts = { response: value, situation, criteria: Object.fromEntries(asked.map((key) => [key, criteria[key]])) };
  const asking = profile.questions.filter((q) => asked.includes(q.id)).map((q) => q.id);
  const answer = await askProfile(context.decision, profile, facts, { asked: asking });
  if (!valid() || !answer) return 'uncertain';
  const { outcome } = answer.decided;
  return outcome === 'right' ? 'pass' : outcome === 'miss' ? 'fail' : 'uncertain';
}

const fallback = { allowed: false, structured: true };

export async function askTutor(context, { value, audio }, { situation, facts, forbidden }, about = {}) {
  const valid = current(context);
  if (audio) {
    const grant = await authorizeAction(context, { type: 'talk' });
    if (!grant.allowed || !valid()) return { allowed: false };
    try {
      value = await context.ai.transcribe(audio);
    } catch {
      return valid() ? fallback : { allowed: false };
    }
    if (!valid()) return { allowed: false };
  }
  const grant = await authorizeAction(context, { type: 'ask', value, about });
  if (!valid()) return { allowed: false };
  if (!grant.allowed) return grant;

  // The model may select a reviewed explanation but never writes learner-visible text.
  const safe = text => safeText(text, forbidden);
  const choices = facts.filter(safe).slice(0, 8);
  if (!choices.length) return fallback;
  let text = choices[0];
  // With one reviewed line there is nothing to pick.
  // An unsure question (the misuse model could not tell) gets the reviewed default.
  if (!grant.reviewedOnly && choices.length > 1 && context.decision && safe(value) && safe(situation)) {
    // The course's explain profile picks one; it never writes the text.
    const options = Object.fromEntries(choices.map((choice, i) => ['c' + (i + 1), choice]));
    const answer = await askProfile(context.decision, context.judges?.explain, { situation, question: value }, {
      supplied: { pick: options },
    });
    const picked = answer?.values?.pick;
    if (answer?.decided.outcome === 'right' && Object.hasOwn(options, picked ?? '')) text = options[picked];
  }
  return valid() ? { allowed: true, text } : { allowed: false };
}

// Reject affix notation and alternatives, allowing hyphenated words,
// parenthetical asides and trailing pauses in reviewed sentences. A topic adds
// its own script's notation (`topic.notation`, for Korean: (으)세요).
const NOTATION = /[~\/_]|(?:^|\s)(?:-|…|\.\.\.)\S|\S-(?:\s|$)/u;
const notation = (text, topic) => NOTATION.test(text) || Boolean(topic?.notation?.test(text));
export const speakable = (text, topic) =>
  typeof text === 'string' && !!text.trim() && !notation(text.trim(), topic);

// Rebuild segments from the currently disclosed view. Never accept client text.
export async function playSegment(context, segments, index) {
  const valid = current(context);
  if (!(await authorizeAction(context, { type: 'play' })).allowed || !valid()) return null;
  if (!Number.isInteger(index) || index < 0 || index >= segments.length) return null;
  const { lang, text } = segments[index] ?? {};
  // English, or the topic's own voice.
  const voices = ['en', context.topic?.lang].filter(Boolean);
  if (!voices.includes(lang) || typeof text !== 'string' || notation(text.trim(), context.topic)) return null;
  try {
    const clip = await context.getSpokenClip.execute({ lang, text });
    return valid() ? clip : null;
  } catch {
    return null;
  }
}
