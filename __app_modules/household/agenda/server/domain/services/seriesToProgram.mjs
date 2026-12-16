/**
 * The program as the stored series and its occurrences say it (Phase 10): the inverse of
 * programToSeries, so that once the series is the planner's source the
 * program-shaped readers (the planner table, the list writer, the hold) read
 * the series without the program being written. Pure: no I/O, no clock.
 *
 * `projectProgram({legacy, base, series, dates, from, parametersOf})`:
 *   - `legacy`: the v2 series document (title, calendar) the program belongs to;
 *   - `base`: the program as last written (frozen at the planner's cutover);
 *   - `series`: the Series' plain form, the source;
 *   - `dates`: the plain form of each open recurring occurrence on or after `from`;
 *   - `from`: the first date whose facts come from the occurrences (the day
 *     after the last held meeting), or null for every date;
 *   - `parametersOf`: as programToSeries takes it, so a base row's settings
 *     translate as they did when the series was written from it;
 *   - `isMeeting(date)`: whether the series meets on a date (its recurrence).
 *     A date it does not meet on is not the occurrences' business: whatever the
 *     base says of it (a cell, a note, a person's date) is kept, and a date
 *     stored occurrence there (a date the meeting day moved off) is not read.
 *   - `settingsOf({itemType, parameters, settings, keyMap})`: its inverse, the
 *     row settings an item's default parameters are (the item type's; `keyMap`
 *     is people entry id → ref), or null when the type cannot say them.
 *   - `consumerOf(itemType)`: the item type's current `{id, version}` (the
 *     catalog's), or null. A row that gains an item type (a new row, a type
 *     turned on or changed) gets a whole setup: the row item's action, that
 *     version, and settings (`{}`, or its defaults as `settingsOf` writes them).
 *     A type the catalog does not know, or a row with no action, gets no setup
 *     (`setup_not_projected`): the base row's setup is kept when it had one.
 * → `{program, calendar, diagnostics}`.
 *
 * What the series says the base says too is kept byte for byte: a row whose
 * translation is the series item is the base row; a cell, an occurrence or a
 * person whose translation is the date's is the base's. Only what changed is
 * written from the series, field by field. Facts before `from` are the base's
 * (a held date is the closed occurrences' business). What the program shape cannot
 * hold is reported, never thrown. An item with no dates at all is a row with
 * `on: []`, which the program contract accepts. Empty cells (no input) say
 * nothing the series holds and are kept. A person's dates keep the base's
 * order when they are the same dates; the standing people take the series'
 * order in the places standing entries had. Reported:
 *   - `defaults_not_projected`: an item's default parameters changed and its
 *     type cannot write them as settings (`settingsOf`); the row keeps its old
 *     ones (the series is what launches read);
 *   - `rule_not_projected`: a meeting-day rule between the first and the last
 *     is in force on an open date; the program says only the first rule's day
 *     and the last one from its `since`. Once per such rule.
 */
import { ItemId } from '../value-objects/ItemId.mjs';
import { TemplateItem } from '../entities/TemplateItem.mjs';
import { ParticipantRef } from '../ids.mjs';
import { writtenItemAction } from '../programContract.mjs';
import { availabilityOf, programToSeries, ruleOf } from './programToSeries.mjs';

const SETUP_SCHEMA = 'agenda-activity-setup/v1';
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const clone = (value) => (value === undefined ? undefined : structuredClone(value));
const dateOfId = (id) => String(id).split('/').pop();

function personOf(ref) {
  const parsed = ParticipantRef.tryParse(ref);
  if (!parsed) return null;
  const [kind, ...rest] = parsed.toString().split(':');
  return { kind, id: rest.join(':') };
}

function refOfEntry(entry) {
  if (!entry?.person) return null;
  return ParticipantRef.tryParse(`${entry.person.kind}:${entry.person.id}`)?.toString() ?? null;
}

/** A people entry id for a new person, as the planner mints one. */
function newEntryId(person, taken) {
  const fromId = `${person.kind}-${person.id}`;
  if (SAFE_ID.test(fromId) && !taken.has(fromId)) return fromId;
  let n = 2; // literal: the first suffix after the unsuffixed id
  while (taken.has(`${fromId}-${n}`)) n += 1;
  return `${fromId}-${n}`;
}

