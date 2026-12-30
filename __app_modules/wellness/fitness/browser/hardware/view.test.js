/** @vitest-environment node */
import { describe as group, expect, it } from 'vitest';
import { describe, notice, outcome } from './view.js';
import { nextControl } from './focus.js';
import { station } from './testStation.js';
import { parseHardware } from '../../../../../shared/contracts/devices/deviceReport.mjs';
import { HardwareNames } from '../../../../../__backend/src/3_applications/devices/services/HardwareNames.mjs';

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

  it.each([
    ['on the computer itself', { id: 'port-3-4', parent: 'usb3' }, 'Check the plug in the garage computer itself'],
    ['on the fast half of a hub', { id: 'port-4-1.2.1', parent: '4-1.2', port: 1 }, 'Check the plug in Webcam hub, port 1'],
  ])('finds a failing port %s', (_, row, title) => {
    const r = report({ fixed: true });
    r.snapshot.topology.push({ kind: 'port', label: 'Port', state: 'timeout', condition: 'unidentified', ...row });
    expect(describe(r).title).toBe(title);
    expect(notice(r).text).toBe(title);
  });

  it('does not call unchecked devices working', () => {
    expect(alter('mic', { condition: 'unknown' }, { fixed: true })).toMatchObject({ title: 'No problems found', text: '9 devices are working. Microphone couldn’t be checked.' });
    const r = report();
    Object.assign(r.snapshot, { slots: [], topology: [] });
    expect(describe(r).title).toBe('No hardware reported yet');
  });

  it('always draws the hub that has the trouble', () => {
    const r = report({ fixed: true });
    r.snapshot.topology.push({ id: '3-9.4', parent: '3-9', kind: 'hub', label: 'Third hub', ports: 4, state: 'present' });
    Object.assign(r.snapshot.slots.find(s => s.id === 'yellow'), { portId: '3-9.4.1', condition: 'fault' });
    expect(describe(r).hubs.map(h => h.name)).toContain('Third hub');
  });

  it('gives the day for something missing since another day', () => {
    expect(alter('yellow', { lastGoodAt: '2026-12-20T20:00:00.000Z' }).items.find(i => i.id === 'yellow').detail).toMatch(/^Last seen on Dec 20 at /);
  });

  it('claims no place it was not told', () => {
    const at = change => alter('camera', { portId: undefined, key: undefined, ...change }).items.find(i => i.id === 'camera').detail;
    expect(at({ location: 'Shelf hub, port 3' })).toBe('At Shelf hub, port 3.');
    expect(at({})).toBe('');
  });

  it('reads a report that came through the station’s parser with the household’s names on it', () => {
    const key = 'usb:0fcf:1008';
    const raw = station({ badPort: true });
    raw.slots.find(s => s.id === 'yellow').label = 'ANT+ stick';
    const parsed = parseHardware({ ...raw, history: [], events: [] });
    expect(parsed).toBeTruthy();
    const names = new HardwareNames({ reports: {}, store: { read: () => ({ hosts: { gym: { [key]: { name: 'Shelf receiver' } } } }) } });
    const view = describe({ ...report(), snapshot: names.apply('home', 'gym', parsed) });
    expect(view.title).toBe('Check the plug in Webcam hub, port 1');
    expect(view.text).toContain('the Shelf receiver is missing');
    expect(view.items.find(i => i.id === 'yellow').detail).toContain('Keypad and mic hub, port 4');
    expect(view.hubs.map(h => h.ports.length)).toEqual([4, 4]);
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
  const port = describe(report({ badPort: true }));
  expect(outcome(port, before, done)).toBe('Webcam hub, port 1, isn’t failing any more.');
  expect(outcome(before, port, done)).toBe('Webcam hub, port 1, can’t recognise what’s plugged in.');
  const closed = report();
  closed.snapshot.slots[1].condition = 'fault';
  expect(outcome(describe(closed), describe(closed), { state: 'failed', reason: 'not_open' })).toMatch(/^Yellow receiver still won’t start/);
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
