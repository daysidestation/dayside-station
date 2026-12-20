import { modules } from '../../portable/registry.mjs';

export function preparationStatus(draft, publications) {
  if (publications.some((item) => item.revision === draft.revision)) return 'approved';
  if (draft.submission) return 'waiting';
  return draft.feedback ? 'changes requested' : 'preparing';
}

// Project only editable fields, preserving the adult's original source approvals
// by identity. A learner cannot submit another provider, path or approval token.
export function preparedBeats(current, incoming, assets, allowedSources) {
  if (!Array.isArray(incoming) || incoming.length > 200) return null;
  const seen = new Set();
  const output = [];
  for (const beat of incoming) {
    if (
      !beat ||
      typeof beat.id !== 'string' ||
      !beat.id ||
      seen.has(beat.id) ||
      !Object.hasOwn(modules, beat.use) ||
      !Array.isArray(beat.references ?? [])
    )
      return null;
    seen.add(beat.id);
    const inputs = {};
    for (const key of modules[beat.use].fields) {
      const value = beat.with?.[key];
      if (value === undefined) continue;
      if (
        key === 'options'
          ? !Array.isArray(value) || value.some((v) => typeof v !== 'string')
          : typeof value !== 'string'
      )
        return null;
      if (key === 'src' && !assets.some((a) => a.use === beat.use && a.src === value)) return null;
      inputs[key] = value;
    }
    if (beat.narration !== undefined && !assets.some((a) => a.use === 'voice' && a.src === beat.narration))
      return null;
    const old = current.find((b) => b.id === beat.id);
    const references = [];
    for (const ref of beat.references ?? []) {
      if (!ref || typeof ref.id !== 'string') return null;
      const matches = (r) => r.code === ref.code && r.query === ref.query;
      const original = old?.references?.find((r) => r.id === ref.id && matches(r));
      if (!original && !allowedSources.some(matches)) return null;
      if (!original && (typeof ref.requestedSource !== 'string' || !ref.requestedSource)) return null;
      references.push(
        original ?? { id: ref.id, code: ref.code, query: ref.query, requestedSource: ref.requestedSource },
      );
    }
    output.push({
      id: beat.id,
      use: beat.use,
      with: inputs,
      references,
      narration: beat.narration,
      answerKey: beat.answerKey,
      response: beat.response,
      graded: old?.graded,
      attributed: old?.attributed,
    });
  }
  return output;
}
