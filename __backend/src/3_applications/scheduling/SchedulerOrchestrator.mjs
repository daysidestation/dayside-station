/**
 * SchedulerOrchestrator - I/O orchestration for scheduled job execution
 *
 * Coordinates:
 * - Loading jobs and state from stores
 * - Handing each job to the built-in executor that claims its id
 * - Persisting state after execution
 * - Runtime tracking of running jobs
 *
 * Delegates pure computations (cron parsing, dependency checks,
 * date formatting) to SchedulerService in the domain layer.
 */

import { JobState } from '#domains/scheduling/entities/JobState.mjs';
import { JobExecution } from '#domains/scheduling/entities/JobExecution.mjs';
import { ValidationError, EntityNotFoundError } from '#domains/core/errors/index.mjs';

const JOB_TIMEOUT_PREFIX = 'Job timeout after';

export class SchedulerOrchestrator {
  #clock;

  constructor({
    schedulerService,
    timestampCodec,
    newExecutionId,
    scheduler,
    jobStore,
    stateStore,
    harvesterExecutor = null,
    applicationExecutor = null,
    mediaExecutor = null,
    newsReporterExecutor = null,
    schoolExecutor = null,
    allowsJob = () => true,
    stateKey = id => id,
    runInJobContext = null,
    logger = null,
    clock = () => new Date()
  }) {
    this.schedulerService = schedulerService;
    if (!timestampCodec || typeof timestampCodec.format !== 'function') throw new Error('SchedulerOrchestrator requires timestampCodec');
    if (typeof newExecutionId !== 'function') throw new Error('SchedulerOrchestrator requires newExecutionId');
    if (!scheduler?.withDeadline) throw new Error('SchedulerOrchestrator requires scheduler');
    this.timestampCodec = timestampCodec;
    this.newExecutionId = newExecutionId;
    this.scheduler = scheduler;
    this.jobStore = jobStore;
    this.stateStore = stateStore;
    this.harvesterExecutor = harvesterExecutor;
    this.applicationExecutor = applicationExecutor;
    this.mediaExecutor = mediaExecutor;
    this.newsReporterExecutor = newsReporterExecutor;
    this.schoolExecutor = schoolExecutor;
    // Jobs of an app the household switched off do not start on their own.
    this.allowsJob = allowsJob;
    this.#clock = clock;
    this.logger = logger;
    this.runningJobs = new Map();
    // Composition supplies this to run each job's work under a `job:<id>`
    // context (the AI usage ledger's origin). Identity when absent.
    this.stateKey = stateKey;
    this.runInJobContext = typeof runInJobContext === 'function' ? runInJobContext : (_jobId, work) => work();
  }

  /**
   * Load all jobs with their current states
   * @returns {Promise<Array<{job: import('#domains/scheduling/entities/Job.mjs').Job, state: JobState}>>}
   */
  async loadJobsWithState() {
    const jobs = await this.jobStore.loadJobs();
    const states = await this.stateStore.loadStates();

    return jobs.map(job => ({
      job,
      state: states.get(this.stateKey(job.id)) || new JobState({ jobId: job.id })
    }));
  }

  /**
   * Initialize job states - compute next run for jobs without one
   * @param {Array<{job: import('#domains/scheduling/entities/Job.mjs').Job, state: JobState}>} jobsWithState
   * @param {Date} now - Current timestamp (required)
   */
  async initializeStates(jobsWithState, now) {
    if (!now) {
      throw new ValidationError('now timestamp required', { code: 'MISSING_TIMESTAMP', field: 'now' });
    }
    for (const { job, state } of jobsWithState) {
      if (!state.nextRun) {
        const nextRun = this.schedulerService.computeNextRun(job, now);
        state.nextRun = this.timestampCodec.format(nextRun);
        await this.stateStore.saveState(this.stateKey(job.id), state);
      }
    }
  }

