export const STARTER_BIKE_RIDE_ID = 'starter-bike-easy-ride';
export const STARTER_BIKE_PACK_ID = 'fitness-foundations';

const pianoRoles = {
  lesson: 'piano-intro-adapted-lesson-v1',
  source: 'piano-intro-lesson-v1',
  exercises: 'piano-intro-exercises-v1',
  score: 'piano-intro-score-v1',
  illustration: 'piano-intro-illustrations-v1',
  audio: 'piano-intro-synthesized-audio-v1',
};

function guidedAssets(assets, parentRole, roleIds) {
  const roles = Object.entries(roleIds);
  if (!Array.isArray(assets) || assets.length !== roles.length) return null;
  const matched = Object.create(null);
  for (const [role, id] of roles) {
    const asset = assets.find(asset => asset?.role === role && asset.id === id);
    if (!asset || asset.mime !== 'application/json' || !Array.isArray(asset.children)) return null;
    matched[role] = asset;
  }
  const children = roles.filter(([role]) => role !== parentRole);
  const linked = new Set(matched[parentRole].children);
  if (linked.size !== children.length || linked.size !== matched[parentRole].children.length
    || !children.every(([role, id]) => linked.has(id) && matched[role].children.length === 0)) return null;
  return matched;
}

export function starterBikeRideAssets(assets) {
  return guidedAssets(assets, 'workout', {
    workout: 'fitness-easy-ride-plan-v1',
    cues: 'fitness-easy-ride-cues-v1',
  });
}

export function starterPianoIntroAssets(assets) {
  const matched = guidedAssets(assets, 'lesson', pianoRoles);
  return matched?.source.editionId === 'oercommons-lesson-120741' ? matched : null;
}
