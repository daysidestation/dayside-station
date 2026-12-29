import { it, expect } from 'vitest';
import * as items from './items.mjs';
import { vendorNamesIn } from '../../../tools/scripts/vendor-names.mjs';

// items.mjs is what other owners may build on, so a field named after one
// provider there would become part of everybody's contract (C03.2).
it('exports item types with no field named after a provider', () => {
  const exposed = [];
  for (const [name, exported] of Object.entries(items)) {
    for (let shape = exported.prototype; shape && shape !== Object.prototype; shape = Object.getPrototypeOf(shape)) {
      for (const field of Object.getOwnPropertyNames(shape)) {
        if (vendorNamesIn('__capabilities/content-catalog/server/domain/entities/Item.mjs', field).length) exposed.push(`${name}.${field}`);
      }
    }
  }
  expect(exposed).toEqual([]);
});
