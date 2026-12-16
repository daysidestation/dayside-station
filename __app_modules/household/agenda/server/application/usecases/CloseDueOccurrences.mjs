/**
 * Closes a series' dates whose closing time has passed (S1), oldest first, as
 * the job asks: at boot (catch-up, idempotent), at each date's closing time,
 * and on its quarter-hour check.
 *
 *   - a skipped date closes `skipped`;
 *   - a date with a launch (`launchedAt`) closes `held`, freezing what it
 *     showed: its items through IItemPresentation, its people through the
 *     directory, and per item the value played and the rule cursor (H9, M3);
 *   - any other date closes `lapsed` (owner ruling: held only if launched).
 *
 * While a launch of the date is still being started the close waits, up to
 * HOLD_DEFER_MAX_MS past the closing time (S8). A close more than
 * HOLD_LATE_AFTER_MS late is marked `heldLate`. Dates close strictly in order:
 * one that has to wait holds back the ones after it. Each date is one save of
 * one aggregate at the version it was read (C4), under the series'
 * serialisation. `OccurrenceHeld` is published for each held date (Y1).
 */
import { AgendaCalendar } from '../../domain/services/AgendaCalendar.mjs';
import { latestPlayed, playedOf } from '../../domain/services/rotation.mjs';
import { HeldRecord } from '../../domain/entities/HeldRecord.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { LocalDate, localDateOf } from '../../domain/value-objects/LocalDate.mjs';
import { occurrenceHeld } from '../../domain/events/OccurrenceHeld.mjs';
import { CLOSE_WAITING_WARN_AFTER_MS, HOLD_DEFER_MAX_MS, HOLD_LATE_AFTER_MS } from '../../domain/agendaPolicy.mjs';
import { isOccurrenceRepository } from '../ports/IOccurrenceRepository.mjs';
import { isLaunchActivity } from '../ports/ILaunchActivity.mjs';
import { isOccurrenceContents } from '../ports/IOccurrenceContents.mjs';
import { isItemPresentation } from '../ports/IItemPresentation.mjs';
import { isParticipantDirectory } from '../ports/IParticipantDirectory.mjs';
import { isSeriesSchedule } from '../ports/ISeriesSchedule.mjs';
import { isClock } from '../ports/IClock.mjs';
import { isAgendaEventPublisher } from '../ports/IAgendaEventPublisher.mjs';

const NOTHING = Object.freeze({ closed: [], deferred: [], waiting: [], nextClosesAt: null });

/**
 * Brings an open occurrence in line with the planner's skip and move for its
 * date (interim, until Phase 8 stores them on it). A bonus meeting (an extra)
 * is no date of the planner's: its skip and move are its own.
 */
function withFacts(occurrence, fact) {
  if (occurrence.isClosed || occurrence.origin === 'extra') return occurrence;
  const skipped = fact?.skipped === true;
  if (skipped && occurrence.status !== 'skipped') occurrence.skip();
  if (!skipped && occurrence.status === 'skipped') occurrence.unskip();
  const to = fact?.movedTo || occurrence.id.date;
  if ((occurrence.movedTo?.toString() ?? occurrence.id.date) !== to) occurrence.move(LocalDate.parse(to));
  return occurrence;
}

export class CloseDueOccurrences {
  constructor({
    schedule, occurrences, launchActivity, contents, presentation, directory, clock, events = null, logger = console, serialization,
  }) {
    if (!isSeriesSchedule(schedule) || !isOccurrenceRepository(occurrences) || !isLaunchActivity(launchActivity)
      || !isOccurrenceContents(contents) || !isItemPresentation(presentation) || !isParticipantDirectory(directory)
      || !isClock(clock) || typeof serialization?.run !== 'function' || (events !== null && !isAgendaEventPublisher(events))) {
      throw new Error('CloseDueOccurrences dependencies required');
    }
    Object.assign(this, { schedule, occurrences, launchActivity, contents, presentation, directory, clock, events, logger, serialization });
    // occurrence ids whose long wait is already logged as a warning
    this.waitWarned = new Set();
    this.invalidWarned = new Set();
  }

  /** `{householdId, seriesId}` → `{closed: [{occurrenceId, outcome, heldLate}], deferred, waiting, nextClosesAt}`. */
  execute({ householdId, seriesId }) {
    return this.serialization.run({ householdId, seriesId }, () => this.closeDue({ householdId, seriesId }));
  }

