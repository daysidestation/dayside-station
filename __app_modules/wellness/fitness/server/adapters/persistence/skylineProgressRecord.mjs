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
  return loadYamlForUpdate(base, value => supported(game, value));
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
    result.controls = Date.parse(stored.controls.at) > Date.parse(progress.controls.at)
      ? stored.controls : { ...stored.controls, ...progress.controls };
  }
  return result;
}
