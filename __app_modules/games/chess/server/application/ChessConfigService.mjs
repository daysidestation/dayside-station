/**
 * Chess configuration: household defaults under a per-user override.
 *
 * The ladder is replaced wholesale rather than merged element-wise — a
 * half-merged ladder (rung 2 from the user, rung 3 from the house) is never
 * what anyone means.
 */

// `addressing` merges per-key so a user's sparse override (typically just
// `addressing.ladder`) cannot erase the household's `vocabulary` and `shuffle`.
// Its `ladder` key still replaces wholesale, because the block merge is one
// level deep — which is the same rule the top-level ladder gets, and for the
// same reason: a half-merged ladder is never what anyone means.
const MERGE_BLOCKS = ['feedback', 'personality', 'addressing'];

export function mergeChessConfig(household, user) {
  const base = household || {};
  if (!user || typeof user !== 'object') return { ...base };
  const merged = { ...base, ...user };
  for (const block of MERGE_BLOCKS) {
    if (base[block] || user[block]) {
      merged[block] = { ...(base[block] || {}), ...(user[block] || {}) };
    }
  }
  return merged;
}

/** Legacy ladder reader: user ladder keys override household ladder keys. */
export function mergeChessLadderConfig(household, user) {
  const base = household || {};
  const override = user || {};
  return {
    ...base,
    ladder: { ...(base.ladder || {}), ...(override.ladder || {}) },
  };
}

export class ChessLadderConfigReader {
  constructor({ readHouseholdConfig, readUserConfig }) {
    this.readHouseholdConfig = readHouseholdConfig;
    this.readUserConfig = readUserConfig;
  }

  async read(userId) {
    const household = await this.readHouseholdConfig() || {};
    const user = userId ? await this.readUserConfig(userId) || {} : {};
    return mergeChessLadderConfig(household, user);
  }
}

/** A typo in YAML must not take the game down, so an unknown rung lands mid-ladder. */
export function resolveRung(config, rungId, logger = null) {
  const rungs = Array.isArray(config?.rungs) ? config.rungs : [];
  if (rungs.length === 0) return null;
  const found = rungs.find((rung) => rung.id === rungId);
  if (found) return found;
  const middle = rungs[Math.floor(rungs.length / 2)];
  logger?.warn?.('chess.config.unknown-rung', { requested: rungId, fallback: middle.id });
  return middle;
}

const isBlock = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isUserLayer = (value) => isBlock(value) && MERGE_BLOCKS.every((key) => value[key] == null || isBlock(value[key]));

/**
 * `readUserConfig` is for showing settings and may answer a file it cannot read
 * with nothing. `readUserConfigForUpdate` feeds a save: it answers
 * `{ found, value }`, where `found: false` means there is no file, and throws
 * when there is one it cannot read. `writeUserConfig(userId, next, previous)` is
 * told the settings the save started from, and answers false when nothing was written.
 */
export function createChessConfigService({
  readHouseholdConfig,
  readUserConfig,
  readUserConfigForUpdate,
  writeUserConfig,
  logger = null,
}) {
  const queues = new Map();
  /** One save at a time for one player: each replaces the whole file. */
  const serial = (userId, work) => {
    const run = (queues.get(userId) || Promise.resolve()).catch(() => {}).then(work);
    queues.set(userId, run);
    return run;
  };
  const userLayerForUpdate = async (userId) => {
    let entry;
    try { entry = await readUserConfigForUpdate(userId); } catch (cause) {
      throw new Error(`chess config: the saved settings cannot be read (${cause.code ?? cause.name}); they were not changed`, { cause });
    }
    if (!entry.found) return {};
    if (!isUserLayer(entry.value)) throw new Error('chess config: the saved settings are damaged; they were not changed');
    return entry.value;
  };
  return {
    async read(userId) {
      const household = await readHouseholdConfig();
      const user = userId ? await readUserConfig(userId) : null;
      return mergeChessConfig(household, user);
    },
    /**
     * Merge a patch into the user's override.
     *
     * The datastore writes whole files, so this must read first: the panel emits
     * one sparse patch per tap, and a straight write would make each setting
     * erase the one before it. Throws when the settings on file cannot be used
     * or the new ones were not written; the file is then as it was.
     */
    async writeUserLayer(userId, patch) {
      if (!userId) throw new Error('chess config: a user is required to write an override');
      return serial(userId, async () => {
        const previous = await userLayerForUpdate(userId);
        const next = mergeChessConfig(previous, patch || {});
        if (await writeUserConfig(userId, next, previous) === false) throw new Error('chess config: the settings were not saved');
        logger?.info?.('chess.config.user-saved', { userId, keys: Object.keys(patch || {}) });
        return next;
      });
    },
    resolveRung: (config, rungId) => resolveRung(config, rungId, logger),
  };
}

export default { createChessConfigService, mergeChessConfig, mergeChessLadderConfig, ChessLadderConfigReader, resolveRung };