/** The legacy cell a selection is, written as the planner would (a rule's own mode needs no flag). */
function cellOf(selection, row) {
  const repeats = (row.rule?.kind ?? 'repeat') === 'repeat';
  const plainMode = repeats ? 'once' : 'carry';
  return selection.mode === plainMode ? { input: selection.value } : { input: selection.value, [selection.mode]: true };
}

/** The selection a legacy cell is (programToSeries' reading of it), or null. */
function selectionOfCell(cell, row) {
  if (!cell || cell.input === undefined || cell.input === null || cell.input === '') return null;
  const repeats = (row.rule?.kind ?? 'repeat') === 'repeat';
  let mode = repeats ? 'once' : 'carry';
  if (cell.once) mode = 'once';
  if (cell.carry) mode = 'carry';
  return { value: cell.input, mode };
}

/** The base row patched, field by field, to say what `item` says where `was` (its old translation) differs. */
function patchedRow({ base, item, was, entryIdOf, keyMap, settingsOf, consumerOf, diagnostics, everyFrom = null }) {
  const row = clone(base) ?? {};
  const changed = (key) => !same(was?.[key], item[key]);
  if (!base || changed('title')) row.title = item.title;
  if (!base || changed('label')) {
    if (item.label) row.label = item.label;
    else delete row.label;
  }
  if (!base || changed('target') || changed('action') || changed('options')) {
    const next = {};
    if (item.target !== undefined) next.input = item.target;
    if (item.action !== undefined) next.action = item.action;
    Object.assign(next, item.options ?? {});
    row.item = next;
  }
  if (!base || changed('rule')) row.rule = ruleOf(item.rule);
  if (!base || changed('availability')) {
    for (const key of ['span', 'on', 'off', 'off_from']) delete row[key];
    const availability = item.availability ?? {};
    if (availability.span) row.span = { from: availability.span.from, until: availability.span.until ?? null };
    if (availability.on?.length) row.on = [...availability.on];
    else if (!availability.span && Array.isArray(availability.on)) row.on = [];
    else if (!availability.span) {
      // On every date (no span, no `on` list): a span from the first open date says the same of every date the
      // planner and the TV read. With no open date to start from it cannot be said, and is reported.
      if (everyFrom) row.span = { from: everyFrom, until: null };
      else {
        diagnostics.push({ code: 'availability_not_projected', rowId: null, itemId: item.id });
        row.on = [];
      }
    }
    if (availability.off?.length) row.off = [...availability.off];
    if (availability.offFrom) row.off_from = availability.offFrom;
  }
  if (!base || changed('itemType') || changed('audience')) {
    if (!item.itemType) {
      delete row.setup;
    } else {
      const consumer = row.setup?.consumer?.id === item.itemType ? null : (typeof consumerOf === 'function' ? consumerOf(item.itemType) : null);
      const action = writtenItemAction(row.item);
      if (row.setup?.consumer?.id !== item.itemType && (!consumer || !action)) {
        // Not a setup the program can hold: the row keeps what it had (a base row's setup), never a broken one.
        diagnostics.push({ code: 'setup_not_projected', rowId: null, itemId: item.id, itemType: item.itemType });
        if (base?.setup) row.setup = clone(base.setup);
        else delete row.setup;
        return withSettings({ row, item, base, changed, settingsOf, keyMap, diagnostics });
      }
      const setup = consumer
        ? { schema: SETUP_SCHEMA, action, participants: { mode: 'plan' }, consumer: { id: consumer.id, version: consumer.version }, settings: {} }
        : clone(row.setup);
      const only = item.audience?.only;
      if (only) {
        setup.participants = { mode: 'explicit', ids: only.map(entryIdOf).filter(Boolean) };
      } else if (setup.participants?.mode === 'explicit') {
        setup.participants = { mode: 'plan' };
      }
      row.setup = setup;
    }
  }
  return withSettings({ row, item, base, changed, settingsOf, keyMap, diagnostics });
}

