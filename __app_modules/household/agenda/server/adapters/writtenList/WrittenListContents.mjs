/**
 * IOccurrenceContents and IItemPresentation over the lists computed on read
 * (OccurrenceLists): what a date showed is its list as it resolves when the
 * date closes. While a row's content source is failing, inside the date's
 * week, it waits (null) rather than freeze a row that played nothing; after
 * that it closes with the row empty (`agenda.occurrence.held_without_source`).
 * A `once` value is read from the program's cell for the date. Only named
 * people are frozen; a nameless seat has no participant reference. A bonus
 * meeting (`extra`, Phase 9) is its own list (`occ-<date>[-<n>]`), and no
 * program cell is its.
 */
import { ItemId } from '../../domain/value-objects/ItemId.mjs';
import { ParticipantRef } from '../../domain/ids.mjs';

function text(value) {
  return typeof value === 'string' && value ? value : null;
}

export class WrittenListContents {
  constructor({ lists, logger = console }) {
    if (typeof lists?.read !== 'function' || typeof lists?.source !== 'function') throw new Error('The lists are required');
    Object.assign(this, { lists, logger });
  }

  async read({ householdId, occurrenceId, extra = false }) {
    // A further meeting on a day is a bonus: only it has its own list.
    if (occurrenceId.sequence && !extra) return null;
    const ids = { householdId, seriesId: occurrenceId.seriesId };
    const date = occurrenceId.date;
    const found = await this.lists.read({ ...ids, date, sequence: occurrenceId.sequence });
    if (!found?.document || found.waiting) return null;
    if (found.failed.length) {
      this.logger.warn?.('agenda.occurrence.held_without_source', { seriesId: ids.seriesId, date, rowIds: found.failed });
    }
    const plan = found.document;
    const rows = (await this.lists.source(ids))?.program?.rows ?? {};
    const items = [];
    for (const item of (plan.list?.sections ?? []).flatMap((section) => section.items ?? [])) {
      const itemId = ItemId.tryParse(item.uid);
      if (!itemId) continue;
      const entry = { itemId: itemId.toString(), title: text(item.title) ?? '' };
      for (const key of ['label', 'image']) {
        if (text(item[key])) entry[key] = item[key];
      }
      // A list is read through the list codec: what a row plays is its action's content id.
      const value = this.lists.contentIdOf(item);
      if (item.active !== false && value) entry.value = value;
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
