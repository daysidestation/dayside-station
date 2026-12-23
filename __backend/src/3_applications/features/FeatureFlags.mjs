import { SetupProblem } from '#shared-contracts/setupProblems.mjs';

const under = (path, prefix) => path === prefix || path.startsWith(prefix + '/');

/** The longest API prefix wins, so `economy/awards` can be its own switch inside `economy`. */
function apiIndex(features) {
  return features.flatMap(feature => feature.api.map(prefix => ({ prefix, feature })))
    .sort((a, b) => b.prefix.length - a.prefix.length);
}

/**
 * Which apps are switched off in this household.
 *
 * A feature answers "is this on here?"; a permission answers "may this person
 * use it?". Both must say yes. Switching a feature on never grants anything.
 */
export class FeatureFlags {
  #features; #store; #clock; #logger; #api; #off = new Map(); #readable = true;

  /**
   * @param {object} deps
   * @param {ReadonlyArray<object>} deps.features the catalogue
   * @param {{ read(): Record<string, {since: string, by: string|null}>, write(off: object): void }} deps.store
   */
  constructor({ features, store, clock = Date.now, logger = console }) {
    this.#features = features;
    this.#store = store;
    this.#clock = clock;
    this.#logger = logger;
    this.#api = apiIndex(features);
    this.reload();
  }

  /** Reread the file. An unreadable file keeps the last known switches. */
  reload() {
    try {
      const known = new Set(this.#features.map(({ id }) => id));
      this.#off = new Map(Object.entries(this.#store.read()).filter(([id]) => known.has(id)));
      this.#readable = true;
    } catch (error) {
      this.#readable = false;
      this.#logger.error?.('features.unreadable', { error: error.message });
    }
  }

  isOn(id) { return !this.#off.has(id); }

  /** The switched-off feature behind a path under /api/v1, or null. */
  blockedApi(path) {
    if (!this.#off.size) return null;
    const clean = path.replace(/^\/+/, '').toLowerCase();
    // A part can be off alone, and is off whenever the whole app is.
    return this.#api.find(({ prefix, feature }) => this.#off.has(feature.id) && under(clean, prefix))?.feature ?? null;
  }

  /** `triage:pass` also covers its numbered runs, such as `triage:pass:2`. */
  allowsJob(jobId) {
    return !this.#features.some(({ id, jobs }) => this.#off.has(id) && jobs.some(job => jobId === job || jobId.startsWith(job + ':')));
  }

  /** What a browser needs to hide what is off. */
  offForBrowser() {
    return this.#features.filter(({ id }) => this.#off.has(id))
      .map(({ id, title, pages, screenApps, admin }) => ({ id, title, pages, screenApps, admin }));
  }

  list() {
    this.reload();
    if (!this.#readable) throw new SetupProblem(503, 'features_unreadable', 'The saved switches could not be read. Check household/features.yml.');
    return this.#features.map(feature => ({ ...feature, on: this.isOn(feature.id), ...this.#off.get(feature.id) }));
  }

  set(id, on, by = null) {
    const feature = this.#features.find(candidate => candidate.id === id);
    if (!feature) throw new SetupProblem(404, 'unknown_feature', 'There is no feature with this name.');
    if (typeof on !== 'boolean') throw new SetupProblem(400, 'invalid_state', 'Say whether the feature is on or off.', 'on');
    this.reload();
    if (!this.#readable) throw new SetupProblem(503, 'features_unreadable', 'The saved switches could not be read, so nothing was changed.');
    if (this.isOn(id) !== on) {
      const next = new Map(this.#off);
      if (on) next.delete(id);
      else next.set(id, { since: new Date(this.#clock()).toISOString(), by });
      this.#store.write(Object.fromEntries(next));
      this.#off = next;
      this.#logger.info?.('features.changed', { feature: id, on, by });
    }
    return { id, on, ...this.#off.get(id) };
  }
}