/** Settings: the item type writes the defaults as the row's settings, over what the row had. */
function withSettings({ row, item, base, changed, settingsOf, keyMap, diagnostics }) {
  const hasDefaults = Object.keys(item.defaults?.item ?? {}).length || Object.keys(item.defaults?.perParticipant ?? {}).length;
  // Defaults cleared (a type change with none to say): the row's settings are empty, whatever the type reads.
  if (row.setup && !hasDefaults && base && changed('defaults')) {
    row.setup = { ...row.setup, settings: {} };
    return row;
  }
  const fresh = row.setup && row.setup !== base?.setup && !same(row.setup?.consumer, base?.setup?.consumer);
  if (row.setup && ((base && changed('defaults')) || ((!base || fresh) && hasDefaults))) {
    const settings = typeof settingsOf === 'function'
      ? settingsOf({ itemType: row.setup.consumer, parameters: item.defaults, settings: row.setup.settings ?? {}, keyMap })
      : null;
    if (settings) row.setup = { ...row.setup, settings };
    else diagnostics.push({ code: 'defaults_not_projected', rowId: null, itemId: item.id });
  }
  return row;
}

/**
 * Each slug's row id: the base row it is aliased from, or a row of its own id.
 * Over an empty base (the series is the only source) the first alias is the
 * row id, so a migrated item keeps the id its lists have always carried.
 */
function rowIds(series, base) {
  const ids = new Map();
  const baseless = !Object.keys(base.rows ?? {}).length;
  for (const [rowId, slug] of Object.entries(series.itemAliases ?? {})) {
    if ((baseless || base.rows?.[rowId]) && !ids.has(slug)) ids.set(slug, rowId);
  }
  for (const item of series.items ?? []) {
    if (!ids.has(item.id)) ids.set(item.id, item.id);
  }
  return ids;
}

/** `list`, or the base's own list when it holds the same dates (its order kept). */
function sameDates(list, baseList) {
  if (!list || !Array.isArray(baseList)) return list;
  return same([...new Set(baseList)].sort(), list) && new Set(baseList).size === baseList.length ? [...baseList] : list;
}

function projectPeople({ base, series, dates, kept }) {
  const people = (base.people ?? []).map((entry) => clone(entry));
  const taken = new Set(people.map((entry) => entry.id));
  const byRef = new Map();
  for (const entry of people) {
    const ref = refOfEntry(entry);
    if (ref && !byRef.has(ref)) byRef.set(ref, entry);
  }
  const standing = new Set(series.standing ?? []);
  const away = new Map();
  const added = new Map();
  for (const date of dates) {
    for (const ref of date.presence?.away ?? []) away.set(ref, [...(away.get(ref) ?? []), dateOfId(date.id)]);
    for (const ref of date.presence?.added ?? []) added.set(ref, [...(added.get(ref) ?? []), dateOfId(date.id)]);
  }
  const keepPast = (list) => (list ?? []).filter(kept);
  const listed = (list) => (list.length ? [...new Set(list)].sort() : null);
  const out = [];
  const seen = new Set();
  const place = (entry) => { out.push(entry); seen.add(entry); };
  for (const entry of people) {
    const ref = refOfEntry(entry);
    if (!ref) { place(entry); continue; }
    if (standing.has(ref)) {
      delete entry.on;
      const list = sameDates(listed([...keepPast(entry.away), ...(away.get(ref) ?? [])]), entry.away);
      if (list) entry.away = list;
      else delete entry.away;
      place(entry);
      continue;
    }
    const list = sameDates(listed([...keepPast(entry.on), ...(added.get(ref) ?? [])]), entry.on);
    if (!list) continue;
    delete entry.away;
    entry.on = list;
    place(entry);
  }
  const fresh = (ref, extra) => {
    const person = personOf(ref);
    if (!person) return;
    const id = newEntryId(person, taken);
    taken.add(id);
    const entry = { id, person, ...extra };
    byRef.set(ref, entry);
    place(entry);
  };
  for (const ref of series.standing ?? []) {
    if (out.some((entry) => refOfEntry(entry) === ref)) continue;
    const list = listed(away.get(ref) ?? []);
    fresh(ref, list ? { away: list } : {});
  }
  for (const [ref, list] of added) {
    if (standing.has(ref) || out.some((entry) => refOfEntry(entry) === ref)) continue;
    fresh(ref, { on: listed(list) });
  }
  // The standing people in the series' order, in the places standing entries hold.
  const order = series.standing ?? [];
  const slots = out.map((entry, index) => (standing.has(refOfEntry(entry)) && !entry.on ? index : -1)).filter((index) => index >= 0);
  const ranked = slots.map((index) => out[index]).sort((a, b) => order.indexOf(refOfEntry(a)) - order.indexOf(refOfEntry(b)));
  slots.forEach((index, n) => { out[index] = ranked[n]; });
  const entryIdOf = (ref) => out.find((entry) => refOfEntry(entry) === ref)?.id ?? null;
  return { people: out, entryIdOf };
}

