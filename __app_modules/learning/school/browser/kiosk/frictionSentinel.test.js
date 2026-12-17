import { describe, it, expect } from 'vitest';
import { createFrictionSentinel, FRICTION_RULES } from './frictionSentinel.js';

const IME = 'school.ime.mode.toggled';
function rig() {
  let t = 0;
  const kinds = [];
  const s = createFrictionSentinel({ now: () => t, report: (k) => kinds.push(k) });
  return { s, kinds, at: (ms) => { t = ms; } };
}

describe('frictionSentinel', () => {
  it('exports the binding rules', () => {
    expect(FRICTION_RULES.map((r) => [r.event, r.count, r.windowMs, r.kind])).toEqual([
      ['school.ime.mode.toggled', 10, 30000, 'ime-toggle-burst'],
      ['school.book-shelf.door.asked', 6, 10000, 'shelf-door-burst'],
      ['school.selfservice.board.rewards-opening', 6, 30000, 'rewards-board-burst'],
      ['school.selfservice.keypad.stray-press', 15, 30000, 'keypad-stray-burst'],
    ]);
  });
  it('10 IME toggles in 30 s report once', () => {
    const { s, kinds, at } = rig();
    for (let i = 0; i < 10; i++) { at(i * 1000); s.observe(IME); }
    expect(kinds).toEqual(['ime-toggle-burst']);
  });
  it('9 do not', () => {
    const { s, kinds, at } = rig();
    for (let i = 0; i < 9; i++) { at(i * 1000); s.observe(IME); }
    expect(kinds).toEqual([]);
  });
  it('the window empties after a report', () => {
    const { s, kinds, at } = rig();
    for (let i = 0; i < 20; i++) { at(i * 500); s.observe(IME); }
    expect(kinds).toEqual(['ime-toggle-burst', 'ime-toggle-burst']);
  });
  it('events outside the window do not count', () => {
    const { s, kinds, at } = rig();
    for (let i = 0; i < 9; i++) { at(i * 1000); s.observe(IME); }
    at(40000); s.observe(IME);
    expect(kinds).toEqual([]);
  });
  it('unknown events are ignored', () => {
    const { s, kinds } = rig();
    for (let i = 0; i < 50; i++) s.observe('school.nav.home');
    expect(kinds).toEqual([]);
  });
});