  /**
   * Get jobs that need to run now
   * @param {Date} now - Current timestamp (required)
   * @returns {Promise<Array<{job: import('#domains/scheduling/entities/Job.mjs').Job, state: JobState}>>}
   */
  async getJobsDueToRun(now) {
    if (!now) {
      throw new ValidationError('now timestamp required', { code: 'MISSING_TIMESTAMP', field: 'now' });
    }
    const jobsWithState = await this.loadJobsWithState();
    const states = new Map(jobsWithState.map(j => [j.job.id, j.state]));

    const due = [];
    for (const { job, state } of jobsWithState) {
      if (!this.#mayRun(job)) continue;
      if (!state.needsToRun(now)) continue;

      const deps = this.schedulerService.checkDependencies(job, states);
      if (!deps.satisfied) {
        // Dependencies unmet - skip this job (caller can log if needed)
        continue;
      }

      due.push({ job, state });
    }

    return due;
  }

  /**
   * Execute a job
   * @param {import('#domains/scheduling/entities/Job.mjs').Job} job
   * @param {string} executionId
   * @param {boolean} manual
   * @param {string} timestamp - Current timestamp string (required)
   * @returns {Promise<JobExecution>}
   */
  async executeJob(job, executionId, manual = false, timestamp) {
    if (!timestamp) {
      throw new ValidationError('timestamp required', { code: 'MISSING_TIMESTAMP', field: 'timestamp' });
    }
    const execution = JobExecution.create(job.id, executionId, manual);

    // Check if already running
    if (this.runningJobs.has(job.id)) {
      execution.fail(new Error('Job already running'), timestamp);
      return execution;
    }

    this.runningJobs.set(job.id, executionId);
    execution.start(timestamp);

    try {
      await this.runInJobContext(job.id, receipt => this.#dispatch(job, executionId, execution, receipt), this.executorOf(job.id));
    } catch (err) {
      // Only the scheduler's own deadline (#runWithinDeadline) is a timeout; a
      // provider error that mentions 'timeout' is an ordinary failure.
      if (err?.message?.startsWith(JOB_TIMEOUT_PREFIX)) {
        execution.timeout(this.#stamp());
      } else {
        execution.fail(err, this.#stamp());
      }
    } finally {
      this.runningJobs.delete(job.id);
    }

    return execution;
  }

  /**
   * Which built-in executor claims a job id, in the order they are asked. Null means
   * nothing can run it. Access review pins this
   * name, so a job cannot keep its permission while something else runs it.
   */
  executorOf(jobId) {
    return [['newsreporter', this.newsReporterExecutor], ['harvester', this.harvesterExecutor],
      ['application', this.applicationExecutor], ['school', this.schoolExecutor], ['media', this.mediaExecutor]]
      .find(([, executor]) => executor?.canHandle(jobId))?.[0] ?? null;
  }

  /**
   * Hand a job to the executor that owns it and
   * mark the execution succeeded. Errors propagate to executeJob.
   */
  async #dispatch(job, executionId, execution, receipt) {
    if (receipt && (!receipt.personId || receipt.personId === 'default' ||
        (job.options?.username !== undefined && job.options.username !== receipt.personId))) {
      throw new Error('Scheduled job owner mismatch');
    }
    if (this.newsReporterExecutor?.canHandle(job.id)) {
      await this.#runWithinDeadline(this.newsReporterExecutor.execute(job.id, job.options || {}, { executionId }), job);

      execution.succeed(this.#stamp());
    } else if (this.harvesterExecutor?.canHandle(job.id)) {
      const options = receipt ? { ...job.options, username: receipt.personId } : job.options || {};
      await this.#runWithinDeadline(this.harvesterExecutor.execute(job.id, options, { executionId }), job);

      execution.succeed(this.#stamp());
    } else if (this.applicationExecutor?.canHandle(job.id)) {
      await this.#runWithinDeadline(this.applicationExecutor.execute(job.id, job.options || {}, { executionId }), job);

      execution.succeed(this.#stamp());
    } else if (this.schoolExecutor?.canHandle(job.id)) {
      // School housekeeping (the stale-session sweep). Its own slot rather
      // than a registration on `mediaExecutor`: that registry is generic
      // enough to have accepted it, and naming a school job "media" is the
      // kind of small lie that makes the next person hunt.
      await this.#runWithinDeadline(this.schoolExecutor.execute(job.id, job.options || {}, { executionId }), job);

      execution.succeed(this.#stamp());
    } else if (this.mediaExecutor?.canHandle(job.id)) {
      // Check if media executor can handle this job (youtube, etc.)
      await this.#runWithinDeadline(this.mediaExecutor.execute(job.id, job.options || {}, { executionId }), job);

      execution.succeed(this.#stamp());
    } else {
      // Configuration names a job; it never supplies the code that runs.
      throw new ValidationError(`Nothing in this installation runs a job called "${job.id}"`, { code: 'NO_JOB_EXECUTOR', field: 'id' });
    }
  }

  /**
   * Current time in the codec's format, so end timestamps reflect when the work
   * finished. The codec has one-second resolution, so durationMs is whole seconds.
   */
  #stamp() {
    return this.timestampCodec.format(this.#clock());
  }

  #runWithinDeadline(work, job) {
    return this.scheduler.withDeadline(work, {
      milliseconds: job.timeout,
      errorFactory: () => new Error(`${JOB_TIMEOUT_PREFIX} ${job.timeout}ms`),
    });
  }

  /**
   * Run a single job and update its state
   * @param {import('#domains/scheduling/entities/Job.mjs').Job} job
   * @param {JobState} state
   * @param {boolean} manual
   * @param {Date} now - Current timestamp (required)
   * @returns {Promise<JobExecution>}
   */
  async runJob(job, state, manual = false, now) {
    if (!now) {
      throw new ValidationError('now timestamp required', { code: 'MISSING_TIMESTAMP', field: 'now' });
    }
    const executionId = this.newExecutionId();
    const timestamp = this.timestampCodec.format(now);

    const execution = await this.executeJob(job, executionId, manual, timestamp);

    // Anchor the next run on the scheduled slot when the tick landed early, so the
    // slot we just ran can never be computed as the next one (double-run).
    // Defensive: needsToRun compares ms, so runDueJobs never reaches this early branch today.
    let anchor = now;
    if (!manual) {
      const slot = Date.parse(state.nextRun);
      if (!Number.isNaN(slot) && slot > now.getTime()) {
        this.logger?.debug?.('scheduler.job.early_tick', { jobId: job.id, msEarly: slot - now.getTime() });
        anchor = new Date(slot);
      }
    }
    const nextRun = this.schedulerService.computeNextRun(job, anchor);

    // Update state
    state.updateAfterExecution(execution, this.timestampCodec.format(nextRun));
    await this.stateStore.saveState(this.stateKey(job.id), state);

    return execution;
  }

  /**
   * When the next runnable job is due, in epoch milliseconds, or null with no such job.
   * @param {Date} now - Current timestamp (required)
   */
  async nextDueAt(now) {
    let next = null;
    for (const { job, state } of await this.loadJobsWithState()) {
      if (!this.#mayRun(job)) continue;
      const slot = Date.parse(state.nextRun);
      const at = Number.isNaN(slot) ? now.getTime() : slot;
      if (next === null || at < next) next = at;
    }
    return next;
  }

  #mayRun(job) {
    return job.enabled && this.allowsJob(job.id)
      && !(this.harvesterExecutor?.shouldSchedule && !this.harvesterExecutor.shouldSchedule(job.id, job.options || {}));
  }

  /**
   * Run all jobs that are due
   * @param {Date} now - Current timestamp (required)
   * @returns {Promise<JobExecution[]>}
   */
  async runDueJobs(now) {
    if (!now) {
      throw new ValidationError('now timestamp required', { code: 'MISSING_TIMESTAMP', field: 'now' });
    }
    const dueJobs = await this.getJobsDueToRun(now);

    if (dueJobs.length === 0) {
      return [];
    }

    const executions = [];
    for (const { job, state } of dueJobs) {
      const execution = await this.runJob(job, state, false, now);
      executions.push(execution);
    }

    // Backup state after batch
    await this.stateStore.backup();

    return executions;
  }

  /**
   * Manually trigger a specific job
   * @param {string} jobId
   * @param {Date} now - Current timestamp (required)
   * @returns {Promise<{execution: JobExecution, executionId: string}>}
   */
  async triggerJob(jobId, now) {
    if (!now) {
      throw new ValidationError('now timestamp required', { code: 'MISSING_TIMESTAMP', field: 'now' });
    }
    const job = await this.jobStore.getJob(jobId);
    if (!job) {
      throw new EntityNotFoundError('Job', jobId);
    }

    const states = await this.stateStore.loadStates();
    const state = states.get(this.stateKey(jobId)) || new JobState({ jobId });

    const execution = await this.runJob(job, state, true, now);
    return { execution, executionId: execution.executionId };
  }

  /** Allocate the acknowledgement id used by legacy bucket endpoints. */
  createExecutionId() {
    return this.newExecutionId();
  }

  /** Run every configured job assigned to a legacy scheduling bucket. */
  async runBucket(bucketName) {
    const jobs = await this.jobStore.loadJobs();
    const bucketJobs = jobs.filter(job => job.bucket === bucketName);
    const now = new Date();
    const executions = [];
    for (const job of bucketJobs) {
      const states = await this.stateStore.loadStates();
      // Preserve the legacy bucket endpoint's fallback exactly. runJob expects
      // a JobState, so a missing stored state is surfaced and logged by the
      // delivery adapter after its acknowledgement has already been sent.
      const state = states.get(this.stateKey(job.id)) || { jobId: job.id };
      executions.push(await this.runJob(job, state, true, now));
    }
    return executions;
  }

  /** List configured jobs without exposing the datastore to delivery code. */
  listJobs() {
    return this.jobStore.loadJobs();
  }

  /** Snapshot currently running job/execution pairs. */
  listRunningJobs() {
    return Array.from(this.runningJobs.entries()).map(([jobId, executionId]) => ({ jobId, executionId }));
  }

  /**
   * Get status of all jobs
   * @param {Date} now - Current timestamp (required)
   * @returns {Promise<Object>}
   */
  async getStatus(now) {
    if (!now) {
      throw new ValidationError('now timestamp required', { code: 'MISSING_TIMESTAMP', field: 'now' });
    }
    const jobsWithState = await this.loadJobsWithState();

    const jobs = jobsWithState.map(({ job, state }) => ({
      id: job.id,
      name: job.name,
      schedule: job.schedule,
      enabled: job.enabled,
      bucket: job.bucket,
      lastRun: state.lastRun,
      nextRun: state.nextRun,
      status: state.status,
      durationMs: state.durationMs,
      secondsUntil: state.secondsUntilNextRun(now),
      needsToRun: state.needsToRun(now),
      running: this.runningJobs.has(job.id)
    }));

    return {
      status: 'ok',
      timestamp: this.timestampCodec.format(now),
      runningCount: this.runningJobs.size,
      jobs
    };
  }

  /**
   * Check if a job is currently running
   */
  isJobRunning(jobId) {
    return this.runningJobs.has(jobId);
  }
}

export default SchedulerOrchestrator;
