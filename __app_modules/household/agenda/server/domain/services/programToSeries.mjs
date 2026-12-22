/**
 * The one-way translation of a legacy program series (the v2 series document
 * plus its program) into the target model: one Series aggregate and the per-date
 * facts as Occurrences (Phase 8, C3). Pure: no I/O, no clock. Used twice:
 * on every planner and screen read, in memory, for the side-by-side check
 * (`agenda.occurrence.diff`), and by the data step that stores the series.
 *
 * What it absorbs:
 *   - identity: title, status, image; the calendar as a weekly rule with its
 *     `since`, the timezone and the rollover time;
 *   - sections in order, each row as a TemplateItem with a slug minted from
 *     its title (owner decision 8) and the old id kept in `itemAliases`;
 *   - a row's `item`: `input` is the target, `action` the action, every other
 *     scalar field an option (how it plays: picture, player flags);
 *   - `rule` as a SelectionRule; `span`/`off_from`/`on`/`off` as Availability;
 *   - `setup`: the consumer is the item type, an explicit audience becomes
 *     `only` refs, and the settings become the item's default parameters
 *     through `parametersOf` (the item type re-keys and migrates them), stamped
 *     with the item type and its schema version;
 *   - people: those with no one-date list are standing (refs); `away` dates
 *     and one-date lists become each date's presence;
 *   - `occurrences`: skipped, moved (`held_on`) and note;
 *   - cells: a `once` cell is a `once` selection and a `carry` cell a `carry`
 *     one; a plain cell moves a rule along without changing a repeating
 *     item's own value, so it is `carry` for a rule that walks (rotate, next,
 *     pick) and `once` for a `repeat` item (as the legacy resolver plays it).
 *
 * Only dates on or after `from` get per-date facts: a passed date is the
 * closed occurrences' business. A date the meeting-day rule does not name is
 * left out. What cannot be carried is reported in `diagnostics`, never thrown:
 *   row_never_listed, cell_fields_dropped, option_dropped, person_unnamed,
 *   date_not_a_meeting, parameters_unavailable.
 */
import { OccurrenceId } from '../ids.mjs';
import { ParticipantRef } from '../ids.mjs';
import { ItemId } from '../value-objects/ItemId.mjs';
import { Recurrence } from '../value-objects/Recurrence.mjs';

const MIDNIGHT = '00:00';
const CELL_FLAGS = new Set(['once', 'carry']);
const ITEM_FIELDS = new Set(['input', 'action']);
const RULE_FIELDS = ['kind', 'values', 'over', 'value', 'within', 'when_empty', 'recent'];

function isScalar(value) {
  return value === null || ['string', 'boolean'].includes(typeof value) || (typeof value === 'number' && Number.isFinite(value));
}

function refOf(entry) {
  if (!entry?.person) return null;
  return ParticipantRef.tryParse(`${entry.person.kind}:${entry.person.id}`)?.toString() ?? null;
}

/** The recurrence the legacy calendar describes (as WrittenListSchedule reads it). */
export function recurrenceOf(calendar) {
  return Recurrence.from({
    timezone: calendar.timezone,
    rolloverTime: calendar.rollover || MIDNIGHT,
    rules: [{ frequency: calendar.frequency, day: calendar.meeting_day, since: calendar.since ?? null }],
  });
}

export function ruleOf(rule) {
  const plain = {};
  for (const key of RULE_FIELDS) if (rule?.[key] !== undefined) plain[key] = rule[key];
  if (!plain.kind) plain.kind = 'repeat';
  return plain;
}

export function availabilityOf(row) {
  const plain = {};
  if (row.span) plain.span = { from: row.span.from, ...(row.span.until ? { until: row.span.until } : {}) };
  // A row with no span and an empty `on` list is on no date (`{on: []}`), not on every date.
  if (row.on?.length || (!row.span && Array.isArray(row.on))) plain.on = [...row.on];
  if (row.off?.length) plain.off = [...row.off];
  if (row.off_from) plain.offFrom = row.off_from;
  return plain;
}

function optionsOf(item, rowId, diagnostics) {
  const options = {};
  for (const [key, value] of Object.entries(item ?? {})) {
    if (ITEM_FIELDS.has(key)) continue;
    if (!isScalar(value)) {
      diagnostics.push({ code: 'option_dropped', rowId, field: key });
      continue;
    }
    options[key] = value;
  }
  return Object.keys(options).length ? options : null;
}

