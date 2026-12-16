/**
 * A series: what every meeting carries unless a date changes it (the
 * template), and when it meets. One aggregate with a `version`; the repository
 * saves with it as the expected version (C4).
 *
 * `{id, title, label?, status, image?, recurrence, sections[], items[TemplateItem],
 *  standing[ParticipantRef], itemAliases, resumeAcrossOccurrences, displayStart?, options?}`.
 *
 * `options` are the list-wide play options every meeting's list carries (how a
 * screen plays it: `resume`, `seconds`, `fixed_order`); scalars only.
 *
 * Every series item sits in exactly one section. Item ids are series-scope
 * slugs minted here from the title (O2); a retitle keeps the id, and a rename
 * leaves the old id in `itemAliases` so journal entries and date changes that
 * name it still find it (M1). A recurrence with no rules is a series of
 * one-off meetings (O7).
 *
 * Commands go through `apply(command, ctx)` and return the command as applied,
 * its inverse and the fragment it touched, as Occurrence does (O9, Y3).
 */
import { ParticipantRef, ValidationError } from '../ids.mjs';
import { ItemId } from '../value-objects/ItemId.mjs';
import { LocalDate } from '../value-objects/LocalDate.mjs';
import { Placement } from '../value-objects/Placement.mjs';
import { ParameterSet } from '../value-objects/ParameterSet.mjs';
import { Recurrence } from '../value-objects/Recurrence.mjs';
import { Section } from '../value-objects/Section.mjs';
import { TemplateItem } from './TemplateItem.mjs';

const STATUSES = new Set(['active', 'archived']);
const DISPLAY_START = /^([01]\d|2[0-3]):([0-5]\d)$/;

const invalid = (field, value, message = 'Invalid series') => new ValidationError(message, { code: 'invalid_series', field, value });
const invalidCommand = (field, value, message = 'Invalid command') => new ValidationError(message, { code: 'invalid_command', field, value });

function refText(ref, field) {
  const parsed = ref instanceof ParticipantRef ? ref : ParticipantRef.tryParse(ref);
  if (!parsed) throw invalid(field, ref);
  return parsed.toString();
}

/** List-wide play options: a plain object of scalars (the old program's `metadata`). */
function optionsOf(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('options', value);
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== null && !['string', 'number', 'boolean'].includes(typeof entry)) throw invalid(`options.${key}`, entry);
  }
  return { ...value };
}

function optionalText(value, field) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid(field, value);
  return value;
}

export class Series {
  #id;
  #version;
  #fields;
  #recurrence;
  #sections;
  #items;
  #standing;
  #itemAliases;

  constructor({ id, version, fields, recurrence, sections, items, standing, itemAliases }) {
    this.#id = id;
    this.#version = version;
    this.#fields = fields;
    this.#recurrence = recurrence;
    this.#sections = sections;
    this.#items = items;
    this.#standing = standing;
    this.#itemAliases = itemAliases;
  }

  /** From the plain form; `version` is what the repository read it at. */
  static fromPlain(plain, { version = 0 } = {}) {
    if (!plain || typeof plain !== 'object') throw invalid('series', plain);
    if (typeof plain.id !== 'string' || !plain.id) throw invalid('id', plain.id);
    if (typeof plain.title !== 'string' || !plain.title.trim()) throw invalid('title', plain.title);
    const status = plain.status ?? 'active';
    if (!STATUSES.has(status)) throw invalid('status', plain.status);
    const displayStart = optionalText(plain.displayStart, 'displayStart');
    if (displayStart !== null && !DISPLAY_START.test(displayStart)) throw invalid('displayStart', displayStart);
    if (!Number.isInteger(version) || version < 0) throw invalid('version', version);
    const items = new Map();
    for (const entry of plain.items ?? []) {
      const item = TemplateItem.from(entry);
      if (items.has(item.id.toString())) throw invalid('items', item.id.toString(), 'An item is defined twice');
      items.set(item.id.toString(), item);
    }
    const sections = (plain.sections ?? []).map((section) => Section.from(section));
    if (new Set(sections.map((section) => section.id)).size !== sections.length) throw invalid('sections', sections.map((section) => section.id), 'A section is defined twice');
    const placed = sections.flatMap((section) => section.items.map(String));
    if (new Set(placed).size !== placed.length) throw invalid('sections', placed, 'An item is in two sections');
    for (const itemId of placed) if (!items.has(itemId)) throw invalid('sections', itemId, 'A section lists a missing item');
    for (const itemId of items.keys()) if (!placed.includes(itemId)) throw invalid('items', itemId, 'An item is in no section');
    const itemAliases = {};
    for (const [from, to] of Object.entries(plain.itemAliases ?? {})) {
      itemAliases[ItemId.series(from).toString()] = ItemId.series(to).toString();
    }
    return new Series({
      id: plain.id,
      version,
      fields: {
        title: plain.title,
        label: optionalText(plain.label, 'label'),
        status,
        image: optionalText(plain.image, 'image'),
        resumeAcrossOccurrences: plain.resumeAcrossOccurrences === true,
        displayStart,
        options: optionsOf(plain.options),
      },
      recurrence: Recurrence.from(plain.recurrence),
      sections,
      items,
      standing: [...new Set((plain.standing ?? []).map((ref) => refText(ref, 'standing')))],
      itemAliases,
    });
  }

