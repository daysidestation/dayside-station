/**
 * Runs the agenda's background work for every active series: once at boot,
 * and again on a quarter-hour tick (so a changed clock or a new series is
 * picked up without a restart). Each pass runs housekeeping first, then per
 * series finishes interrupted command ops (once per process), closes the
 * dates whose closing time has passed (CloseDueOccurrences; a close can wait
 * for a launch or a content source), and once per rollover day checks that
 * what the open lists play still resolves. The job wakes itself at the next
 * closing time it is told, besides the tick (S1). Lists are computed on read
 * (OccurrenceLists): nothing here writes one. Nothing here throws into the
 * scheduler: every failure is logged for its series and the others go on.
 */
import { rolloverDate } from '../../portable/occurrences.mjs';

const TICK_MS = 15 * 60 * 1000;
// Wake a moment after a closing time, so the clock has surely passed it.
const CLOSE_WAKE_MARGIN_MS = 1000;

function itemsOf(plan) {
  return (plan.list?.sections || []).flatMap((section) => section.items || []);
}

export class ProgramJobs {
  /**
   * `housekeeping` (a RunHousekeeping) runs before each pass: data steps, then
   * archive expiry. `closingNeedsStep`: a housekeeping step, or a list of
   * them, closing waits on; until the housekeeping records each completed,
   * nothing is closed. `lists` (OccurrenceLists) answers the open lists for
   * the playability check.
   */
  constructor({
    householdId, store, lists = null, clock = () => new Date(), logger = console, playability = null, housekeeping = null,
    scheduler = null, closing = null, closingNeedsStep = null, resumeCommands = null,
  }) {
    if (!householdId || typeof store?.listSeriesIds !== 'function' || typeof store?.readSeries !== 'function') {
      throw new Error('ProgramJobs requires a household and the series reads');
    }
    Object.assign(this, { householdId, store, lists, clock, logger, playability, housekeeping, closing, resumeCommands, scheduler });
    // One step id or several: closing waits until every one is completed.
    this.closingNeedsSteps = [closingNeedsStep].flat().filter(Boolean);
    this.resumed = new Set();
    // series ids whose held-back closing is already logged, until it runs
    this.closingHeldBack = new Set();
    // The one pending wake at the next closing time: {at, cancel}.
    this.wake = null;
    // series id -> the rollover date its open lists were last checked for
    this.checkedFor = new Map();
    this.running = null;
  }

  /** Run once now, then on every tick. Returns { booted, stop }. */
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
    return { booted, stop };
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
      const day = rolloverDate({ now: this.clock(), calendar: series.calendar });
      if (this.checkedFor.get(seriesId) !== day) {
        this.checkedFor.set(seriesId, day);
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
    }
  }

  /**
   * Finish the series' interrupted command ops, once per process (at its first
   * pass, before closing); never throws. A failure is logged and boot goes on.
   */
  async resumeSeries(ids) {
    if (!this.resumeCommands || this.resumed.has(ids.seriesId)) {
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
   * Warn about each row of an open list whose source answers that its content
   * is gone; a row whose source could not say is noted at debug only.
   */
  async checkPlayable(ids) {
    if (!this.playability || !this.lists) {
      return;
    }
    const open = await this.lists.openLists(ids);
    for (const { date, document } of open?.lists ?? []) {
      for (const item of itemsOf(document)) {
        // A list is read through the list codec, so a row says what it plays as its action's content id.
        const input = typeof this.lists.contentIdOf === 'function' ? this.lists.contentIdOf(item) : item.input;
        if (item.active === false || typeof input !== 'string' || !input) {
          continue;
        }
        const { state, sourceId } = await this.playability.canPlay(input);
        const row = { seriesId: ids.seriesId, date, rowId: item.uid, input, sourceId };
        if (state === 'missing') {
          this.logger.warn?.('agenda.occurrence.cannot_play', row);
        } else if (state === 'unknown') {
          this.logger.debug?.('agenda.occurrence.playability_unknown', row);
        }
      }
    }
  }
}
