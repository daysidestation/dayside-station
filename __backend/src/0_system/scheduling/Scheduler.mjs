/**
 * Scheduler - Infrastructure component that runs the scheduling loop
 *
 * This runs the continuous scheduler that checks for and executes due jobs.
 * Only runs in production (Docker) unless ENABLE_CRON=true.
 *
 * Uses SchedulerOrchestrator (application layer) for all I/O operations.
 */

import { fileExists } from '../utils/FileIO.mjs';
import { systemClock } from '../clock/SystemClock.mjs';

export class Scheduler {
  constructor({
    schedulerOrchestrator,
    intervalMs = 5000,
    clock = systemClock,
    logger = console
  }) {
    this.schedulerOrchestrator = schedulerOrchestrator;
    this.intervalMs = intervalMs;
    this.clock = clock;
    this.logger = logger;
    this.cancel = null;
    this.running = false;
    this.enabled = false;
  }

  /**
   * Check if scheduler should be enabled
   */
  static shouldEnable() {
    const isDocker = fileExists('/.dockerenv');
    return isDocker || process.env.ENABLE_CRON === 'true';
  }

  /**
   * Start the scheduler
   */
  start() {
    if (this.cancel) {
      this.logger.warn?.('scheduler.already_started');
      return;
    }

    this.enabled = Scheduler.shouldEnable();

    if (!this.enabled) {
      this.logger.info?.('scheduler.disabled', {
        reason: 'Not running in Docker (dev mode). Set ENABLE_CRON=true to override.',
        isDocker: fileExists('/.dockerenv')
      });
      return;
    }

    // Initialize job states
    this.initialize().then(() => {
      // A controlled clock asks when the next job is due and goes straight there.
      this.cancel = this.clock.source
        ? this.clock.source({ name: 'scheduler', next: () => this.schedulerOrchestrator.nextDueAt(this.clock.now()), run: () => this.tick() })
        : this.clock.every(this.intervalMs, () => this.tick());
      this.logger.info?.('scheduler.started', {
        intervalMs: this.intervalMs
      });
    }).catch(err => {
      this.logger.error?.('scheduler.init_failed', { error: err.message });
    });
  }

  /**
   * Stop the scheduler
   */
  stop() {
    if (this.cancel) {
      this.cancel();
      this.cancel = null;
      this.logger.info?.('scheduler.stopped');
    }
  }

  /**
   * Initialize job states
   */
  async initialize() {
    try {
      const jobsWithState = await this.schedulerOrchestrator.loadJobsWithState();
      const now = this.clock.now();
      await this.schedulerOrchestrator.initializeStates(jobsWithState, now);
      this.logger.info?.('scheduler.initialized', {
        jobCount: jobsWithState.length
      });
    } catch (err) {
      this.logger.error?.('scheduler.init_error', { error: err.message });
      throw err;
    }
  }

  /**
   * Single tick of the scheduler loop
   */
  async tick() {
    if (this.running) {
      this.logger.debug?.('scheduler.tick_skipped', { reason: 'already running' });
      return;
    }

    this.running = true;

    try {
      const now = this.clock.now();
      const executions = await this.schedulerOrchestrator.runDueJobs(now);
      if (executions.length > 0) {
        this.logger.debug?.('scheduler.tick_complete', {
          jobsRun: executions.map(e => e.jobId)
        });
      }
    } catch (err) {
      this.logger.error?.('scheduler.tick_error', { error: err.message });
    } finally {
      this.running = false;
    }
  }

  /**
   * Get scheduler status
   */
  getStatus() {
    return {
      enabled: this.enabled,
      running: this.running,
      intervalMs: this.intervalMs,
      active: !!this.cancel
    };
  }
}

export default Scheduler;

// Each attempt, including a manual retry, must present the pinned grant again.
export function delegatedRunner({ verifyWorkload, resolveScope }) {
  return async function runDelegated({ principalId, ownerId, operation, revision, personId, credential }, effect) {
    const verify = async () => {
      const principal = await verifyWorkload({ credential, operation: 'job.run',
        target: { householdId: ownerId, type: 'job.' + personId, id: operation } });
      if (principal?.kind !== 'service' || principal.principalId !== principalId ||
          principal.householdId !== ownerId || principal.version !== revision) throw new Error('Job grant unavailable');
      const scope = await resolveScope({ origin: ownerId, actorId: personId, resource: { ownerId, personId } });
      if (scope?.ownerId !== ownerId || scope.personId !== personId) throw new Error('Job scope unavailable');
      return principal;
    };
    const principal = await verify();
    const receipt = Object.freeze({ principalId, ownerId, operation, revision, personId });
    return { receipt, result: await effect(receipt, principal, async () => {
      const current = await verify();
      return current.credentialId === principal.credentialId && current.bindingRevision === principal.bindingRevision;
    }) };
  };
}
