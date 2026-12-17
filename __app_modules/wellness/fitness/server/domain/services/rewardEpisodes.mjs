/**
 * Reward-episode set config: validation and episode selection. Pure domain —
 * no adapter imports. Ids are opaque `<source>:<id>` strings.
 */

const ID_RE = /^[a-z][a-z0-9_-]*:\S.*$/i;
const PICKS = ['free_pick', 'in_order'];
const ROOT = 'reward_episodes';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkId(value, path) {
  if (typeof value !== 'string' || !ID_RE.test(value)) {
    throw new TypeError(`${path} must be a non-empty "<source>:<id>" string`);
  }
  return value;
}

function normalizeSource(raw, path) {
  if (!isPlainObject(raw)) throw new TypeError(`${path} must be an object`);
  const hasShow = raw.show !== undefined && raw.show !== null;
  const hasEpisodes = raw.episodes !== undefined && raw.episodes !== null;
  if (hasShow === hasEpisodes) {
    throw new TypeError(`${path} must have exactly one of "show" or "episodes"`);
  }
  if (hasShow) {
    checkId(raw.show, `${path}.show`);
    const exclude = raw.exclude ?? [];
    if (!Array.isArray(exclude)) throw new TypeError(`${path}.exclude must be a list`);
    exclude.forEach((id, i) => checkId(id, `${path}.exclude[${i}]`));
    return { kind: 'show', show: raw.show, exclude: [...exclude] };
  }
  if (!Array.isArray(raw.episodes) || raw.episodes.length === 0) {
    throw new TypeError(`${path}.episodes must be a non-empty list`);
  }
  raw.episodes.forEach((id, i) => checkId(id, `${path}.episodes[${i}]`));
  return { kind: 'episodes', episodes: [...raw.episodes] };
}

export function normalizeRewardEpisodes(raw) {
  if (raw === null || raw === undefined) return { enabled: true, earnOnNoWorkDay: false, sets: [], overrides: {} };
  if (!isPlainObject(raw)) throw new TypeError(`${ROOT} must be an object`);

  const rawSets = raw.sets ?? [];
  if (!Array.isArray(rawSets)) throw new TypeError(`${ROOT}.sets must be a list`);

  const seen = new Set();
  const sets = rawSets.map((s, i) => {
    const path = `${ROOT}.sets[${i}]`;
    if (!isPlainObject(s)) throw new TypeError(`${path} must be an object`);
    if (typeof s.id !== 'string' || !s.id.trim()) throw new TypeError(`${path}.id must be a non-empty string`);
    if (seen.has(s.id)) throw new TypeError(`${path}.id "${s.id}" is a duplicate`);
    seen.add(s.id);
    if (!PICKS.includes(s.pick)) throw new TypeError(`${path}.pick must be one of ${PICKS.join(', ')}`);
    if (!Array.isArray(s.sources) || s.sources.length === 0) {
      throw new TypeError(`${path}.sources must be a non-empty list`);
    }
    return {
      id: s.id,
      label: typeof s.label === 'string' && s.label.trim() ? s.label : s.id,
      pick: s.pick,
      sources: s.sources.map((src, j) => normalizeSource(src, `${path}.sources[${j}]`)),
    };
  });

  const rawOverrides = raw.overrides ?? {};
  if (!isPlainObject(rawOverrides)) throw new TypeError(`${ROOT}.overrides must be an object`);
  const overrides = {};
  for (const [childId, ids] of Object.entries(rawOverrides)) {
    const path = `${ROOT}.overrides.${childId}`;
    if (!Array.isArray(ids)) throw new TypeError(`${path} must be a list of set ids`);
    if (new Set(ids).size !== ids.length) throw new TypeError(`${path} lists a set more than once`);
    ids.forEach((id, i) => {
      if (!seen.has(id)) throw new TypeError(`${path}[${i}] names unknown set "${id}"`);
    });
    overrides[childId] = [...ids];
  }

  if (raw.earn_on_no_work_day !== undefined && typeof raw.earn_on_no_work_day !== 'boolean') {
    throw new TypeError(`${ROOT}.earn_on_no_work_day must be a boolean`);
  }
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
    throw new TypeError(`${ROOT}.enabled must be a boolean`);
  }
  // Dormant switch: false turns the feature off without touching sets, overrides or the ledger.
  return { enabled: raw.enabled !== false, earnOnNoWorkDay: raw.earn_on_no_work_day === true, sets, overrides };
}

export function setsForChild(config, childId) {
  const ids = config.overrides?.[childId];
  if (!ids) return [...config.sets];
  return ids.map((id) => config.sets.find((s) => s.id === id)).filter(Boolean);
}

const rank = (n) => (Number.isFinite(n) ? n : Infinity);

function compareEpisodes(a, b) {
  const s = rank(a.seasonIndex) - rank(b.seasonIndex);
  if (s !== 0 && !Number.isNaN(s)) return s;
  const e = rank(a.episodeIndex) - rank(b.episodeIndex);
  return Number.isNaN(e) ? 0 : e;
}

export function orderSetEpisodes(set, resolved = {}) {
  const out = [];
  const seen = new Set();
  const push = (ep) => {
    if (!ep || seen.has(ep.id)) return;
    seen.add(ep.id);
    out.push(ep);
  };
  set.sources.forEach((source, i) => {
    const eps = resolved?.[i] ?? [];
    if (source.kind === 'show') {
      const excluded = new Set(source.exclude);
      [...eps].sort(compareEpisodes).filter((e) => !excluded.has(e.id)).forEach(push);
    } else {
      const byId = new Map(eps.map((e) => [e.id, e]));
      source.episodes.forEach((id) => push(byId.get(id)));
    }
  });
  return out;
}

export function eligibleEpisodes(set, ordered, claimedIds = []) {
  if (!ordered || ordered.length === 0) return [];
  if (set.pick === 'in_order') {
    const claimed = new Set(claimedIds);
    return [ordered.find((e) => !claimed.has(e.id)) ?? ordered[0]];
  }
  return [...ordered];
}

export function rewardCapability(config) {
  return config.earnOnNoWorkDay ? 'fitness.reward-episode.any-day' : 'fitness.reward-episode';
}
