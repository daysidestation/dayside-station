/**
 * Phase 6 backfill: one closed, held date file (`agendas/<series>/YYYYMMDD.yml`)
 * per meeting `history.yml` holds, built from the held list it names, so the
 * closed occurrences start with the same past the planner reads. Each carries
 * what it showed (items with their display, named people) and, per item, the
 * value played and the rule cursor, worked forward in date order (a `once`
 * cell leaves the cursor where it was).
 *
 * It writes only: a date that already has a file is left as it is, so a second
 * run writes nothing. A date skipped in the program is not counted, as the
 * planner never counts it. A held list that cannot be read is held with
 * nothing shown, as the planner reads it, and is logged. It was held before
 * anything recorded launches, so it is held whether or not anything launched,
 * at its closing time, and marked `backfilled`.
 */
import { Occurrence } from '../../../domain/entities/Occurrence.mjs';
import { HeldRecord } from '../../../domain/entities/HeldRecord.mjs';
import { OccurrenceId, ParticipantRef, isSeriesId } from '../../../domain/ids.mjs';
import { ItemId } from '../../../domain/value-objects/ItemId.mjs';
import { LocalDate, localDateOf } from '../../../domain/value-objects/LocalDate.mjs';
import { AgendaCalendar } from '../../../domain/services/AgendaCalendar.mjs';
import { Recurrence } from '../../../domain/value-objects/Recurrence.mjs';
import { playedOf } from '../../../domain/services/rotation.mjs';

const PROGRAM_SERIES = 'agenda-series/v2';
const PLAN_FILE_STEM = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const MIDNIGHT = '00:00';

function itemsByUid(plan) {
  return new Map((plan?.list?.sections ?? []).flatMap((section) => section.items ?? []).map((item) => [item.uid, item]));
}

function text(value) {
  return typeof value === 'string' && value ? value : null;
}

/** The held list a history entry names, or null (logged) when it is gone or unreadable. */
function heldList(ctx, seriesId, date, entry) {
  const planId = entry?.plan_id;
  const rel = PLAN_FILE_STEM.test(planId ?? '') ? ['series', seriesId, 'plans', `${planId}.yml`].join('/') : null;
  try {
    const plan = rel ? ctx.readYaml(rel) : null;
    if (plan) return plan;
  } catch (error) {
    if (error.code !== 'invalid_document') throw error;
  }
  ctx.skip(rel ?? `series/${seriesId}/history.yml`, 'held_list_unreadable', { seriesId, date });
  return null;
}

/** What one held date showed, from its list: items in row order, with value and `once`. */
function shown({ program, date, entry, plan }) {
  const byUid = itemsByUid(plan);
  const items = [];
  for (const [rowId, uid] of Object.entries(entry.rows ?? {})) {
    const item = byUid.get(uid);
    const itemId = ItemId.tryParse(rowId);
    if (!item || !itemId) continue;
    const display = { itemId: itemId.toString(), title: text(item.title) ?? '' };
    for (const key of ['label', 'image']) {
      if (text(item[key])) display[key] = item[key];
    }
    if (item.active !== false && item.input !== undefined && item.input !== null) display.value = item.input;
    items.push({ ...display, once: program.rows?.[rowId]?.cells?.[date]?.once === true });
  }
  const participants = [];
  for (const person of plan?.participants ?? []) {
    const ref = person?.person ? ParticipantRef.tryParse(`${person.person.kind}:${person.person.id}`) : null;
    if (ref) participants.push({ ref: ref.toString(), display: person.display ?? null });
  }
  return { items, participants };
}

/**
 * Every date the held history holds (a date skipped in the program is not
 * counted), oldest first, with what it showed and its `played` worked forward:
 * `{id, facts, items, participants, played, recurrence}`. Shared with the
 * Phase 9 reconcile step, which writes the same record over a lapsed date.
 */
export async function* heldDates(ctx, seriesId) {
  const base = ['series', seriesId];
  const series = ctx.readYaml([...base, 'series.yml'].join('/'));
  if (series?.schema !== PROGRAM_SERIES) return;
  const program = ctx.readYaml([...base, 'program.yml'].join('/'));
  const history = ctx.readYaml([...base, 'history.yml'].join('/'));
  if (!program || !history?.held) return;
  const { calendar } = series;
  const recurrence = Recurrence.from({
    timezone: calendar.timezone,
    rolloverTime: calendar.rollover || MIDNIGHT,
    rules: [{ frequency: calendar.frequency, day: calendar.meeting_day }],
  });

  let previous = {};
  for (const date of Object.keys(history.held).sort()) {
    const facts = program.occurrences?.[date] ?? {};
    if (facts.skipped) continue;
    const entry = history.held[date];
    const plan = heldList(ctx, seriesId, date, entry);
    const { items, participants } = plan ? shown({ program, date, entry, plan }) : { items: [], participants: [] };
    const played = playedOf(items, previous);
    previous = { ...previous, ...played };
    yield { id: OccurrenceId.of(seriesId, date), facts, items, participants, played, recurrence };
  }
}

/** The held record a held date froze, closed at `at` (its closing time unless given). */
export function heldRecordOf({ items, participants, played, recurrence }, occurrence, at = null) {
  const closesAt = at ?? AgendaCalendar.closesAt(recurrence, occurrence.effectiveDate);
  const on = localDateOf(closesAt, recurrence.timezone);
  const snapshot = HeldRecord.from({
    heldAt: closesAt.toISOString(),
    heldOn: on.toString(),
    heldLate: false,
    items: items.map(({ once, ...item }) => item),
    participants,
    played,
  });
  return { at: closesAt, on, snapshot };
}

async function backfillSeries(ctx, seriesId) {
  for await (const held of heldDates(ctx, seriesId)) {
    const { id, facts } = held;
    if ((await ctx.occurrences.get(id)).version > 0) {
      ctx.skip(`${seriesId}/${id.fileStem()}.yml`, 'date_file_exists', { seriesId, date: id.date });
      continue;
    }
    const occurrence = Occurrence.planned(id);
    if (facts.held_on && facts.held_on !== id.date) occurrence.move(LocalDate.parse(facts.held_on));
    const { at, on, snapshot } = heldRecordOf(held, occurrence);
    occurrence.close('held', { at, on, snapshot, backfilled: true });
    await ctx.occurrences.create(occurrence);
  }
}

export default {
  id: '2026-12-15-backfill-closed-occurrences',
  describe: 'Write a closed, held date file for every meeting the held history holds',
  async run(ctx) {
    if (!ctx.occurrences) throw Object.assign(new Error('The occurrence repository is not wired'), { code: 'feature_unavailable' });
    for (const { name, directory } of ctx.list('series')) {
      if (directory && isSeriesId(name)) await backfillSeries(ctx, name);
    }
    return { outcome: 'noop' };
  },
};
