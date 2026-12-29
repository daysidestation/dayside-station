import { expect, it } from 'vitest';
import { decide, select } from './admission.mjs';

const needs = { requires: ['workout'], optional: ['camera'] };
const ok = { valid: true, access: true, supervised: true, enabled: true, room: true };

it('waits for room admission and allows optional hardware loss', () => {
  expect(decide(needs, { ...ok, room: null }, ['workout', 'camera'])).toBe('pending');
  expect(decide(needs, { ...ok, access: false }, ['workout'])).toBe('denied');
  expect(decide(needs, ok, [])).toBe('unavailable');
  expect(decide(needs, ok, ['workout'])).toBe('ready');
  expect(select(needs, { workout: 1, secret: 2 })).toEqual({ workout: 1 });
});

it('checks validity before denial, denial before pending and pending before hardware', () => {
  expect(decide(needs, { ...ok, valid: false, room: false }, [])).toBe('invalid');
  expect(decide(needs, { ...ok, enabled: false, room: null }, [])).toBe('denied');
  expect(decide(needs, { ...ok, supervised: false, access: null }, [])).toBe('denied');
  expect(decide(needs, { ...ok, room: false, supervised: null }, [])).toBe('denied');
  expect(decide(needs, { ...ok, supervised: null }, [])).toBe('pending');
  expect(decide(needs, { ...ok, access: null }, [])).toBe('pending');
});

it('freezes the declared subset and skips inherited bindings', () => {
  const bindings = Object.assign(Object.create({ camera: 2 }), { workout: 1 });
  const selected = select(needs, bindings);
  expect(selected).toEqual({ workout: 1 });
  expect(Object.isFrozen(selected)).toBe(true);
  expect(select(needs, { workout: 1, camera: 2 })).toEqual({ workout: 1, camera: 2 });
});