  async closeDue({ householdId, seriesId }) {
    const schedule = await this.schedule.read({ householdId, seriesId });
    if (!schedule?.active) return { ...NOTHING };
    const { recurrence, facts } = schedule;
    const now = this.clock();

    // One unreadable occurrence is skipped and logged, never left to stop the others closing.
    const invalid = [];
    const closed = await this.occurrences.listClosed({ householdId, seriesId, invalid });
    const closedIds = new Set(closed.map((occurrence) => occurrence.id.toString()));
    // Catch-up starts after the last closed date (with none, at the recurrence's
    // start). The legacy held history sets no floor since the Phase 9 held read
    // switch: a date it holds that nothing launched closes lapsed. A stored open
    // date (a launch) still closes wherever it falls.
    const after = closed.map((occurrence) => LocalDate.parse(occurrence.id.date))
      .sort((a, b) => a.compare(b)).at(-1) ?? null;
    const floor = after ? after.addDays(1) : recurrence.startsOn;

    const byId = new Map();
    for (const occurrence of await this.occurrences.listOpen({ householdId, seriesId, invalid: [] })) {
      byId.set(occurrence.id.toString(), withFacts(occurrence, facts.get(occurrence.id.date)));
    }
    const unreadable = new Set(invalid.map((entry) => entry.occurrenceId));
    for (const entry of invalid) {
      // Warned once per occurrence, then at debug, so a broken one does not repeat at warn every pass.
      const level = this.invalidWarned.has(entry.occurrenceId) ? 'debug' : 'warn';
      this.invalidWarned.add(entry.occurrenceId);
      this.logger[level]?.('agenda.occurrence.invalid_skipped', { seriesId, occurrenceId: entry.occurrenceId, code: entry.code, path: entry.field ?? null, message: entry.message });
    }
    for (const [date, fact] of facts) {
      const id = OccurrenceId.of(seriesId, date);
      if (!floor || LocalDate.parse(date).compare(floor) < 0 || byId.has(id.toString()) || closedIds.has(id.toString()) || unreadable.has(id.toString())) continue;
      byId.set(id.toString(), withFacts(Occurrence.planned(id), fact));
    }

    const result = { closed: [], deferred: [], waiting: [] };
    const held = closed.filter((occurrence) => occurrence.status === 'held');
    const due = AgendaCalendar.due({ seriesId, recurrence, stored: [...byId.values()], after, now });
    for (const entry of due) {
      const key = entry.occurrenceId.toString();
      if (unreadable.has(key)) continue;
      const occurrence = byId.get(key) ?? Occurrence.planned(entry.occurrenceId);
      const outcome = occurrence.outcomeAtClose();
      const overdue = now.getTime() - entry.closesAt.getTime();
      const fields = { seriesId, occurrenceId: key, closesAt: entry.closesAt.toISOString() };

      if (outcome !== 'skipped' && await this.launchActivity.isBeingLaunched({ householdId, occurrenceId: occurrence.id })) {
        if (overdue < HOLD_DEFER_MAX_MS) {
          result.deferred.push(key);
          this.logger.info?.('agenda.occurrence.close_deferred', { ...fields, overdueMs: overdue });
          break;
        }
        this.logger.warn?.('agenda.occurrence.close_defer_expired', { ...fields, overdueMs: overdue });
      }

      const heldLate = overdue > HOLD_LATE_AFTER_MS;
      const on = localDateOf(now, recurrence.timezone);
      let snapshot = null;
      if (outcome === 'held') {
        snapshot = await this.freeze({ householdId, occurrence, now, on, heldLate, held });
        if (!snapshot) {
          result.waiting.push(key);
          const longWait = overdue > CLOSE_WAITING_WARN_AFTER_MS && !this.waitWarned.has(key);
          if (longWait) this.waitWarned.add(key);
          this.logger[longWait ? 'warn' : 'info']?.('agenda.occurrence.close_waiting', { ...fields, overdueMs: overdue });
          break;
        }
      }
      occurrence.close(outcome, { at: now, on, snapshot });
      try {
        await this.occurrences.save({ householdId, occurrence, expectedVersion: occurrence.version });
      } catch (error) {
        if (error.code !== 'stale_version') throw error;
        // Another writer saved this date since it was read: the next pass reads it again.
        this.logger.warn?.('agenda.occurrence.close_conflict', fields);
        break;
      }
      byId.delete(key);
      this.waitWarned.delete(key);
      result.closed.push({ occurrenceId: key, outcome, heldLate });
      this.logger.info?.('agenda.occurrence.closed', { ...fields, outcome, heldLate, closedOn: on.toString() });
      if (outcome === 'held') {
        held.push(occurrence);
        await this.publish(occurrenceHeld(occurrence));
      }
    }
    const nextClosesAt = AgendaCalendar.nextClosesAt({ seriesId, recurrence, stored: [...byId.values()], now });
    return { ...result, nextClosesAt };
  }

  /** What the date showed, frozen; null while it cannot be told yet. */
  async freeze({ householdId, occurrence, now, on, heldLate, held }) {
    const contents = await this.contents.read({ householdId, occurrenceId: occurrence.id, extra: occurrence.origin === 'extra' });
    if (!contents) return null;
    const before = held.filter((entry) => entry.effectiveDate.compare(occurrence.effectiveDate) < 0);
    const played = playedOf(contents.items, latestPlayed(before));
    const shown = await this.presentation.present({ householdId, items: contents.items });
    const items = shown.map((display, index) => {
      const value = contents.items[index]?.value;
      return value === undefined || value === null ? { ...display } : { ...display, value };
    });
    const refs = contents.participants.map((entry) => entry.ref);
    const display = refs.length ? await this.directory.display({ householdId, refs }) : new Map();
    const participants = contents.participants.map((entry) => ({ ref: entry.ref, display: display.get(entry.ref) ?? entry.display ?? null }));
    return HeldRecord.from({ heldAt: now.toISOString(), heldOn: on.toString(), heldLate, items, participants, played });
  }

  async publish(event) {
    if (!this.events) return;
    try {
      await this.events.publish(event);
    } catch (error) {
      this.logger.warn?.('agenda.event.publish_failed', { type: event.type, code: error.code ?? null, message: error.message });
    }
  }
}
