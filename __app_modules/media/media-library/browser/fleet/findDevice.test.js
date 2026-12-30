import { expect, it } from 'vitest';
import { findDevice } from './findDevice.js';

it('finds a device by its own id first, then by the id it is worked through', () => {
  const den = { id: 'den', sourceId: 'browser:a' };
  const a = { id: 'browser:a' };
  expect(findDevice([den], 'browser:a')).toBe(den);
  expect(findDevice([den, a], 'browser:a')).toBe(a);
  expect(findDevice([den], 'hall')).toBeNull();
  expect(findDevice([den, a], undefined)).toBeNull();
});
