import { modules, resolveModule } from './registry.mjs';

export function validateLesson(doc, registry = modules) {
  const errors = [];
  const error = (path, message) => errors.push({ path, message });
  for (const field of ['id', 'objective']) {
    if (typeof doc?.[field] !== 'string' || !doc[field].trim()) error(field, 'Required text');
  }
  if (!Array.isArray(doc?.beats) || !doc.beats.length) {
    error('beats', 'At least one beat is required');
    return errors;
  }
  const ids = new Set();
  doc.beats.forEach((beat, index) => {
    const path = 'beats[' + index + ']';
    if (typeof beat?.id !== 'string' || !beat.id.trim() || ids.has(beat.id)) error(path + '.id', 'Expected a unique beat ID');
    ids.add(beat?.id);
    if (typeof beat?.use !== "string" || !Object.hasOwn(registry, beat.use)) error(path + '.use', 'Unknown module');
    else if (!resolveModule(beat.use, beat.with, registry)) error(path + '.with', 'Invalid module inputs');
    for (const field of ['attributed', 'graded']) {
      if (beat?.[field] !== undefined && typeof beat[field] !== 'boolean') error(path + '.' + field, 'Expected a boolean');
    }
    if (beat?.answerKey !== undefined && (typeof beat.use !== 'string' || !registry[beat.use]?.validKey?.(beat.answerKey, beat.with))) {
      error(path + '.answerKey', 'Invalid answer key for this module');
    }
    if (beat?.response !== undefined && !['none', 'one', 'each'].includes(beat.response)) error(path + '.response', 'Unknown response mode');
  });
  return errors;
}

export function audienceBeat(beat, registry = modules) {
  const fields = registry[beat.use]?.fields ?? [];
  const inputs = Object.fromEntries(fields.filter(key => Object.hasOwn(beat.with ?? {}, key))
    .map(key => [key, beat.with[key]]));
  return { id: beat.id, use: beat.use, with: inputs };
}

// Re-resolve each source on restoration. A published snapshot is not an
// approval for the current edition or its storage permissions.
export function publicationDraft(publication, revision) {
  const { publisher, beats, ...draft } = publication;
  return { ...draft, revision, beats: beats.map(beat => !beat.references ? beat : {
    ...beat, references: beat.references.map(({id, code, query, optional}) => ({id, code, query, optional})),
  }) };
}
