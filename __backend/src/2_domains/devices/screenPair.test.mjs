import { expect, it } from 'vitest';
import { displayState, leadOf, SETTLE_MS } from './screenPair.mjs';

it('calls a TV on only when the house and the machine both say so', () => {
  const states = ['on', 'off', 'unavailable'].map(power => [true, false, null].map(connected => displayState({ power, connected })));
  expect(states).toEqual([['on', 'no-picture', 'unknown'], ['off', 'off', 'off'], ['unknown', 'unknown', 'unknown']]);
});

it('changes the charge once the TV has settled', () => {
  const at = (state, was, over = {}) => leadOf({ state, was, since: 0, now: SETTLE_MS, held: false, ...over });
  expect([at('on', 'monitor'), at('off', 'tv'), at('no-picture', 'tv')]).toEqual(['tv', 'monitor', 'monitor']);
  expect([at('on', 'monitor', { now: SETTLE_MS - 1, open: true }), at('off', 'tv', { now: SETTLE_MS - 1 })]).toEqual(['monitor', 'tv']);
  // Nothing on the monitor has to move, so a TV that comes on does not wait.
  expect(at('on', 'monitor', { now: 0 })).toBe('tv');
  expect([at('unknown', 'tv'), at('unknown', 'monitor'), at('unknown', null)]).toEqual(['tv', 'monitor', null]);
  // Nothing to interrupt yet, so the first answer needs no wait.
  expect(at('on', null, { now: 0 })).toBe('tv');
  expect([at('on', 'monitor', { held: true }), at('off', 'tv', { held: true })]).toEqual(['monitor', 'monitor']);
});
