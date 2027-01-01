import { loadYamlForUpdate } from '#system/utils/FileIO.mjs';

const mapping = value => Object.prototype.toString.call(value) === '[object Object]';

function supported(game, value) {
  if (!mapping(value)) return false;
  const { schema, completed, unlocked, unlocked_by: attribution, controls } = value;
  if (schema !== undefined && schema !== `skyline-${game}-progress/v1`) return false;
  // Older files need no schema label, but an arbitrary mapping is not a save.
  if (completed === undefined && unlocked === undefined) return false;
  if (completed !== undefined && (!mapping(completed) || !Object.values(completed).every(mapping))) return false;
  if (unlocked !== undefined && (!Array.isArray(unlocked) || !unlocked.every(id => typeof id === 'string'))) return false;
  if (attribution !== undefined && (!mapping(attribution) || !Object.values(attribution).every(mapping))) return false;
  // Keep unfamiliar gesture names. The game ignores them until the rider chooses again.
  return game !== 'invaders' || controls === undefined || (mapping(controls) && typeof controls.gesture === 'string');
}

export function readProgress(base, game) {
  try {
    return loadYamlForUpdate(base, value => supported(game, value));
  } catch (error) {
    throw Object.assign(new Error('Restore access or repair this rider’s Skyline progress file before saving changes.'), {
      code: error.code ?? 'SKYLINE_PROGRESS_UNAVAILABLE',
    });
  }
}

// This projection is for the map alone. An unsupported document cannot supply
// completion scores or authorize a rewrite, even when its controls are legible.
export function readProgressForMap(base, game) {
  let value;
  try {
    const stored = loadYamlForUpdate(base, mapping);
    if (!stored.found) return { progress: null };
    value = stored.value;
    if (supported(game, value)) return { progress: value };
  } catch { /* No readable mapping. The map can still use the run log. */ }
  const progress = {};
  if (Array.isArray(value?.unlocked)) progress.unlocked = value.unlocked.filter(id => typeof id === 'string');
  if (game === 'invaders' && typeof value?.controls?.gesture === 'string') {
    progress.controls = { gesture: value.controls.gesture };
  }
  return { progress, unavailable: true };
}

// Runs can finish while an unlock or control choice is being saved. Preserve
// the durable fields even if the run was calculated from an older document.
export function updatedProgress(game, stored, progress) {
  if (!supported(game, progress)) throw new Error(`Invalid Skyline ${game} progress`);
  if (!stored) return progress;
  const completed = { ...stored.completed };
  for (const [id, best] of Object.entries(progress.completed ?? {})) {
    completed[id] = { ...stored.completed?.[id], ...best };
  }
  const result = { ...stored, ...progress, completed,
    unlocked: [...new Set([...(stored.unlocked ?? []), ...(progress.unlocked ?? [])])] };
  if (stored.unlocked_by || progress.unlocked_by) {
    result.unlocked_by = { ...progress.unlocked_by, ...stored.unlocked_by };
  }
  if (game === 'invaders' && stored.controls && progress.controls) {
    const savedAt = Date.parse(stored.controls.at);
    const incomingAt = Date.parse(progress.controls.at);
    result.controls = Number.isFinite(savedAt) && (!Number.isFinite(incomingAt) || savedAt > incomingAt)
      ? stored.controls : { ...stored.controls, ...progress.controls };
  }
  return result;
}
