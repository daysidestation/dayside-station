import { test, expect } from 'vitest';
import { validateReadingParams, READING_ACTIONS } from './reading.mjs';

test.each([
  { action: 'turn', to: 'next' }, { action: 'turn', to: 'prev' },
  { action: 'goTo', page: 12 },
  { action: 'zoom', to: 'in' }, { action: 'zoom', to: 'out' }, { action: 'zoom', to: 'reset' },
  { action: 'fit', to: 'page' }, { action: 'fit', to: 'width' },
  { action: 'pan', direction: 'down' },
  { action: 'layout', to: 'auto' }, { action: 'layout', to: 'single' }, { action: 'layout', to: 'double' },
  { action: 'close' },
])('accepts %o', (params) => expect(validateReadingParams(params)).toEqual({ valid: true, errors: [] }));

test.each([
  [undefined], [{}], [{ action: 'flip' }],
  [{ action: 'turn' }], [{ action: 'turn', to: 'sideways' }],
  [{ action: 'goTo' }], [{ action: 'goTo', page: 0 }], [{ action: 'goTo', page: 1.5 }], [{ action: 'goTo', page: '3' }],
  [{ action: 'zoom', to: 'max' }], [{ action: 'fit', to: 'height' }],
  [{ action: 'pan' }], [{ action: 'pan', direction: 'north' }],
  [{ action: 'layout', to: 'triple' }],
])('refuses %o', (params) => expect(validateReadingParams(params).valid).toBe(false));

test('the words a screen may advertise', () => {
  expect(READING_ACTIONS).toEqual(['turn', 'goTo', 'zoom', 'fit', 'pan', 'layout', 'close']);
});
