// A revision pins the native source plus a prescription for this lesson.
// A multi-movement workout keeps its original full sequence.
export const providerId = 'fitness.workout';
export function prescription({ source, sets, reps, restSeconds, playlist = '' }) {
  return [source, sets ?? '', reps ?? '', restSeconds ?? '', playlist].join(':');
}

export function readWorkout(material) {
  if (material?.owner !== 'fitness' || typeof material.id !== 'string'
      || !/^(?:[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}|exercise\/[a-zA-Z0-9_-]{1,120}|@video)$/.test(material.id)
      || typeof material.revision !== 'string') return null;
  const parts = material.revision.split(':');
  const [source, sets, reps, rest, playlist] = parts;
  if (parts.length !== 5 || !/^[a-f0-9]{64}$/.test(source) || !/^[a-zA-Z0-9_-]{0,64}$/.test(playlist)) return null;
  const result = { id: material.id, source, playlist };
  if (!sets && !reps && !rest) return result;
  const valid = (s, min, max) => /^\d+$/.test(s) && Number(s) >= min && Number(s) <= max;
  if (!valid(sets, 1, 50) || !valid(reps, 1, 500) || !valid(rest, 0, 3600)) return null;
  return { ...result, sets: Number(sets), reps: Number(reps), restSeconds: Number(rest) };
}

export function suggestion({ study, duration }) {
  if (study) return 'Demonstration suggested by the library label';
  if (!(duration > 0)) return '';
  return (duration < 300 ? 'Demonstration' : 'Complete video') + ' suggested by length';
}