/**
 * `{series, program, from?, parametersOf?}` → `{series, occurrences, aliases, diagnostics}`:
 *   - `series`: the Series' plain form;
 *   - `occurrences`: date → the plain form of each date with facts, `from` on;
 *   - `aliases`: legacy row id → item slug (as `series.itemAliases`).
 * `series` is the legacy series document with the program's calendar applied.
 * `parametersOf({itemType, settings, keyMap, rowId})` returns the item type's
 * parameters for a row's settings, or null; without it settings are not carried.
 */
export function programToSeries({ series: legacy, program, from = null, parametersOf = null, keep = {} }) {
  const diagnostics = [];
  const seriesId = program.series_id;
  const recurrence = recurrenceOf(legacy.calendar);

  // People: refs by entry id; standing in program order.
  const refByEntry = new Map();
  for (const entry of program.people ?? []) {
    const ref = refOf(entry);
    if (ref) refByEntry.set(entry.id, ref);
    else diagnostics.push({ code: 'person_unnamed', entryId: entry.id });
  }
  const standing = (program.people ?? []).filter((entry) => !entry.on && refByEntry.has(entry.id)).map((entry) => refByEntry.get(entry.id));
  const keyMap = Object.fromEntries(refByEntry);

  // Items: a slug per row from its title, in section order.
  const taken = new Set();
  const aliases = {};
  // Slugs a stored series already gave its rows (`keep`: old row id → slug) stay theirs, even after a rename.
  const kept = new Map(Object.entries(keep ?? {}).filter(([rowId, slug]) => program.rows?.[rowId] && typeof slug === 'string'));
  const reserved = new Set(kept.values());
  const items = [];
  const sections = [];
  for (const section of program.sections ?? []) {
    const listed = [];
    for (const rowId of section.rows ?? []) {
      const row = program.rows?.[rowId];
      if (!row) continue;
      // A row with no dates key never listed; `on: []` is an item unticked on every date (the series planner writes it).
      if (!row.span && !Array.isArray(row.on)) {
        diagnostics.push({ code: 'row_never_listed', rowId });
        continue;
      }
      // Never a slug another row's old id spells, so an alias can only ever name one item.
      const others = Object.keys(program.rows).filter((id) => id !== rowId);
      const keptSlug = kept.get(rowId);
      const slug = keptSlug && !taken.has(keptSlug)
        ? keptSlug
        : ItemId.mint('series', row.title, new Set([...taken, ...others, ...reserved])).toString();
      taken.add(slug);
      if (slug !== rowId) aliases[rowId] = slug;
      const itemType = row.setup?.consumer?.id ?? null;
      const item = {
        id: slug,
        title: row.title,
        ...(row.label ? { label: row.label } : {}),
        ...(row.item?.input !== undefined && row.item?.input !== null ? { target: row.item.input } : {}),
        ...(row.item?.action ? { action: row.item.action } : {}),
        ...(itemType ? { itemType } : {}),
        rule: ruleOf(row.rule),
        availability: availabilityOf(row),
      };
      const options = optionsOf(row.item, rowId, diagnostics);
      if (options) item.options = options;
      if (row.setup?.participants?.mode === 'explicit') {
        item.audience = { only: (row.setup.participants.ids ?? []).filter((id) => refByEntry.has(id)).map((id) => refByEntry.get(id)) };
      }
      if (itemType) {
        let parameters = null;
        if (parametersOf && row.setup.settings) {
          parameters = parametersOf({ itemType: row.setup.consumer, settings: row.setup.settings, keyMap, rowId });
          if (!parameters) diagnostics.push({ code: 'parameters_unavailable', rowId });
        }
        item.defaults = {
          schemaVersion: parameters?.schemaVersion ?? 0,
          item: parameters?.item ?? {},
          perParticipant: parameters?.perParticipant ?? {},
          itemType,
        };
      }
      items.push(item);
      listed.push(slug);
    }
    sections.push({ id: section.uid, title: section.title ?? '', items: listed });
  }

  const seriesPlain = {
    id: seriesId,
    title: legacy.title,
    status: legacy.status ?? 'active',
    ...(legacy.image ? { image: legacy.image } : {}),
    recurrence: recurrence.toPlain(),
    sections,
    items,
    standing,
    ...(Object.keys(aliases).length ? { itemAliases: aliases } : {}),
  };

  // Per-date facts, `from` on.
  const facts = new Map();
  const factOf = (date) => {
    if (!facts.has(date)) facts.set(date, { away: [], added: [], itemChanges: {} });
    return facts.get(date);
  };
  const counts = (date) => !from || date >= from;
  for (const [date, entry] of Object.entries(program.occurrences ?? {})) {
    if (!entry || !counts(date)) continue;
    const fact = factOf(date);
    if (entry.skipped === true) fact.skipped = true;
    if (entry.held_on && entry.held_on !== date) fact.movedTo = entry.held_on;
    if (typeof entry.note === 'string' && entry.note) fact.note = entry.note;
  }
  for (const entry of program.people ?? []) {
    const ref = refByEntry.get(entry.id);
    if (!ref) continue;
    if (entry.on) {
      for (const date of entry.on) if (counts(date)) factOf(date).added.push(ref);
    } else {
      for (const date of entry.away ?? []) if (counts(date)) factOf(date).away.push(ref);
    }
  }
  for (const [rowId, row] of Object.entries(program.rows ?? {})) {
    const slug = aliases[rowId] ?? (taken.has(rowId) ? rowId : null);
    if (!slug) continue;
    const repeats = (row.rule?.kind ?? 'repeat') === 'repeat';
    for (const [date, cell] of Object.entries(row.cells ?? {})) {
      if (!cell || !counts(date)) continue;
      const extra = Object.keys(cell).filter((key) => !CELL_FLAGS.has(key) && key !== 'input');
      if (extra.length) diagnostics.push({ code: 'cell_fields_dropped', rowId, date, fields: extra.sort() });
      if (cell.input === undefined || cell.input === null || cell.input === '') continue;
      let mode = repeats ? 'once' : 'carry';
      if (cell.once) mode = 'once';
      if (cell.carry) mode = 'carry';
      factOf(date).itemChanges[slug] = { selection: { value: cell.input, mode } };
    }
  }

  const occurrences = new Map();
  for (const date of [...facts.keys()].sort()) {
    if (!recurrence.produces(date)) {
      diagnostics.push({ code: 'date_not_a_meeting', date });
      continue;
    }
    const fact = facts.get(date);
    const plain = { id: OccurrenceId.of(seriesId, date).toString(), origin: 'recurring', status: fact.skipped ? 'skipped' : 'planned' };
    if (fact.movedTo) plain.movedTo = fact.movedTo;
    if (fact.note) plain.note = fact.note;
    const away = [...new Set(fact.away)];
    const added = [...new Set(fact.added)];
    if (away.length || added.length) plain.presence = { ...(away.length ? { away } : {}), ...(added.length ? { added } : {}) };
    if (Object.keys(fact.itemChanges).length) plain.itemChanges = fact.itemChanges;
    occurrences.set(date, plain);
  }

  return { series: seriesPlain, occurrences, aliases, diagnostics };
}

