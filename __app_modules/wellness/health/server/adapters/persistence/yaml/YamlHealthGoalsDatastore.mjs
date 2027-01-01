// Storage: data/users/{username}/apps/health/goals.yml
import { IHealthGoalsDatastore } from "../../../application/health/ports/IHealthGoalsDatastore.mjs";

import { isRecord } from '#system/utils/canonicalJson.mjs';
import { getLinkStatsIfPresent } from '#system/utils/FileIO.mjs';

// A client replaces the optional targets it owns. Preserve annotations
// outside that vocabulary without restoring a target it deliberately removed.
const owned = new Set(['sex', 'heightIn', 'birthYear', 'targetWeightLbs', 'targetDate', 'targetBodyFatPct',
  'activityBaseline', 'maintenanceKcal', 'budgetFloor', 'weeklyRateLbs', 'maxWeeklyRateLbs', 'macroGoals', 'watchMicros']);
const watchOwned = new Set(['key', 'limit', 'direction']);

// The editor echoes the full GET response. Stored annotations may have
// changed since it opened, including those on an individual watched item.
function withStoredAnnotations(submitted, stored, editable) {
  const annotations = Object.entries(stored ?? {}).filter(([key]) => !editable.has(key));
  return { ...submitted, ...Object.fromEntries(annotations) };
}

function updatedGoals(previous, goals) {
  if (!isRecord(previous) || !isRecord(goals)) throw new Error('Invalid goals document');
  const next = withStoredAnnotations(goals, previous, owned);
  if (Array.isArray(goals.watchMicros) && Array.isArray(previous.watchMicros)) {
    const old = new Map(previous.watchMicros.map(item => [item?.key, item]));
    if (old.size !== previous.watchMicros.length) throw new Error('Ambiguous watch targets');
    next.watchMicros = goals.watchMicros.map(item => withStoredAnnotations(item, old.get(item.key), watchOwned));
  }
  return next;
}

export class YamlHealthGoalsDatastore extends IHealthGoalsDatastore {
  #dataService;
  static GOALS_PATH = 'apps/health/goals';

  constructor(config) {
    super();
    if (!config.dataService) throw new Error('YamlHealthGoalsDatastore requires dataService');
    this.#dataService = config.dataService;
  }

  async load(userId) {
    const raw = this.#dataService.user.read?.(YamlHealthGoalsDatastore.GOALS_PATH, userId);
    return raw && typeof raw === 'object' ? raw : null;
  }

  async save(goals, userId) {
    const user = this.#dataService.user;
    const path = YamlHealthGoalsDatastore.GOALS_PATH;
    try {
      // DataService writes this exact .yml name. An existing .yaml or a
      // link at the destination would leave two independent histories.
      if (user.resolvePath) {
        const file = user.resolvePath(path, userId);
        const entry = getLinkStatsIfPresent(file);
        if ((entry && !entry.isFile()) || getLinkStatsIfPresent(file.replace(/\.yml$/, '.yaml'))) {
          throw new Error('Reconcile the goals files before updating them');
        }
      }
      let previous;
      if (user.readStrictEntry) {
        const entry = user.readStrictEntry(path, userId);
        previous = entry.found === false ? {} : entry.value;
      } else {
        previous = user.read?.(path, userId) ?? {};
      }
      const next = updatedGoals(previous, goals);
      const result = await (user.writeAtomic ?? user.write).call(user, path, next, userId);
      if (result === false) throw new Error('Write refused');
    } catch {
      const err = new Error(`GOALS_WRITE_FAILED: could not write goals to ${YamlHealthGoalsDatastore.GOALS_PATH} for user ${userId}`);
      err.code = 'GOALS_WRITE_FAILED';
      throw err;
    }
  }
}
export default YamlHealthGoalsDatastore;
