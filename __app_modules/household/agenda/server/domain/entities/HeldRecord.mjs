/**
 * What a held meeting showed, frozen when it closed: the items with their
 * display (an image is a reference, never bytes), the people with theirs, and
 * per item the value it played and the rule cursor it left (H9), so resolving
 * the next date needs only the latest held record. `heldAt` is the instant and
 * `heldOn` the series-local date of the close (S2); `heldLate` marks a close
 * that ran well after the date's rollover, which froze what the meeting would
 * show then rather than what it showed (M3). It names no launch (H1).
 */
import { ValidationError, ParticipantRef } from '../ids.mjs';
import { ItemId } from '../value-objects/ItemId.mjs';
import { LocalDate } from '../value-objects/LocalDate.mjs';

const invalid = (field, value, message = 'Invalid held record') => new ValidationError(message, { code: 'invalid_held_record', field, value });

function instant(value, field) {
  const date = new Date(value);
  if (value === null || value === undefined || !Number.isFinite(date.getTime())) throw invalid(field, value);
  return date;
}

function optionalText(value, field) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid(field, value);
  return value;
}

function item(entry, index) {
  if (!entry || typeof entry !== 'object') throw invalid(`items.${index}`, entry);
  const itemId = ItemId.parse(entry.itemId).toString();
  const title = optionalText(entry.title, `items.${index}.title`) ?? '';
  const plain = { itemId, title };
  for (const key of ['label', 'image']) {
    const value = optionalText(entry[key], `items.${index}.${key}`);
    if (value !== null) plain[key] = value;
  }
  if (entry.value !== undefined && entry.value !== null) plain.value = entry.value;
  return Object.freeze(plain);
}

function participant(entry, index) {
  const ref = ParticipantRef.parse(entry?.ref).toString();
  const display = entry.display ?? null;
  if (display !== null && (typeof display !== 'object' || typeof display.name !== 'string')) throw invalid(`participants.${index}.display`, display);
  return Object.freeze({ ref, display: display ? structuredClone(display) : null });
}

function played(map) {
  if (map === undefined || map === null) return Object.freeze({});
  if (typeof map !== 'object' || Array.isArray(map)) throw invalid('played', map);
  const entries = Object.entries(map).map(([key, value]) => {
    ItemId.parse(key);
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, 'value')) throw invalid(`played.${key}`, value);
    return [key, Object.freeze({ value: value.value, cursor: value.cursor ?? null })];
  });
  return Object.freeze(Object.fromEntries(entries));
}

export class HeldRecord {
  #plain;

  constructor(plain) {
    this.#plain = plain;
    Object.freeze(this);
  }

  /** From the plain form (`toPlain`); throws a ValidationError naming the field. */
  static from(input) {
    if (!input || typeof input !== 'object') throw invalid('held', input);
    if (!Array.isArray(input.items)) throw invalid('items', input.items);
    if (!Array.isArray(input.participants)) throw invalid('participants', input.participants);
    if (typeof (input.heldLate ?? false) !== 'boolean') throw invalid('heldLate', input.heldLate);
    return new HeldRecord({
      heldAt: instant(input.heldAt, 'heldAt'),
      heldOn: LocalDate.parse(input.heldOn),
      heldLate: input.heldLate ?? false,
      items: Object.freeze(input.items.map(item)),
      participants: Object.freeze(input.participants.map(participant)),
      played: played(input.played),
    });
  }

  get heldAt() { return new Date(this.#plain.heldAt); }
  get heldOn() { return this.#plain.heldOn; }
  get heldLate() { return this.#plain.heldLate; }
  get items() { return this.#plain.items; }
  get participants() { return this.#plain.participants; }
  get played() { return this.#plain.played; }

  toPlain() {
    const { heldAt, heldOn, heldLate, items, participants } = this.#plain;
    return {
      heldAt: heldAt.toISOString(),
      heldOn: heldOn.toString(),
      heldLate,
      items: items.map((entry) => ({ ...entry })),
      participants: participants.map((entry) => ({ ref: entry.ref, display: entry.display ? structuredClone(entry.display) : null })),
      played: Object.fromEntries(Object.entries(this.#plain.played).map(([key, value]) => [key, { ...value }])),
    };
  }
}
