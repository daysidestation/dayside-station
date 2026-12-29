/** @vitest-environment node */
import { describe as group, expect, it } from 'vitest';
import { describe, notice, outcome } from './view.js';
import { nextControl } from './focus.js';
import { station } from './testStation.js';

const report = (options, extra) => ({ snapshot: station(options), age: 0, at: Date.parse('2026-12-29T21:24:00Z'), stale: false, ...extra });
const socket = (view, id) => view.hubs.flatMap(h => h.ports).find(p => p.id === id);
const alter = (id, change, options) => {
  const r = report(options);
  Object.assign(r.snapshot.slots.find(s => s.id === id), change);
  return describe(r);
};

group('what the Hardware screen says', () => {
  it('leads with the missing receiver, what still works and one next step', () => {
    const view = describe(report());
    expect(view.title).toBe('Yellow receiver isn’t plugged in');
    expect(view.text).toBe('Heart rate still works through the Blue receiver. Plug it back into any free USB port.');
    expect(socket(view, '3-9.3.4')).toMatchObject({ was: true, name: 'Yellow receiver was here', itemId: 'yellow' });
    expect(view.items.find(i => i.id === 'yellow').detail).toMatch(/^Last seen at .+ in the Keypad and mic hub, port 4\.$/);
    expect(view.first).toBe('yellow');
  });

  it('names the port that fails and blames no device', () => {
    const view = describe(report({ badPort: true }));
    expect(view.title).toBe('Check the plug in Webcam hub, port 1');
    expect(view.text).toContain('the Yellow receiver is missing');
    expect(socket(view, '3-9.2.1')).toMatchObject({ bad: true, name: 'Not recognised' });
    // One socket asks for a hand, not two.
    expect(socket(view, '3-9.3.4')).toMatchObject({ was: false, free: true, name: 'Free' });
    expect(notice(report({ badPort: true })).text).toBe(view.title);
  });

  it('reads nothing to report as working', () => {
    const view = describe(report({ fixed: true }));
    expect(view.title).toBe('Everything is working');
    expect(view.items.filter(i => i.status)).toEqual([]);
    expect(notice(report({ fixed: true }))).toBeNull();
  });

  it('shows equipment nobody declared, by name or as a new device', () => {
    expect(describe(report()).groups.find(g => g.name === 'Controls').items.map(i => i.name)).toContain('Palm reader');
    expect(describe(report({ spareName: null })).items.at(-1)).toMatchObject({ name: 'New device', condition: 'ok' });
  });

  it('draws each hub once with every socket, and leaves out hubs with nothing to point at', () => {
    const { hubs } = describe(report());
    expect(hubs.map(h => [h.name, h.ports.length])).toEqual([['Webcam hub', 4], ['Keypad and mic hub', 4]]);
  });

  it('never speaks in the present about an old report', () => {
    const view = describe(report({}, { stale: true }));
    expect(view.title).toBe('Hardware status has stopped updating');
    expect(view.items.every(i => i.status === null && !i.bad)).toBe(true);
    for (const item of view.items) expect(item.detail).not.toMatch(/^In the|Listening|Heard|Connected/);
    expect(notice(report({}, { stale: true }))).toBeNull();
  });

  it.each([
    ['keypad', { condition: 'fault' }, 'Workout keypad isn’t working', /touchscreen still works.*Unplug it and plug it back in/],
    ['mic', { condition: 'fault', reason: 'muted' }, 'Microphone is muted', /mute switch/],
    ['tv', { condition: 'missing' }, 'Gym TV isn’t connected', /cable at both ends/],
    ['bluetooth', { condition: 'fault' }, 'Bluetooth isn’t working', /restart the garage computer/],
  ])('%s', (id, change, title, text) => {
    const view = alter(id, change, { fixed: true });
    expect(view.title).toBe(title);
    expect(view.text).toMatch(text);
  });

  it('uses no term from inside the system', () => {
    const pages = [{}, { fixed: true }, { badPort: true }].flatMap(o => [describe(report(o)), describe(report(o, { stale: true }))]);
    const text = pages.flatMap(v => [v.title, v.text, ...v.items.flatMap(i => [i.detail, i.status, i.name]), ...v.hubs.flatMap(h => h.ports.map(p => p.name))]).join('\n');
    expect(text).not.toMatch(/unknown|bound|scan|handle|binding|enumerat|topolog|slot|unsupported|undefined|null/i);
  });

  it('works with a report from before ports and conditions were sent', () => {
    const r = report();
    r.snapshot.slots = r.snapshot.slots.map(({ condition, portId, lastPortId, key, ...s }) => s);
    expect(describe(r).title).toBe('Yellow receiver isn’t plugged in');
  });
});

it('says what a check changed', () => {
  const before = describe(report());
  const done = { state: 'verified' };
  expect(outcome(before, describe(report()), done)).toBe('Checked just now. Nothing has changed.');
  expect(outcome(before, describe(report({ fixed: true })), done)).toBe('Yellow receiver is working now.');
  expect(outcome(describe(report({ fixed: true })), before, done)).toBe('Yellow receiver stopped working.');
  expect(outcome(before, describe(report({}, { stale: true })), { state: 'Outcome unknown' })).toBe('Still no update.');
  expect(outcome(before, before, { state: 'Outcome unknown' })).toBe('The check didn’t finish. Try again.');
  expect(outcome(before, before, { busy: true })).toBeNull();
});

it('moves to the nearest control, not over it', () => {
  const at = (left, top, right, bottom) => ({ getBoundingClientRect: () => ({ left, top, right, bottom }) });
  const check = at(90, 300, 260, 350);
  const near = at(100, 500, 200, 560);
  const far = at(100, 640, 200, 700);
  const row = at(900, 310, 1300, 350);
  const all = [check, near, far, row];
  expect(nextControl(check, all, 'ArrowDown')).toBe(near);
  expect(nextControl(check, all, 'ArrowRight')).toBe(row);
  expect(nextControl(near, all, 'ArrowUp')).toBe(check);
  expect(nextControl(check, all, 'ArrowUp')).toBeNull();
});