// What a stored occurrence holds that comes from the program (rewritten from it) — the rest is the date's own.
const PROGRAM_OWNED = ['status', 'movedTo', 'note', 'presence'];

/**
 * A stored open date (plain) with the program's facts for it laid over
 * (`facts`, a translated date, or null when the program has none): the status
 * (skipped or not), move, note, presence and each item's selection come from
 * the program; the date's own facts (one-off items, hidden items, placements,
 * parameters, title, display start, launch) are kept.
 */
export function mergeProgramFacts(stored, facts) {
  const merged = { ...stored };
  for (const key of PROGRAM_OWNED) delete merged[key];
  merged.status = facts?.status ?? 'planned';
  for (const key of ['movedTo', 'note', 'presence']) if (facts?.[key] !== undefined) merged[key] = facts[key];
  const changes = {};
  for (const [itemId, change] of Object.entries(stored.itemChanges ?? {})) {
    const { selection, ...own } = change;
    if (Object.keys(own).length) changes[itemId] = own;
  }
  for (const [itemId, change] of Object.entries(facts?.itemChanges ?? {})) {
    changes[itemId] = { ...(changes[itemId] ?? {}), selection: change.selection };
  }
  delete merged.itemChanges;
  if (Object.keys(changes).length) merged.itemChanges = Object.fromEntries(Object.entries(changes).sort(([a], [b]) => a.localeCompare(b)));
  // Field order as Occurrence.toPlain writes it.
  const order = ['id', 'origin', 'basis', 'status', 'movedTo', 'title', 'note', 'displayStart', 'presence', 'itemChanges', 'oneOffItems', 'launchedAt', 'closed', 'held'];
  return Object.fromEntries(order.filter((key) => merged[key] !== undefined).map((key) => [key, merged[key]]));
}
