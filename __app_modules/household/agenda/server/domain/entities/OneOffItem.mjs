/**
 * An item added to one meeting only (O1). It carries its whole definition and
 * its own placement, has an occurrence-scope id that no series item can take
 * (O2), never has a rule and never feeds a rotation (O13). It is edited
 * directly, never through an ItemChange. `target` and `itemType` are optional
 * (H4): a one-off can be a plain heading with nothing to launch.
 */
import { ItemId } from '../value-objects/ItemId.mjs';
import { AudienceSelector } from '../value-objects/AudienceSelector.mjs';
import { ParameterSet } from '../value-objects/ParameterSet.mjs';
import { Placement } from '../value-objects/Placement.mjs';
import { assertFields, invalidItem, optionalText, title } from './itemFields.mjs';

/** Parameters tagged with the item's type when written without one, so a later type change is seen (O8). */
function stamped(parameters, itemType) {
  const set = ParameterSet.from(parameters);
  if (set.itemType || !itemType) return set;
  return ParameterSet.from({ ...set.toPlain(), itemType });
}

export const ONE_OFF_FIELDS = Object.freeze(['title', 'label', 'target', 'action', 'itemType', 'audience', 'parameters', 'placement']);

export class OneOffItem {
  #plain;

  constructor(plain) {
    this.#plain = Object.freeze(plain);
    Object.freeze(this);
  }

  /** From `{id, title, label?, target?, action?, itemType?, audience?, parameters?, placement?}`. */
  static from(input) {
    if (input instanceof OneOffItem) return input;
    if (!input || typeof input !== 'object') throw invalidItem('item', input);
    assertFields(input, ['id', ...ONE_OFF_FIELDS], 'item');
    const id = input.id instanceof ItemId ? input.id : ItemId.parse(input.id);
    if (id.scope !== 'occurrence') throw invalidItem('item.id', String(id), 'A one-off item needs an occurrence-scope id');
    const itemType = optionalText(input.itemType, 'item.itemType');
    return new OneOffItem({
      id,
      title: title(input.title, 'item.title'),
      label: optionalText(input.label, 'item.label'),
      target: optionalText(input.target, 'item.target'),
      action: optionalText(input.action, 'item.action'),
      itemType,
      audience: AudienceSelector.from(input.audience),
      parameters: input.parameters ? stamped(input.parameters, itemType) : ParameterSet.empty({ itemType: itemType ?? undefined }),
      placement: input.placement ? Placement.from(input.placement) : Placement.end(),
    });
  }

  get id() { return this.#plain.id; }
  get title() { return this.#plain.title; }
  get label() { return this.#plain.label; }
  get target() { return this.#plain.target; }
  get action() { return this.#plain.action; }
  get itemType() { return this.#plain.itemType; }
  get audience() { return this.#plain.audience; }
  get parameters() { return this.#plain.parameters; }
  get placement() { return this.#plain.placement; }

  /**
   * This item with `patch` applied; null clears an optional field. Parameters
   * merge key by key (UNSET removes a key) unless `replace`.
   */
  with(patch, { replace = false } = {}) {
    assertFields(patch, ONE_OFF_FIELDS);
    const plain = this.toPlain();
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (key === 'parameters' && value !== null && !replace) plain.parameters = this.#plain.parameters.merge(ParameterSet.from(value)).toPlain();
      else plain[key] = value instanceof Object && typeof value.toPlain === 'function' ? value.toPlain() : value;
    }
    return OneOffItem.from(plain);
  }

  /** The plain value of each field in `keys`: what an inverse restores. */
  pick(keys) {
    const plain = this.toPlain();
    return Object.fromEntries(keys.map((key) => [key, plain[key] ?? null]));
  }

  toPlain() {
    const { id, title: name, label, target, action, itemType, audience, parameters, placement } = this.#plain;
    return {
      id: id.toString(),
      title: name,
      ...(label !== null ? { label } : {}),
      ...(target !== null ? { target } : {}),
      ...(action !== null ? { action } : {}),
      ...(itemType !== null ? { itemType } : {}),
      audience: audience.toPlain(),
      parameters: parameters.toPlain(),
      placement: placement.toPlain(),
    };
  }
}
