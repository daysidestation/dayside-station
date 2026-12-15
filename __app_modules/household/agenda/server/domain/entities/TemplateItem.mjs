/**
 * An item every meeting of a series carries (when its availability lists the
 * date): `{id, title, label?, target?, action?, itemType?, rule, availability,
 * audience, defaults, options?}`. `target` and `itemType` are optional (H4). Its id is
 * series-scope and stable when it is retitled (O8).
 *
 * `options` is how the item plays, which the agenda carries but never reads:
 * its picture and the player's flags (shuffle, continuous, ...), each a scalar.
 * They are the item fields of a list row other than what it plays and how.
 */
import { ItemId } from '../value-objects/ItemId.mjs';
import { AudienceSelector } from '../value-objects/AudienceSelector.mjs';
import { Availability } from '../value-objects/Availability.mjs';
import { ParameterSet } from '../value-objects/ParameterSet.mjs';
import { SelectionRule } from '../value-objects/SelectionRule.mjs';
import { assertFields, invalidItem, optionalText, title } from './itemFields.mjs';

export const TEMPLATE_ITEM_FIELDS = Object.freeze(['title', 'label', 'target', 'action', 'itemType', 'rule', 'availability', 'audience', 'defaults', 'options']);

/** An options map: scalars only, and never a key the item has its own field for. */
function readOptions(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw invalidItem('item.options', value);
  const out = {};
  for (const key of Object.keys(value).sort()) {
    if (TEMPLATE_ITEM_FIELDS.includes(key) || key === 'id') throw invalidItem(`item.options.${key}`, value[key], 'An option may not repeat an item field');
    const entry = value[key];
    const scalar = entry === null || ['string', 'boolean'].includes(typeof entry) || (typeof entry === 'number' && Number.isFinite(entry));
    if (!scalar) throw invalidItem(`item.options.${key}`, entry, 'An option is a single value');
    out[key] = entry;
  }
  return Object.keys(out).length ? Object.freeze(out) : null;
}

export class TemplateItem {
  #plain;

  constructor(plain) {
    this.#plain = Object.freeze(plain);
    Object.freeze(this);
  }

  static from(input) {
    if (input instanceof TemplateItem) return input;
    if (!input || typeof input !== 'object') throw invalidItem('item', input);
    assertFields(input, ['id', ...TEMPLATE_ITEM_FIELDS], 'item');
    const id = input.id instanceof ItemId ? input.id : ItemId.parse(input.id);
    if (id.scope !== 'series') throw invalidItem('item.id', String(id), 'A series item needs a series-scope id');
    const itemType = optionalText(input.itemType, 'item.itemType');
    return new TemplateItem({
      id,
      title: title(input.title, 'item.title'),
      label: optionalText(input.label, 'item.label'),
      target: optionalText(input.target, 'item.target'),
      action: optionalText(input.action, 'item.action'),
      itemType,
      rule: SelectionRule.from(input.rule),
      availability: Availability.from(input.availability),
      audience: AudienceSelector.from(input.audience),
      defaults: input.defaults ? ParameterSet.from(input.defaults) : ParameterSet.empty({ itemType: itemType ?? undefined }),
      options: readOptions(input.options),
    });
  }

  get id() { return this.#plain.id; }
  get title() { return this.#plain.title; }
  get label() { return this.#plain.label; }
  get target() { return this.#plain.target; }
  get action() { return this.#plain.action; }
  get itemType() { return this.#plain.itemType; }
  get rule() { return this.#plain.rule; }
  get availability() { return this.#plain.availability; }
  get audience() { return this.#plain.audience; }
  get defaults() { return this.#plain.defaults; }
  get options() { return this.#plain.options ? { ...this.#plain.options } : null; }

  /** This item with `patch` applied (whole fields; null clears an optional one). */
  with(patch) {
    assertFields(patch, TEMPLATE_ITEM_FIELDS);
    const plain = this.toPlain();
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      plain[key] = value instanceof Object && typeof value.toPlain === 'function' ? value.toPlain() : value;
    }
    return TemplateItem.from(plain);
  }

  /** The same item under another id (a rename). */
  renamed(id) {
    return TemplateItem.from({ ...this.toPlain(), id });
  }

  pick(keys) {
    const plain = this.toPlain();
    return Object.fromEntries(keys.map((key) => [key, plain[key] ?? null]));
  }

  toPlain() {
    const { id, title: name, label, target, action, itemType, rule, availability, audience, defaults, options } = this.#plain;
    return {
      id: id.toString(),
      title: name,
      ...(label !== null ? { label } : {}),
      ...(target !== null ? { target } : {}),
      ...(action !== null ? { action } : {}),
      ...(itemType !== null ? { itemType } : {}),
      rule: rule.toPlain(),
      availability: availability.toPlain(),
      audience: audience.toPlain(),
      defaults: defaults.toPlain(),
      ...(options ? { options: { ...options } } : {}),
    };
  }
}
