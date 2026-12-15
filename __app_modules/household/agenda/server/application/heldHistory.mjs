/**
 * What the held meetings left behind, read from their frozen list files
 * through `history.yml`:
 *
 *   history.held[date] = { plan_id, rows: { <rowId>: <item uid in that file> } }
 *
 * Works for both list schemas: a migrated v1 plan maps rows to its own item
 * uids; a written v2 list uses the row id as the item uid.
 */

function itemsByUid(plan) {
  const items = new Map();
  for (const section of plan?.list?.sections || []) {
    for (const item of section.items || []) {
      items.set(item.uid, item);
    }
  }
  return items;
}

/** A held file broken by hand reads as an empty meeting rather than stopping the series. */
async function readPlanOrNothing({ store, ids, planId }) {
  try {
    return await store.readPlanFile({ ...ids, planId });
  } catch (error) {
    if (error.code !== 'invalid_document') {
      throw error;
    }
    return null;
  }
}

function playedInput(item) {
  if (!item || item.active === false) {
    return undefined;
  }
  return item.input;
}

/**
 * The held state with one more meeting held after the last: what
 * readHeldState would return once `plan` is in history, without reading it again.
 */
export function withHeldMeeting(state, { date, plan, rows, programRows = null }) {
  const byUid = itemsByUid(plan);
  const items = {};
  for (const [rowId, uid] of Object.entries(rows)) {
    if (byUid.has(uid)) {
      items[rowId] = byUid.get(uid);
    }
  }
  const held = { ...state.held };
  const played = { ...(state.played ?? state.held) };
  const history = { ...state.history };
  for (const [rowId, item] of Object.entries(items)) {
    const input = playedInput(item);
    if (input === undefined) {
      continue;
    }
    played[rowId] = input;
    const position = ruleAfter({ rows: programRows, rowId, date, input });
    if (position !== undefined) {
      held[rowId] = position;
    }
    history[rowId] = [input, ...(history[rowId] || [])];
  }
  const columns = [...state.columns, { date, planId: plan.plan_id, plan, items }];
  return { lastHeldDate: date, columns, held, played, history };
}

/**
 * Where a row's rule stands after a held meeting that played `input`: the
 * cursor the date file froze (a closed date, H9), else the input, unless the
 * program marks that date's value `once` (it shows, and moves no rule; the
 * resolver treats an open date the same way). `undefined` moves nothing.
 */
function ruleAfter({ rows, rowId, date, input, cursor }) {
  // A `repeat` row's frozen cursor is its last carried value, not where it stands: it plays its own value.
  const repeats = rows ? (rows[rowId]?.rule?.kind ?? 'repeat') === 'repeat' : false;
  if (cursor !== undefined && cursor !== null && !repeats) {
    return cursor;
  }
  return rows?.[rowId]?.cells?.[date]?.once ? undefined : input;
}

/**
 * Per row, where its rule stands after the last held meeting that moved it
 * (`held`: the input it played there, or its frozen cursor; a `once` value
 * moves nothing), the input it played at the last held meeting it played in
 * (`played`, what the dual-write check compares and `repeats_last` reads), and every input it played,
 * newest first (`history`).
 * `rows`: the program's rows, for their `once` cells; `cursors`: date (a bonus: its occurrence id) → row → cursor.
 */
function playedBy(columns, { rows = null, cursors = null } = {}) {
  const held = {};
  const played = {};
  const history = {};
  for (const column of [...columns].reverse()) {
    for (const [rowId, item] of Object.entries(column.items)) {
      const input = playedInput(item);
      if (input === undefined) {
        continue;
      }
      if (!(rowId in played)) {
        played[rowId] = input;
      }
      if (!(rowId in held)) {
        const position = ruleAfter({ rows, rowId, date: column.date, input, cursor: cursors?.[column.occurrenceId ?? column.date]?.[rowId] });
        if (position !== undefined) {
          held[rowId] = position;
        }
      }
      history[rowId] = history[rowId] || [];
      history[rowId].push(input);
    }
  }
  return { held, played, history };
}

/**
 * @returns {Promise<{
 *   lastHeldDate: string|null,
 *   columns: Array<{ date: string, planId: string, plan: object|null, items: Object<string, object> }>,
 *   held: Object<string, string>,      // row id -> where its rule stands (a `once` value moves nothing)
 *   played: Object<string, string>,    // row id -> input at the last meeting the row played
 *   history: Object<string, string[]>  // row id -> inputs it played, newest first
 * }>}
 */
export async function readHeldState({ store, householdId, seriesId, occurrences = {}, rows = null, before = null }) {
  const ids = { householdId, seriesId };
  const record = await store.readHistory(ids);
  // A skipped meeting was never played, whatever a file says.
  // `before` limits the state to meetings held before a date.
  const dates = Object.keys(record.held)
    .filter((date) => !occurrences[date]?.skipped)
    .filter((date) => before === null || date < before)
    .sort();
  const columns = [];
  for (const date of dates) {
    const entry = record.held[date];
    const plan = await readPlanOrNothing({ store, ids, planId: entry.plan_id });
    const byUid = itemsByUid(plan);
    const items = {};
    for (const [rowId, uid] of Object.entries(entry.rows || {})) {
      if (byUid.has(uid)) {
        items[rowId] = byUid.get(uid);
      }
    }
    columns.push({ date, planId: entry.plan_id, plan, items });
  }

  const lastHeldDate = dates.length ? dates[dates.length - 1] : null;
  return { lastHeldDate, columns, ...playedBy(columns, { rows }) };
}


