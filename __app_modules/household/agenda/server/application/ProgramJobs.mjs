/**
 * Keeps the lists screens read written for every active program series: once
 * at boot, and again each time a series passes its rollover (checked every
 * quarter hour on the application scheduler, so a changed clock or a series
 * moved onto a program later is picked up without a restart).
 *
 * Per series it holds the meetings that have passed and writes the current
 * and next lists, then checks that what those lists play still resolves.
 * A screen that finds its list missing asks for a pass (`request`), which
 * runs off the request path; the job and commands are the only writers.
 * A series still on weekly plans is left alone. Nothing here throws into the
 * scheduler: every failure is logged for its series and the others go on.
 *
 * After each series' keep pass, `closing` (CloseDueOccurrences) closes its
 * dates whose closing time has passed, on every pass (a close can wait for a
 * launch or a content source), and the job wakes itself at the next closing
 * time it reports, besides the quarter-hour check (S1).
 */
import { rolloverDate } from '../../portable/occurrences.mjs';
import { KEEP_REQUEST_INTERVAL_MS } from '../domain/agendaPolicy.mjs';

const TICK_MS = 15 * 60 * 1000;
// Wake a moment after a closing time, so the clock has surely passed it.
const CLOSE_WAKE_MARGIN_MS = 1000;

function itemsOf(plan) {
  return (plan.list?.sections || []).flatMap((section) => section.items || []);
}

export class ProgramJobs {
  /** `housekeeping` (a RunHousekeeping) runs before each pass: data steps, then archive expiry. */
  /** `scheduler` may be given here or to `start`; `request` needs one. */
  /**
   * `closingNeedsStep`: a housekeeping step, or a list of them, closing waits on
   * (the backfill of closed dates, and the reconcile run just before the held
   * read switch). Until the housekeeping records each completed, nothing is
   * closed, so catch-up never closes a past a step has not written yet.
   */
  constructor({
    householdId, store, service, clock = () => new Date(), logger = console, playability = null, housekeeping = null,
    scheduler = null, closing = null, closingNeedsStep = null, resumeCommands = null, materializer = () => 'legacy', syncSeries = null,
    heldReads = () => 'legacy',
  }) {
    if (!householdId || !store || typeof service?.keepCurrent !== 'function') {
      throw new Error('ProgramJobs requires a household, a program store and the program service');
    }
    this.householdId = householdId;
    this.store = store;
    this.service = service;
    this.clock = clock;
    this.logger = logger;
    this.playability = playability;
    this.housekeeping = housekeeping;
    this.closing = closing;
    // One step id or several: closing waits until every one is completed.
    this.closingNeedsSteps = [closingNeedsStep].flat().filter(Boolean);
    // Under closed held reads a date that just closed changes what the open dates resolve from.
    this.heldReads = heldReads;
    // series whose open lists must be written again after a close (kept until a rewrite succeeds)
    this.rewriteDue = new Set();
    // ApplyCommands.resume: finishes a series' interrupted ops; run once per series at boot.
    this.resumeCommands = resumeCommands;
    // Only once the flag is `series` may a pending op touch the series files.
    this.materializer = materializer;
    // Phase 8 cutover: each pass brings the series files in step with the program (a no-op under legacy).
    this.syncSeries = syncSeries;
    this.resumed = new Set();
    // series ids whose held-back closing is already logged, until it runs
    this.closingHeldBack = new Set();
    // The one pending wake at the next closing time: {at, cancel}.
    this.wake = null;
    // series id -> the rollover date it was last kept for
    this.keptFor = new Map();
    this.running = null;
    this.scheduler = scheduler;
    // series ids with a requested pass, from being asked until it has finished
    this.requested = new Set();
    // series id -> when its last requested pass finished, for KEEP_REQUEST_INTERVAL_MS
    this.requestedPassEnded = new Map();
    // series ids whose refused requests are already logged since their last pass
    this.throttleLogged = new Set();
  }

  /** Run once now, then on every tick. Returns { booted, stop, request }. */
  start({ scheduler, tickMs = TICK_MS }) {
    this.scheduler = scheduler;
    const booted = this.run('boot');
    const stopTicks = scheduler.every(tickMs, () => {
      this.run('daily');
    });
    const stop = () => {
      stopTicks?.();
      this.wake?.cancel?.();
      this.wake = null;
    };
    this.logger.info?.('agenda.program.jobs_started', { tickMs });
    return { booted, stop, request: (ids) => this.request(ids) };
  }

  /** One pass over every series; a pass still running is not started twice. */
  run(reason) {
    if (!this.running) {
      this.running = this.runHousekeeping(reason)
        .then(() => this.runSeries(reason))
        .catch((error) => {
          const failure = { reason, code: error.code ?? null, message: error.message };
          this.logger.error?.('agenda.program.job_failed', failure);
        })
        .finally(() => {
          this.running = null;
        });
    }
    return this.running;
  }

