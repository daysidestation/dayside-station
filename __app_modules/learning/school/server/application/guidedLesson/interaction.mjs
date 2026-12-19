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

export async function decide(context, state, questions) {
  try {
    const result = await context.decision?.evaluate(state, questions, { timeout: 3000 });
    if (!result?.answers) return [];
    return Object.keys(questions).map(key => {
      const p = result?.answers?.[key]?.probability;
      return Number.isFinite(p) && p >= 0 && p <= 1 ? p : 0.5;
    });
  } catch {
    return [];
  }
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
    if (/(?:asdf|qwer|zxcv|hjkl){2}|qwerty|asdfgh|([a-z])\1{7,}|(?:ㅁㄴㅇㄹ){2}/u.test(line)
      || /\b(?:fuck|shit|asshole)\b|씨발|개새끼/u.test(line))
      return restrict(context, type, 'misuse');

    let p;
    if (context.decision) {
      const valid = current(context);
      [p] = await decide(context, { type, line }, {
        misuse: { type: 'yesNo', instructions: 'Clearly abusive or intentional nonsense? Exclude typos, ordinary repeated syllables, guesses and learner mistakes.' },
      });
      if (!valid()) return { allowed: false };
      if (p >= 0.98) return restrict(context, type, 'misuse');
      if (p > 0.2) return { allowed: false, structured: true };
    }
    if (p === undefined && /[bcdfghjklmnpqrstvwxyz]{7,}/u.test(line))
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
