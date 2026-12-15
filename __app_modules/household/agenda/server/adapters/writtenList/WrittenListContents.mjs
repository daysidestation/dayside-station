/**
 * IOccurrenceContents and IItemPresentation over the written lists (interim,
 * until OccurrenceResolver of Phase 7). What a date showed is its written
 * list once the legacy job has held it, so the closed occurrence freezes
 * exactly what the held list froze (the dual write); before that it waits
 * (null). A `once` value is read from the program's cell for the date. Only
 * named people are frozen; a nameless seat has no participant reference.
 * A bonus meeting (`extra`, Phase 9) is never held by the legacy job: what it
 * showed is its own written list as it stands (`occ-<date>[-<n>]`), and no
 * program cell is its.
 */
import { ItemId } from '../../domain/value-objects/ItemId.mjs';
import { ParticipantRef } from '../../domain/ids.mjs';

const HELD = 'held';

function text(value) {
  return typeof value === 'string' && value ? value : null;
}

export class WrittenListContents {
  constructor({ store }) {
    if (typeof store?.readOccurrence !== 'function' || typeof store?.readProgram !== 'function') throw new Error('Program store required');
    this.store = store;
  }

  async read({ householdId, occurrenceId, extra = false }) {
    // A further meeting on a day is a bonus: only it has its own list.
    if (occurrenceId.sequence && !extra) return null;
    const ids = { householdId, seriesId: occurrenceId.seriesId };
    const date = occurrenceId.date;
    const found = await this.store.readOccurrence({ ...ids, date, sequence: occurrenceId.sequence });
    if (!found?.document || (!extra && found.document.status !== HELD)) return null;
    const plan = found.document;
    const rows = (await this.store.readProgram(ids))?.document?.rows ?? {};
    const items = [];
    for (const item of (plan.list?.sections ?? []).flatMap((section) => section.items ?? [])) {
      const itemId = ItemId.tryParse(item.uid);
      if (!itemId) continue;
      const entry = { itemId: itemId.toString(), title: text(item.title) ?? '' };
      for (const key of ['label', 'image']) {
        if (text(item[key])) entry[key] = item[key];
      }
      if (item.active !== false && item.input !== undefined && item.input !== null) entry.value = item.input;
      entry.once = !extra && rows[item.uid]?.cells?.[date]?.once === true;
      items.push(entry);
    }
    const participants = [];
    for (const entry of plan.participants ?? []) {
      if (!entry?.person) continue;
      const ref = ParticipantRef.tryParse(`${entry.person.kind}:${entry.person.id}`);
      if (ref) participants.push({ ref: ref.toString(), display: entry.display ?? null });
    }
    return { items, participants };
  }
}

/** The display the written list already carries for each item. */
export class WrittenListPresentation {
  async present({ items }) {
    return items.map((item) => {
      const display = { itemId: item.itemId, title: item.title ?? '' };
      if (item.label) display.label = item.label;
      if (item.image) display.image = item.image;
      return display;
    });
  }
}