  /**
   * Ask for a keep pass of one series now, off the caller's path: scheduled
   * with `after(0)`, never awaited. Asking again while a pass for the series
   * is scheduled or running adds nothing: that pass writes the list. A series
   * is asked again at most once per KEEP_REQUEST_INTERVAL_MS after its last
   * requested pass ended; the refusal is logged once until the next pass.
   */
  request({ householdId, seriesId }) {
    if (this.requested.has(seriesId)) {
      return;
    }
    if (!this.scheduler) {
      this.logger.warn?.('agenda.screen.keep_unavailable', { seriesId, reason: 'no scheduler' });
      return;
    }
    const ended = this.requestedPassEnded.get(seriesId);
    const waited = ended === undefined ? Infinity : this.clock().getTime() - ended;
    if (waited < KEEP_REQUEST_INTERVAL_MS) {
      if (!this.throttleLogged.has(seriesId)) {
        this.throttleLogged.add(seriesId);
        this.logger.info?.('agenda.program.keep_request_throttled', { seriesId, retryInMs: KEEP_REQUEST_INTERVAL_MS - waited });
      }
      return;
    }
    this.requested.add(seriesId);
    try {
      this.scheduler.after(0, () => this.keepRequested({ householdId, seriesId }));
    } catch (error) {
      // Nothing is scheduled, so nothing would ever clear the series: let the next request try again.
      this.requested.delete(seriesId);
      throw error;
    }
    this.throttleLogged.delete(seriesId);
    this.logger.info?.('agenda.program.keep_requested', { seriesId });
  }

  async keepRequested({ householdId, seriesId }) {
    try {
      await this.keepTimed({ householdId, seriesId }, 'requested');
    } catch (error) {
      this.logger.error?.('agenda.program.job_failed', {
        seriesId,
        reason: 'requested',
        code: error.code ?? null,
        message: error.message,
      });
    } finally {
      this.requestedPassEnded.set(seriesId, this.clock().getTime());
      this.requested.delete(seriesId);
    }
  }

  async runHousekeeping(reason) {
    if (!this.housekeeping) {
      return;
    }
    try {
      await this.housekeeping.execute({ householdId: this.householdId, reason });
    } catch (error) {
      this.logger.error?.('agenda.housekeeping.pass_failed', { reason, code: error.code ?? null, message: error.message });
    }
  }

  async runSeries(reason) {
    const seriesIds = await this.store.listSeriesIds({ householdId: this.householdId });
    for (const seriesId of seriesIds) {
      await this.keepSeries({ seriesId, reason });
    }
  }

  async keepSeries({ seriesId, reason }) {
    const ids = { householdId: this.householdId, seriesId };
    let active = false;
    try {
      const found = await this.store.readSeries(ids);
      const series = found?.document;
      if (series?.schema !== 'agenda-series/v2' || series.status !== 'active') {
        return;
      }
      active = true;
      await this.syncFromProgram(ids);
      const day = rolloverDate({ now: this.clock(), calendar: series.calendar });
      if (this.keptFor.get(seriesId) !== day) {
        await this.keepTimed(ids, reason);
        this.keptFor.set(seriesId, day);
        await this.checkPlayable(ids);
      }
    } catch (error) {
      this.logger.error?.('agenda.program.job_failed', {
        seriesId,
        reason,
        code: error.code ?? null,
        message: error.message,
      });
    }
    if (active) {
      await this.resumeSeries(ids);
      await this.closeSeries(ids, reason);
      await this.rewriteAfterClose(ids);
    }
  }

  /** Never throws: a failure is logged and the pass goes on (the reads fall back to the program). */
  async syncFromProgram(ids) {
    if (!this.syncSeries) return;
    try {
      await this.syncSeries(ids);
    } catch (error) {
      this.logger.error?.('agenda.series.sync_failed', { seriesId: ids.seriesId, code: error.code ?? null, field: error.field ?? null, message: error.message });
    }
  }

  /**
   * Finish the series' interrupted command ops, once per process (at its first
   * pass, before closing); never throws. A failure is logged and boot goes on.
   * Nothing is resumed while the materializer flag is not `series`; the first
   * pass after the flag turns resumes.
   */
  async resumeSeries(ids) {
    if (!this.resumeCommands || this.resumed.has(ids.seriesId) || this.materializer() !== 'series') {
      return;
    }
    this.resumed.add(ids.seriesId);
    try {
      const finished = await this.resumeCommands(ids);
      if (finished?.length) {
        this.logger.info?.('agenda.command.resumed', { seriesId: ids.seriesId, ops: finished });
      }
    } catch (error) {
      this.logger.error?.('agenda.command.resume_failed', { seriesId: ids.seriesId, code: error.code ?? null, field: error.field ?? null, message: error.message });
    }
  }