/**
 * A closed held date's items in the held state's shape: per row (the item id),
 * what it showed, with the value it played as its `input`. An item that played
 * nothing has no `input`, so it moves nothing; whether it shows off or on is
 * the planner's to tell from the program (the file does not keep it).
 */
function closedItems(record) {
  const items = {};
  for (const entry of record?.items ?? []) {
    const item = { uid: entry.itemId, title: entry.title };
    for (const key of ['label', 'image']) {
      if (entry[key]) item[key] = entry[key];
    }
    if (entry.value !== undefined && entry.value !== null) {
      item.input = entry.value;
    }
    items[entry.itemId] = item;
  }
  return items;
}

/**
 * The held state read from the closed date files (Phase 9 held read switch),
 * in readHeldState's shape (each column marked `frozen`): a column per held date (by the date its id names,
 * a date skipped in the program aside, as the legacy state skips it), and the
 * held values and history worked from them in the same way. `lastHeldDate` is
 * the last meeting date (not a bonus) that closed held or lapsed: a lapsed date moves no cursor, so
 * the dates after it resolve from the last held one, never through it.
 * A date file that cannot be read is left out and handed to `onInvalid`.
 * A bonus meeting (an extra, Phase 9) counts as any meeting does, in the order
 * meetings met (a same-day bonus after its day's meeting); its column carries
 * its `occurrenceId` and `bonus: true`, and a program skip never reaches it.
 */
export async function readClosedHeldState({ repository, householdId, seriesId, occurrences = {}, rows = null, before = null, onInvalid = null }) {
  const invalid = [];
  const closed = await repository.listClosed({ householdId, seriesId, invalid });
  if (invalid.length) {
    onInvalid?.(invalid);
  }
  const bonus = (occurrence) => occurrence.origin === 'extra';
  const counted = closed
    .filter((occurrence) => occurrence.status === 'held' || occurrence.status === 'lapsed')
    .filter((occurrence) => bonus(occurrence) || !occurrences[occurrence.id.date]?.skipped)
    .filter((occurrence) => before === null || occurrence.id.date < before)
    .sort((a, b) => a.id.date.localeCompare(b.id.date) || a.id.sequence - b.id.sequence);
  const columns = counted
    .filter((occurrence) => occurrence.status === 'held')
    .map((occurrence) => ({
      date: occurrence.id.date, planId: null, plan: null, frozen: true, items: closedItems(occurrence.held),
      ...(bonus(occurrence) ? { occurrenceId: occurrence.id.toString(), bonus: true, heldOn: occurrence.effectiveDate.toString(), title: occurrence.title ?? null } : {}),
    }));
  // The open meeting dates start after the last closed meeting date: a bonus closes on its own day,
  // which may fall before a moved meeting date still open (held on a later day), so it sets no floor.
  const recurring = counted.filter((occurrence) => !bonus(occurrence));
  const lastHeldDate = recurring.length ? recurring[recurring.length - 1].id.date : null;
  // Keyed as the columns are: a bonus by its occurrence id (it may share its date with that day's meeting).
  const cursors = Object.fromEntries(counted.filter((occurrence) => occurrence.status === 'held')
    .map((occurrence) => [bonus(occurrence) ? occurrence.id.toString() : occurrence.id.date, cursorsOf(occurrence.held)]));
  return { lastHeldDate, columns, ...playedBy(columns, { rows, cursors }) };
}

/** Per item, the rule cursor a held date froze (H9). */
function cursorsOf(record) {
  const played = record?.played ?? {};
  return Object.fromEntries(Object.entries(played).map(([itemId, entry]) => [itemId, entry?.cursor ?? null]));
}

export const HELD_READS = Object.freeze(['legacy', 'closed']);

/**
 * Where held state is read from, by the `held_reads` setting asked on every
 * read (so a data step or the admin action takes effect without a restart):
 * `closed` reads the closed date files, anything else the legacy held history.
 * `read` takes readHeldState's input; `legacy` always reads the legacy history
 * (the dual-write check compares it whichever way reads go).
 */
export class HeldStateReader {
  #reported = new Set();

  constructor({ store, repository = null, heldReads = () => 'legacy', logger = console }) {
    if (!store) throw new Error('HeldStateReader requires the program store');
    Object.assign(this, { store, repository, heldReads, logger });
  }

  /** `legacy` or `closed`; `closed` only with the closed date files wired. */
  mode() {
    return this.repository && this.heldReads() === 'closed' ? 'closed' : 'legacy';
  }

  legacy(input) {
    return readHeldState({ store: this.store, ...input });
  }

  read(input) {
    if (this.mode() !== 'closed') {
      return this.legacy(input);
    }
    return readClosedHeldState({
      repository: this.repository,
      ...input,
      onInvalid: (invalid) => this.report(input.seriesId, invalid),
    });
  }

  /** An unreadable date file, logged once per file and cause. */
  report(seriesId, invalid) {
    for (const entry of invalid) {
      const key = `${entry.occurrenceId}|${entry.code ?? ''}|${entry.message ?? ''}`;
      if (this.#reported.has(key)) continue;
      this.#reported.add(key);
      this.logger.warn?.('agenda.held.closed_unreadable', { seriesId, occurrenceId: entry.occurrenceId, code: entry.code ?? null, message: entry.message ?? null });
    }
  }
}
