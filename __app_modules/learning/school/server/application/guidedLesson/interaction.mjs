import { askProfile } from './profileQuestions.mjs';

const clock = context => (context.now ?? Date.now)();

export function restrictions(context) {
  const now = clock(context);
  return {
    free: context.safety.freeUntil > now,
    progression: context.safety.progressionUntil > now,
  };
}

// Check both the sitting revision and learner-wide revocation after every provider call.
export function current(context) {
  const generation = context.safety?.generation;
  return () => generation === context.safety?.generation && (context.isCurrent?.() ?? true);
}

function restrict(context, type, reason) {
  const { safety, freeMs = 60000, progressionMs = 30000 } = context;
  const time = clock(context);
  const free = reason !== 'rapid';
  const expiry = time + (free ? freeMs : progressionMs);
  safety[free ? 'freeUntil' : 'progressionUntil'] = expiry;
  safety.generation = (safety.generation ?? 0) + 1;
  (safety.flags ??= []).push({ reason, action: type, time, expiry });
  return { allowed: false };
}

/** A burst of junk that reads as a rage quit (owner ruling 2026-12-18). */
export const DEFAULT_BURST = Object.freeze({ count: 4, withinSeconds: 60 });

/**
 * Junk (a mash, a taunt, a swear word) is not dignified: no pause, no credit,
 * no counted try, no climb up the help ladder. He stays on the same blank
 * with a plain "Try again." Only a burst (the misuse profile's `burst`,
 * default 4 within 60 s) reads as a rage quit and pauses free input, through
 * the same restriction as before. The times (never the text) are kept in the
 * learner's safety record.
 */
function junk(context, type) {
  const { safety } = context;
  const time = clock(context);
  const burst = { ...DEFAULT_BURST, ...context.judges?.misuse?.burst };
  const recent = (safety.junk ?? []).filter((at) => time - at < burst.withinSeconds * 1000);
  const times = [...recent, time];
  if (times.length >= burst.count) {
    safety.junk = [];
    restrict(context, type, 'misuse');
    return { allowed: false, junk: true, burst: true };
  }
  safety.junk = times;
  return { allowed: false, junk: true, at: time };
}

// The caller validates action names, deduplicates revisions and owns one durable
// safety record per learner. structured means a server-validated option.
export async function authorizeAction(context, { type, value }) {
  const blocked = restrictions(context);
  const free = ['talk', 'ask'].includes(type) || (type === 'answer' && !context.structured);
  if (blocked.progression || (free && blocked.free)) return { allowed: false };
  if (free && type !== 'talk') {
    if (typeof value !== 'string' || !value.trim() || value.length > 500)
      return { allowed: false, structured: true };
    const line = value.normalize('NFC').toLowerCase().trim();
    // English keyboard mashes and swearing, plus the topic's own lists
    // (guided-topics/<name>.yml `misuse`: its keyboard's mashes, its words).
    const own = context.topic?.misuse ?? {};
    if (/(?:asdf|qwer|zxcv|hjkl){2}|qwerty|asdfgh|([a-z])\1{7,}/u.test(line)
      || /\b(?:fuck|shit|asshole)\b/u.test(line)
      || (own.mashes ?? []).some((mash) => line.includes((mash + mash).normalize('NFC').toLowerCase()))
      || (own.words ?? []).some((word) => line.includes(word.normalize('NFC').toLowerCase())))
      return junk(context, type);

    // The course's misuse profile: `junk` is a mash, taunt or swear word,
    // `unsure` sends the learner to structured help, `right` lets it through.
    let outcome;
    if (context.decision && context.judges?.misuse) {
      const valid = current(context);
      outcome = (await askProfile(context.decision, context.judges.misuse, { action: type, line }))?.decided.outcome;
      if (!valid()) return { allowed: false };
      if (outcome === 'junk') return junk(context, type);
      if (outcome && outcome !== 'right') return { allowed: false, structured: true };
    }
    if (outcome === undefined && /[bcdfghjklmnpqrstvwxyz]{7,}/u.test(line))
      return { allowed: false, structured: true };
  }
  return { allowed: true };
}

// Leaving a teaching card or moving between pages is navigation, not an answer.
const countsForTiming = type => !['talk', 'play', 'open', 'close', 'resume', 'tick', 'continue', 'goto'].includes(type);
const recent = (safety, now) => (safety.recent ?? []).filter(at => now - at < 600);

// Final commit gate. On denial persist only safety and discard the proposed result.
export function recordCommitted(context, { type }) {
  if (!countsForTiming(type)) return { allowed: true };
  const now = clock(context);
  const prior = recent(context.safety, now);
  if (prior.length >= 3) return restrict(context, type, 'rapid');
  context.safety.recent = [...prior, now];
  return { allowed: true };
}