  /** Close the series' due dates; never throws. */
  async closeSeries(ids, reason) {
    if (!this.closing) {
      return;
    }
    if (!(await this.closingReady(ids))) {
      return;
    }
    try {
      const result = await this.closing.execute(ids);
      if (result.closed.length || result.deferred.length || result.waiting.length) {
        this.logger.info?.('agenda.occurrence.close_pass', {
          seriesId: ids.seriesId,
          reason,
          closed: result.closed.length,
          outcomes: result.closed,
          deferred: result.deferred,
          waiting: result.waiting,
        });
      }
      this.wakeAt(result.nextClosesAt);
      if (result.closed.length && this.heldReads() === 'closed' && typeof this.service.rewriteLists === 'function') {
        this.rewriteDue.add(ids.seriesId);
      }
    } catch (error) {
      this.logger.error?.('agenda.occurrence.close_failed', {
        seriesId: ids.seriesId,
        reason,
        code: error.code ?? null,
        field: error.field ?? null,
        message: error.message,
      });
    }
  }

  /**
   * Under closed held reads, the open lists are written again once a pass closed
   * a date: the keep pass wrote them before the date closed, when it was not yet
   * held or lapsed in the date files (a lapsed date moves no cursor). A rewrite
   * that fails is logged and tried again on every pass until one succeeds.
   * Never throws.
   */
  async rewriteAfterClose(ids) {
    if (!this.rewriteDue.has(ids.seriesId)) {
      return;
    }
    try {
      await this.service.rewriteLists(ids);
      this.rewriteDue.delete(ids.seriesId);
      this.logger.info?.('agenda.held.lists_rewritten', { seriesId: ids.seriesId });
    } catch (error) {
      this.logger.warn?.('agenda.held.lists_rewrite_failed', { seriesId: ids.seriesId, code: error.code ?? null, message: error.message });
    }
  }

  /** Whether the steps closing needs are completed; logs a held-back series once until they are. */
  async closingReady(ids) {
    if (!this.closingNeedsSteps.length) {
      return true;
    }
    let stepId = null;
    for (const step of this.closingNeedsSteps) {
      const done = typeof this.housekeeping?.completed === 'function'
        && await this.housekeeping.completed({ householdId: ids.householdId, stepId: step });
      if (!done) {
        stepId = step;
        break;
      }
    }
    const ready = stepId === null;
    if (ready) {
      this.closingHeldBack.delete(ids.seriesId);
      return true;
    }
    if (!this.closingHeldBack.has(ids.seriesId)) {
      this.closingHeldBack.add(ids.seriesId);
      this.logger.warn?.('agenda.occurrence.close_held_back', { seriesId: ids.seriesId, reason: 'step_pending', stepId });
    }
    return false;
  }

  /** Wake for a pass just after `instant`, unless an earlier wake is still pending. */
  wakeAt(instant) {
    if (!instant || typeof this.scheduler?.after !== 'function') {
      return;
    }
    const now = this.clock().getTime();
    const at = instant.getTime();
    if (this.wake && this.wake.at <= at && this.wake.at > now) {
      return;
    }
    this.wake?.cancel?.();
    const wake = { at };
    wake.cancel = this.scheduler.after(Math.max(0, at - now) + CLOSE_WAKE_MARGIN_MS, () => {
      if (this.wake === wake) {
        this.wake = null;
      }
      this.run('closing');
    });
    this.wake = wake;
  }

  /**
   * One keep pass (the service's keepCurrent, the only non-command caller of
   * settling and holding), logged as `agenda.program.keep` with how long it took
   * and the dates it held and wrote.
   */
  async keepTimed(ids, reason) {
    const started = this.clock().getTime();
    const result = await this.service.keepCurrent(ids);
    this.logger.info?.('agenda.program.keep', {
      seriesId: ids.seriesId,
      reason,
      current: result?.current?.date ?? null,
      durationMs: this.clock().getTime() - started,
      held: result?.held ?? [],
      written: result?.written ?? [],
    });
    return result;
  }

  /**
   * Warn about each row of an open list whose source answers that its content
   * is gone; a row whose source could not say is noted at debug only.
   */
  async checkPlayable(ids) {
    if (!this.playability) {
      return;
    }
    const lists = await this.store.listOccurrences(ids);
    for (const { date, document } of lists) {
      if (document?.status !== 'open') {
        continue;
      }
      for (const item of itemsOf(document)) {
        if (item.active === false || typeof item.input !== 'string') {
          continue;
        }
        const { state, sourceId } = await this.playability.canPlay(item.input);
        const row = { seriesId: ids.seriesId, date, rowId: item.uid, input: item.input, sourceId };
        if (state === 'missing') {
          this.logger.warn?.('agenda.occurrence.cannot_play', row);
        } else if (state === 'unknown') {
          this.logger.debug?.('agenda.occurrence.playability_unknown', row);
        }
      }
    }
  }
}
