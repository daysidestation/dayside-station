/**
 * YamlStateDatastore - Persists job runtime state to YAML files
 *
 * Stores state in: {dataDir}/system/scheduling/cron-runtime.yml
 * Backup in: {dataDir}/system/scheduling/cron-runtime_bak.yml
 *
 * DataService resolves the runtime paths. FileIO keeps new copies private.
 */

import { JobState } from '#domains/scheduling/entities/JobState.mjs';
import { IStateDatastore } from '#apps/scheduling/ports/IStateDatastore.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { AtomicWriteSyncError, getLinkStatsIfPresent, loadYamlForUpdate, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

const STATE_PATH = 'scheduling/cron-runtime';
const BACKUP_PATH = 'scheduling/cron-runtime_bak';
const stateFields = ['last_run', 'nextRun', 'status', 'duration_ms', 'error'];
const isTimestamp = value => value == null || typeof value === 'string' || value instanceof Date;

// Older rows can be partial. JobState also handles an unparseable timestamp
// string, but a nested registry is not a map of jobs and cannot be restored.
function isJobMap(value) {
  return isRecord(value) && Object.values(value).every(row => isRecord(row)
    && (!Object.keys(row).length || stateFields.some(key => Object.hasOwn(row, key)))
    && isTimestamp(row.last_run) && isTimestamp(row.nextRun)
    && (row.status == null || typeof row.status === 'string'));
}

function dehydrateState(state) {
  return {
    last_run: state.lastRun,
    nextRun: state.nextRun,
    status: state.status,
    duration_ms: state.durationMs,
    error: state.error
  };
}

export class YamlStateDatastore extends IStateDatastore {
  #dataService;
  #logger;

  constructor({ dataService, logger = console }) {
    super();
    if (!dataService) {
      throw new InfrastructureError('YamlStateDatastore requires dataService', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'dataService'
      });
    }
    this.#dataService = dataService;
    this.#logger = logger;
  }

  #read(path) {
    try {
      // The scheduler and its admin reader share the exact .yml path.
      const system = this.#dataService.system;
      const file = system.resolvePath(path);
      if (getLinkStatsIfPresent(file)?.isSymbolicLink() || getLinkStatsIfPresent(system.resolvePath(path + '.yaml'))) {
        throw new Error('Ambiguous scheduler path');
      }
      // A cached parse cannot prove the source is still readable before a save.
      return loadYamlForUpdate(file, isJobMap).value ?? null;
    } catch {
      // A parser error can contain a job's private data. Keep it out of logs.
      this.#logger.error?.('scheduler.stateStore.load_error', { path });
      throw new InfrastructureError(`Cannot read scheduler ${path}.yml. Check access and restore one verified .yml copy.`, {
        code: 'SCHEDULER_STATE_UNREADABLE',
      });
    }
  }

  #write(path, value) {
    try {
      if (!isJobMap(value)) throw new Error('Invalid job state');
      saveYamlToPathAtomic(this.#dataService.system.resolvePath(path), value, {
        durable: true, preserveMode: true, newFileMode: 0o600, lineWidth: -1, quotingType: '"',
      });
    } catch (error) {
      // As with DataService.writeAtomic, a failed directory flush after
      // rename does not mean the completed job needs to run again.
      if (error instanceof AtomicWriteSyncError) {
        this.#logger.warn?.('scheduler.stateStore.saved_unflushed', { path });
        return;
      }
      this.#logger.error?.(path === BACKUP_PATH ? 'scheduler.stateStore.backup_error' : 'scheduler.stateStore.save_error');
      throw new InfrastructureError(`Cannot save scheduler ${path}.yml. Check access and retry.`, {
        code: 'SCHEDULER_STATE_WRITE_FAILED',
      });
    }
  }

  loadRawState() {
    const state = this.#read(STATE_PATH);
    if (state) return state;
    // A stale backup can replay jobs. Restore it only on verified absence,
    // and do not run any job until the restore is actually visible.
    const backup = this.#read(BACKUP_PATH);
    if (!backup) return {};
    this.#write(STATE_PATH, backup);
    this.#logger.info?.('scheduler.stateStore.restored_from_backup');
    return backup;
  }

  /**
   * Load all job states
   * @returns {Promise<Map<string, JobState>>}
   */
  async loadStates() {
    const rawState = this.loadRawState();
    const states = new Map();

    for (const [jobId, stateData] of Object.entries(rawState)) {
      states.set(jobId, JobState.fromObject(jobId, stateData));
    }

    return states;
  }

  /**
   * Get state for a specific job
   * @param {string} jobId
   * @returns {Promise<JobState|null>}
   */
  async getState(jobId) {
    const states = await this.loadStates();
    return states.get(jobId) || null;
  }

  /**
   * Save state for a specific job
   * @param {string} jobId
   * @param {JobState} state
   * @returns {Promise<void>}
   */
  async saveState(jobId, state) {
    return this.saveAllStates(new Map([[jobId, state]]));
  }

  /**
   * Save all job states
   * @param {Map<string, JobState>} states
   * @returns {Promise<void>}
   */
  async saveAllStates(states) {
    const raw = this.loadRawState();
    const updates = Object.fromEntries(Array.from(states, ([id, state]) => [id, { ...raw[id], ...dehydrateState(state) }]));
    this.#write(STATE_PATH, { ...raw, ...updates });
  }

  /**
   * Backup current state
   * @returns {Promise<void>}
   */
  async backup() {
    const state = this.#read(STATE_PATH);
    if (!state) return;
    this.#read(BACKUP_PATH);
    this.#write(BACKUP_PATH, state);
    this.#logger.debug?.('scheduler.stateStore.backup_success');
  }
}

export default YamlStateDatastore;