  get id() { return this.#id; }
  get version() { return this.#version; }
  get title() { return this.#fields.title; }
  get label() { return this.#fields.label; }
  get status() { return this.#fields.status; }
  get image() { return this.#fields.image; }
  get resumeAcrossOccurrences() { return this.#fields.resumeAcrossOccurrences; }
  get displayStart() { return this.#fields.displayStart; }
  /** The list-wide play options, `{}` when it has none. */
  get options() { return { ...this.#fields.options }; }
  get recurrence() { return this.#recurrence; }
  get sections() { return [...this.#sections]; }
  get standing() { return [...this.#standing]; }
  get itemAliases() { return { ...this.#itemAliases }; }
  /** Every series item, in section order. */
  get items() { return this.#sections.flatMap((section) => section.items.map((id) => this.#items.get(id.toString()))); }

  /** The item with this id (aliases not followed), or null. */
  item(itemId) { return this.#items.get(String(itemId)) ?? null; }

  /** The id an item is known by now: follows `itemAliases`. */
  canonicalItemId(itemId) {
    let current = String(itemId);
    const seen = new Set();
    while (Object.hasOwn(this.#itemAliases, current) && !seen.has(current)) {
      seen.add(current);
      current = this.#itemAliases[current];
    }
    return current;
  }

  /** `{section, after}` of an item: the section it sits in and the item before it (or `start`). */
  positionOf(itemId) {
    const key = String(itemId);
    for (const section of this.#sections) {
      const index = section.items.findIndex((id) => id.toString() === key);
      if (index >= 0) return { section: section.id, after: index === 0 ? 'start' : section.items[index - 1].toString() };
    }
    return null;
  }

  /** A new series-scope id for a title, never one in use or kept as an alias. */
  mintItemId(title) {
    return ItemId.mint('series', title, new Set([...this.#items.keys(), ...Object.keys(this.#itemAliases)]));
  }

  /** Apply one command; see Occurrence.apply for the result shape. `ctx` is `{opId, today}`. */
  apply(command, ctx = {}) {
    const handler = COMMANDS[command?.type];
    if (!handler) throw invalidCommand('type', command?.type, 'Unknown command');
    return handler.call(this, command, ctx);
  }

  /** The plain value of one fragment: `recurrence`, `item:<id>`, `section:<id>`, `standing`. */
  fragment(key) {
    if (key === 'recurrence') return this.#recurrence.toPlain();
    if (key === 'standing') return [...this.#standing];
    if (key.startsWith('item:')) return this.#items.get(key.slice('item:'.length))?.toPlain() ?? null;
    if (key.startsWith('section:')) return this.#sections.find((section) => section.id === key.slice('section:'.length))?.toPlain() ?? null;
    return null;
  }

  #existingItem(itemId) {
    const key = String(itemId);
    const item = this.#items.get(key);
    if (!item) throw invalidCommand('itemId', key, 'The series has no such item');
    return item;
  }

  #sectionIndex(sectionId) {
    if (sectionId === null || sectionId === undefined) {
      if (!this.#sections.length) throw invalidCommand('placement.section', sectionId, 'The series has no section to put it in');
      return this.#sections.length - 1;
    }
    const index = this.#sections.findIndex((section) => section.id === sectionId);
    if (index < 0) throw invalidCommand('placement.section', sectionId, 'The series has no such section');
    return index;
  }

  /** Puts `itemId` at `placement` (it must not be in a section). */
  #insert(itemId, placement) {
    const where = Placement.from(placement ?? {});
    const index = this.#sectionIndex(where.section);
    const items = [...this.#sections[index].items];
    let at = items.length;
    if (where.after === 'start') at = 0;
    else if (where.after !== 'end') {
      const anchor = items.findIndex((id) => id.toString() === where.after.toString());
      if (anchor < 0) throw invalidCommand('placement.after', where.after.toString(), 'The section has no such item');
      at = anchor + 1;
    }
    items.splice(at, 0, ItemId.parse(String(itemId)));
    this.#sections[index] = this.#sections[index].with({ items });
  }

  #detach(itemId) {
    const key = String(itemId);
    this.#sections = this.#sections.map((section) => section.with({ items: section.items.filter((id) => id.toString() !== key) }));
  }

  toPlain() {
    const { title, label, status, image, resumeAcrossOccurrences, displayStart, options } = this.#fields;
    return {
      id: this.#id,
      title,
      ...(label !== null ? { label } : {}),
      status,
      ...(image !== null ? { image } : {}),
      recurrence: this.#recurrence.toPlain(),
      sections: this.#sections.map((section) => section.toPlain()),
      items: this.items.map((item) => item.toPlain()),
      standing: [...this.#standing],
      ...(Object.keys(this.#itemAliases).length ? { itemAliases: { ...this.#itemAliases } } : {}),
      ...(resumeAcrossOccurrences ? { resumeAcrossOccurrences } : {}),
      ...(displayStart !== null ? { displayStart } : {}),
      ...(Object.keys(options).length ? { options: { ...options } } : {}),
    };
  }

  /* ---------- command handlers (called with `this` the series) ---------- */

  static handlers() {
    return {
      changeRecurrence(command, ctx) {
        const previous = this.#recurrence.toPlain();
        this.#recurrence = this.#recurrence.withRule(command.rule, LocalDate.from(command.since), ctx.today);
        return { command: { type: 'changeRecurrence', rule: { frequency: command.rule?.frequency, day: command.rule?.day }, since: String(command.since) }, inverse: { type: 'restoreRecurrence', recurrence: previous }, fragment: 'recurrence', result: {} };
      },
      restoreRecurrence(command, ctx) {
        const previous = this.#recurrence.toPlain();
        this.#recurrence = this.#recurrence.restore(command.recurrence, ctx.today);
        return { command, inverse: { type: 'restoreRecurrence', recurrence: previous }, fragment: 'recurrence', result: {} };
      },
      addItem(command) {
        const input = command.item;
        if (!input || typeof input !== 'object') throw invalidCommand('item', input);
        const id = input.id ? ItemId.series(String(input.id)) : this.mintItemId(input.title);
        const key = id.toString();
        if (this.#items.has(key)) throw invalidCommand('item.id', key, 'The series already has that item');
        const item = TemplateItem.from({ ...input, id });
        const placement = Placement.from(command.placement ?? {}).toPlain();
        this.#insert(key, placement);
        this.#items.set(key, item);
        return { command: { type: 'addItem', item: item.toPlain(), placement }, inverse: { type: 'removeItem', itemId: key }, fragment: `item:${key}`, result: { itemId: key } };
      },
      removeItem(command) {
        const item = this.#existingItem(command.itemId);
        const key = item.id.toString();
        const placement = this.positionOf(key);
        this.#detach(key);
        this.#items.delete(key);
        return { command: { type: 'removeItem', itemId: key }, inverse: { type: 'addItem', item: item.toPlain(), placement }, fragment: `item:${key}`, result: {} };
      },
      changeItem(command) {
        const item = this.#existingItem(command.itemId);
        const change = command.change ?? {};
        const keys = Object.keys(change);
        this.#items.set(item.id.toString(), item.with(change));
        return { command, inverse: { type: 'changeItem', itemId: item.id.toString(), change: item.pick(keys) }, fragment: `item:${item.id}`, result: {} };
      },
      setDefaults(command) {
        const item = this.#existingItem(command.itemId);
        const defaults = item.defaults.merge(ParameterSet.from({ item: command.parameters?.item, perParticipant: command.parameters?.perParticipant }));
        this.#items.set(item.id.toString(), item.with({ defaults }));
        return { command, inverse: { type: 'changeItem', itemId: item.id.toString(), change: { defaults: item.defaults.toPlain() } }, fragment: `item:${item.id}`, result: {} };
      },
      renameItem(command) {
        const item = this.#existingItem(command.itemId);
        const from = item.id.toString();
        const to = ItemId.series(String(command.slug)).toString();
        if (this.#items.has(to)) throw invalidCommand('slug', to, 'The series already has that item');
        const previousAliases = { ...this.#itemAliases };
        const position = this.positionOf(from);
        this.#detach(from);
        this.#items.delete(from);
        this.#items.set(to, item.renamed(to));
        this.#insert(to, position);
        if (command.aliases) {
          this.#itemAliases = Object.fromEntries(Object.entries(command.aliases).map(([a, b]) => [ItemId.series(a).toString(), ItemId.series(b).toString()]));
        } else {
          const aliases = {};
          for (const [a, b] of Object.entries(this.#itemAliases)) if (a !== to) aliases[a] = b === from ? to : b;
          aliases[from] = to;
          this.#itemAliases = aliases;
        }
        return { command: { type: 'renameItem', itemId: from, slug: to, ...(command.aliases ? { aliases: command.aliases } : {}) }, inverse: { type: 'renameItem', itemId: to, slug: from, aliases: previousAliases }, fragment: `item:${to}`, result: { itemId: to } };
      },
      moveItem(command) {
        const item = this.#existingItem(command.itemId);
        const key = item.id.toString();
        const previous = this.positionOf(key);
        this.#detach(key);
        this.#insert(key, command.placement ?? {});
        return { command, inverse: { type: 'moveItem', itemId: key, placement: previous }, fragment: `item:${key}`, result: {} };
      },
      addSection(command) {
        const input = command.section ?? {};
        const taken = new Set(this.#sections.map((section) => section.id));
        const id = input.id ?? ItemId.mint('series', input.title, taken).toString();
        if (taken.has(id)) throw invalidCommand('section.id', id, 'The series already has that section');
        const section = Section.from({ id, title: input.title, items: [] });
        const index = Number.isInteger(command.index) ? Math.min(Math.max(command.index, 0), this.#sections.length) : this.#sections.length;
        this.#sections.splice(index, 0, section);
        return { command: { type: 'addSection', section: { id, title: section.title }, index }, inverse: { type: 'removeSection', sectionId: id }, fragment: `section:${id}`, result: { sectionId: id } };
      },
      removeSection(command) {
        const index = this.#sectionIndex(command.sectionId);
        const section = this.#sections[index];
        if (section.items.length) {
          throw new ValidationError('Move or remove its items first', { code: 'section_not_empty', field: 'sectionId', value: section.id });
        }
        this.#sections.splice(index, 1);
        return { command, inverse: { type: 'addSection', section: { id: section.id, title: section.title }, index }, fragment: `section:${section.id}`, result: {} };
      },
      renameSection(command) {
        const index = this.#sectionIndex(command.sectionId);
        const previous = this.#sections[index].title;
        this.#sections[index] = this.#sections[index].with({ title: command.title });
        return { command, inverse: { type: 'renameSection', sectionId: this.#sections[index].id, title: previous }, fragment: `section:${this.#sections[index].id}`, result: {} };
      },
      addStanding(command) {
        const ref = refText(command.ref, 'ref');
        if (this.#standing.includes(ref)) return { command, inverse: { type: 'addStanding', ref }, fragment: 'standing', result: {} };
        const index = Number.isInteger(command.index) ? Math.min(Math.max(command.index, 0), this.#standing.length) : this.#standing.length;
        this.#standing.splice(index, 0, ref);
        return { command: { type: 'addStanding', ref, index }, inverse: { type: 'removeStanding', ref }, fragment: 'standing', result: {} };
      },
      removeStanding(command) {
        const ref = refText(command.ref, 'ref');
        const index = this.#standing.indexOf(ref);
        if (index < 0) return { command, inverse: { type: 'removeStanding', ref }, fragment: 'standing', result: {} };
        this.#standing.splice(index, 1);
        return { command: { type: 'removeStanding', ref }, inverse: { type: 'addStanding', ref, index }, fragment: 'standing', result: {} };
      },
    };
  }
}

const COMMANDS = Object.freeze(Series.handlers());
