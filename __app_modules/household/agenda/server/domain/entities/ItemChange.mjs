/**
 * What one date changes about one series item (O1), stored by the item's id
 * on the Occurrence: `{hidden?, selection?, audience?, parameters?, placement?}`.
 * It stores intent only; the resolver applies it to whatever the series says
 * on the day, and reports it when the item it names is gone (O8).
 */
import { AudienceSelector } from '../value-objects/AudienceSelector.mjs';
import { ParameterSet } from '../value-objects/ParameterSet.mjs';
import { Placement } from '../value-objects/Placement.mjs';
import { Selection } from '../value-objects/Selection.mjs';
import { assertFields, invalidItem, mergeOverride } from './itemFields.mjs';

export const ITEM_CHANGE_FIELDS = Object.freeze(['hidden', 'selection', 'audience', 'parameters', 'placement']);

const READ = Object.freeze({
  hidden: (value) => {
    if (typeof value !== 'boolean') throw invalidItem('change.hidden', value);
    return value || null;
  },
  selection: (value) => Selection.from(value),
  audience: (value) => AudienceSelector.from(value),
  parameters: (value) => ParameterSet.from(value),
  placement: (value) => Placement.from(value),
});

export class ItemChange {
  #fields;

  constructor(fields) {
    this.#fields = Object.freeze(fields);
    Object.freeze(this);
  }

  static empty() { return new ItemChange({}); }

  static from(plain) {
    if (plain instanceof ItemChange) return plain;
    if (plain === undefined || plain === null) return ItemChange.empty();
    assertFields(plain, ITEM_CHANGE_FIELDS);
    return ItemChange.empty().with(plain, { replace: true });
  }

  get hidden() { return this.#fields.hidden === true; }
  get selection() { return this.#fields.selection ?? null; }
  get audience() { return this.#fields.audience ?? null; }
  get parameters() { return this.#fields.parameters ?? null; }
  get placement() { return this.#fields.placement ?? null; }

  isEmpty() { return Object.keys(this.#fields).length === 0; }

  /**
   * This change with `patch` applied: a field set to null goes back to the
   * series. `parameters` is merged key by key into the date's earlier
   * parameters (UNSET drops the series default), unless `replace`.
   */
  with(patch, { replace = false } = {}) {
    assertFields(patch, ITEM_CHANGE_FIELDS);
    const fields = { ...this.#fields };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      let next = value === null ? null : READ[key](value);
      if (key === 'parameters' && next && !replace) next = mergeOverride(fields.parameters ?? null, next);
      if (next === null) delete fields[key];
      else fields[key] = next;
    }
    return new ItemChange(fields);
  }

  /** The plain value of each field in `keys` (null when not set): what an inverse restores. */
  pick(keys) {
    const plain = this.toPlain();
    return Object.fromEntries(keys.map((key) => [key, plain[key] ?? null]));
  }

  toPlain() {
    const plain = {};
    for (const [key, value] of Object.entries(this.#fields)) plain[key] = key === 'hidden' ? value : value.toPlain();
    return plain;
  }
}
