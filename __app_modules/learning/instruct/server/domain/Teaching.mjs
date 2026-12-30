// Only the direction lease owns the overlay. Taking over, losing direction or
// leaving the activity discards it. A preview can never be a native command.
const moves = new Set(['demonstrate', 'your-turn', 'watch', 'clear']);

export function availableMoves(provider, activity) {
  return (provider?.teaching?.(activity.config) ?? []).filter(move => moves.has(move));
}

export function teachingView(provider, activity, owner, participant) {
  const supported = availableMoves(provider, activity);
  if (!supported.length) return {};
  const overlay = owner?.teaching;
  return { teaching: { moves: supported, participant, turn: overlay?.turn ?? 'learner',
    ...(overlay?.preview && { preview: overlay.preview }) } };
}

// Watch is a local view of an already authorised stream. It never changes direction.
export function teachingChange(provider, activity, prior, input) {
  const supported = availableMoves(provider, activity);
  if (input?.type === 'teaching') {
    if (!supported.includes(input.move) || input.move === 'watch' || Object.keys(input).length !== 2) return null;
    return { turn: input.move === 'demonstrate' ? 'demonstrator' : 'learner' };
  }
  const turn = prior?.turn ?? 'learner';
  if (!supported.includes(turn === 'demonstrator' ? 'demonstrate' : 'watch')) return null;
  const preview = provider.preview?.(input, activity.config, turn);
  return preview ? { turn, preview } : null;
}
