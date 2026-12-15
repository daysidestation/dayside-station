/**
 * A titled part of a series' agenda, listing its series items in order (C3).
 * Each series item sits in exactly one section; the Series checks that.
 */
import { ValidationError } from '../ids.mjs';
import { ItemId } from './ItemId.mjs';

const SECTION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const invalid = (field, value, message = 'Invalid section') => new ValidationError(message, { code: 'invalid_section', field, value });

export class Section {
  #id;
  #title;
  #items;

  constructor(id, title, items) {
    this.#id = id;
    this.#title = title;
    this.#items = Object.freeze(items);
    Object.freeze(this);
  }

  static from(input) {
    if (input instanceof Section) return input;
    if (!input || typeof input !== 'object') throw invalid('section', input);
    if (typeof input.id !== 'string' || !SECTION_ID.test(input.id)) throw invalid('section.id', input.id);
    if (typeof input.title !== 'string') throw invalid('section.title', input.title);
    const items = (input.items ?? []).map((item) => (item instanceof ItemId ? item : ItemId.parse(item)));
    if (items.some((item) => item.scope !== 'series')) throw invalid('section.items', input.items, 'A section lists series items only');
    if (new Set(items.map(String)).size !== items.length) throw invalid('section.items', input.items, 'An item is listed twice');
    return new Section(input.id, input.title, items);
  }

  get id() { return this.#id; }
  get title() { return this.#title; }
  get items() { return this.#items; }

  with({ title = this.#title, items = this.#items } = {}) {
    return Section.from({ id: this.#id, title, items });
  }

  toPlain() {
    return { id: this.#id, title: this.#title, items: this.#items.map(String) };
  }
}