function projectCalendar({ legacy, series, diagnostics, from }) {
  const calendar = { ...legacy.calendar };
  const rules = series.recurrence?.rules ?? [];
  const last = rules.at(-1);
  if (!last) return { calendar, meetingDay: null };
  // The program says the first rule's day (its calendar) and the last one from its since: a rule between them is
  // lost only when it is in force on an open date (from `from` on). One diagnostic per such rule.
  for (let index = 1; index < rules.length - 1; index += 1) {
    const rule = rules[index];
    const until = rules[index + 1].since;
    if (!rule.since || !until || until <= rule.since || (from && until <= from)) continue;
    diagnostics.push({ code: 'rule_not_projected', day: rule.day, since: rule.since });
  }
  if (last.day === calendar.meeting_day && (last.since ?? undefined) === (calendar.since ?? undefined)) return { calendar, meetingDay: null };
  calendar.meeting_day = last.day;
  if (last.since) calendar.since = last.since;
  else delete calendar.since;
  return { calendar, meetingDay: { day: last.day, since: last.since ?? null } };
}

export function projectProgram({ legacy, base, series, dates = [], from = null, parametersOf = null, settingsOf = null, consumerOf = null, isMeeting = () => true }) {
  const diagnostics = [];
  // A date the occurrences govern: open (from `from` on) and a meeting; any other date is the base's.
  const counts = (date) => (!from || date >= from) && isMeeting(date);
  const kept = (date) => !counts(date);
  const ids = rowIds(series, base);
  // The base as the series was written from it, under the slugs the series gave its rows.
  const keep = Object.fromEntries([...ids].filter(([, rowId]) => base.rows?.[rowId]).map(([slug, rowId]) => [rowId, slug]));
  const was = programToSeries({ series: legacy, program: base, from, parametersOf, keep });
  // Both sides in the item's own plain form, so an absent default reads as the item writes it.
  const normal = (item) => { try { return TemplateItem.from(item).toPlain(); } catch { return item; } };
  const wasItems = new Map(was.series.items.map((item) => [item.id, normal(item)]));
  const openDates = dates.filter((date) => counts(dateOfId(date.id)));
  // Where an item on every date starts, as a program row: the first open date, else (no history, no occurrences)
  // the earliest date a base row or a series item starts on; every date a reader asks of is on or after it.
  const baseStarts = Object.values(base.rows ?? {}).flatMap((row) => [row.span?.from, ...(row.on ?? [])]).filter(Boolean);
  const itemStarts = (series.items ?? []).flatMap((item) => [item.availability?.span?.from, ...(item.availability?.on ?? [])]).filter(Boolean);
  const everyFrom = from ?? [...openDates.map((date) => dateOfId(date.id)), ...baseStarts, ...itemStarts].sort()[0] ?? null;

  const { people, entryIdOf } = projectPeople({ base, series, dates: openDates, kept });
  const keyMap = Object.fromEntries(people.map((entry) => [entry.id, refOfEntry(entry)]).filter(([, ref]) => ref));

  // Rows: the series' items, the base row wherever the item is what the base said.
  const rows = {};
  for (const given of series.items ?? []) {
    const item = normal(given);
    const rowId = ids.get(item.id);
    const baseRow = base.rows?.[rowId] ?? null;
    const before = wasItems.get(item.id) ?? null;
    const row = baseRow && same(before, item)
      ? clone(baseRow)
      : patchedRow({ base: baseRow, item, was: before, entryIdOf, keyMap, settingsOf, consumerOf, diagnostics, everyFrom });
    if (row.cells) {
      // An empty cell says nothing a stored occurrence holds: it stays.
      for (const [date, cell] of Object.entries(row.cells)) if (counts(date) && selectionOfCell(cell, row)) delete row.cells[date];
    }
    rows[rowId] = row;
  }
  // A base row the series never listed (no span, no dates) stays as it was.
  const neverListed = new Set(was.diagnostics.filter((entry) => entry.code === 'row_never_listed').map((entry) => entry.rowId));
  for (const rowId of neverListed) if (base.rows?.[rowId] && !rows[rowId]) rows[rowId] = clone(base.rows[rowId]);

  // Cells: each date's selections; the base cell wherever it says the same.
  for (const date of openDates) {
    const day = dateOfId(date.id);
    for (const [slug, change] of Object.entries(date.itemChanges ?? {})) {
      if (!change?.selection) continue;
      const rowId = ids.get(ItemId.series(slug).toString()) ?? null;
      const row = rowId ? rows[rowId] : null;
      if (!row) continue;
      const baseCell = base.rows?.[rowId]?.cells?.[day];
      const cell = baseCell && same(selectionOfCell(baseCell, base.rows[rowId]), change.selection) && same(base.rows[rowId].rule, row.rule)
        ? clone(baseCell)
        : cellOf(change.selection, row);
      row.cells = { ...(row.cells ?? {}), [day]: cell };
    }
  }
  for (const row of Object.values(rows)) {
    if (row.cells) row.cells = Object.fromEntries(Object.entries(row.cells).sort(([a], [b]) => a.localeCompare(b)));
    if (row.cells && !Object.keys(row.cells).length) delete row.cells;
  }

  // Sections: the series' order; a never-listed base row keeps its place after the row it followed.
  const baseSections = new Map((base.sections ?? []).map((section) => [section.uid, section]));
  const sections = (series.sections ?? []).map((section) => {
    const own = baseSections.get(section.id);
    const listed = section.items.map((slug) => ids.get(slug));
    for (const rowId of own?.rows ?? []) {
      if (!neverListed.has(rowId) || listed.includes(rowId)) continue;
      const index = own.rows.indexOf(rowId);
      const before = own.rows.slice(0, index).reverse().find((other) => listed.includes(other));
      listed.splice(before ? listed.indexOf(before) + 1 : 0, 0, rowId);
    }
    const plain = own ? clone(own) : { uid: section.id };
    plain.rows = listed;
    if (section.title) plain.title = section.title;
    else delete plain.title;
    return plain;
  });

  // Occurrences: the base's before `from`; each stored occurrence's skip, move and note from it on.
  const occurrences = {};
  for (const [date, entry] of Object.entries(base.occurrences ?? {})) if (!counts(date)) occurrences[date] = clone(entry);
  for (const date of openDates) {
    const day = dateOfId(date.id);
    const entry = {};
    if (date.status === 'skipped') entry.skipped = true;
    if (date.movedTo && date.movedTo !== day) entry.held_on = date.movedTo;
    if (typeof date.note === 'string' && date.note) entry.note = date.note;
    if (!Object.keys(entry).length) continue;
    const old = base.occurrences?.[day];
    const translated = (value) => ({ skipped: value?.skipped === true, held_on: value?.held_on && value.held_on !== day ? value.held_on : null, note: value?.note || null });
    occurrences[day] = old && same(translated(old), translated(entry)) ? clone(old) : entry;
  }

  const { calendar, meetingDay } = projectCalendar({ legacy, series, diagnostics, from });
  // Rows in the base's key order, new ones after.
  const ordered = {};
  for (const rowId of Object.keys(base.rows ?? {})) if (rows[rowId]) ordered[rowId] = rows[rowId];
  for (const [rowId, row] of Object.entries(rows)) if (!ordered[rowId]) ordered[rowId] = row;
  const program = { ...clone(base), people, sections, rows: ordered };
  if (Object.keys(occurrences).length) program.occurrences = Object.fromEntries(Object.entries(occurrences).sort(([a], [b]) => a.localeCompare(b)));
  else if (base.occurrences) program.occurrences = {};
  else delete program.occurrences;
  if (meetingDay) program.meeting_day = meetingDay;
  if (!people.length && !base.people) delete program.people;
  for (const entry of diagnostics) if (entry.itemId && entry.rowId === null) entry.rowId = ids.get(entry.itemId) ?? null;
  return { program, calendar, diagnostics };
}
