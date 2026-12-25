// @vitest-environment node
// Two visitors, one household: what is running, who can stop it, and what breaks.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { virtualHouse } from './virtualHouse.mjs';

let house;
beforeEach(async () => { house = await virtualHouse(); });
afterEach(() => house.close());
const wear = (bpm, visitor) => house.hardware.run({ device: 'strap-popeye', action: 'wear', values: { bpm }, visitor });

it('shows everybody what is running, and lets anybody stop it', () => {
  wear(120, 'first');
  house.hardware.run({ device: 'bike-greenwood-bike', action: 'pedal', values: { rpm: 70 }, visitor: 'second' });
  const { running } = house.hardware.state();
  expect(running.map(({ label, visitor, devices }) => [label, visitor, devices])).toEqual([
    ["Popeye's heart rate strap: wear it", 'first', ['strap-popeye']], ['The Greenwood Bike: pedal', 'second', ['bike-greenwood-bike']],
  ]);
  expect(house.hardware.stop({ run: running[0].id, visitor: 'second' }).running).toHaveLength(1);
  // It ended a moment ago for somebody else: no error, and nothing else stops.
  expect(house.hardware.stop({ run: running[0].id }).running).toHaveLength(1);
  const after = house.hardware.stop({ visitor: 'first' });
  expect(after.running).toEqual([]);
  expect(after.recent[0]).toMatchObject({ text: 'Stopped everything', visitor: 'first' });
});

it('ends what is held after fifteen minutes, counted from the last change', () => {
  wear(120);
  house.clock.pass(10 * 60_000);
  wear(130);
  house.clock.pass(14 * 60_000);
  expect(house.hardware.state().running).toHaveLength(1);
  house.clock.pass(61_000);
  expect(house.hardware.state().running).toEqual([]);
  expect(house.clock.waiting).toBe(0);
});

it('gives a device to the newest request, also when a sequence held it', () => {
  house.hardware.run({ sequence: 'popeye-rides' });
  house.clock.pass(10_000);
  expect(wear(80).running.map(({ label }) => label)).toEqual(["Popeye's heart rate strap: wear it"]);
  house.clock.pass(100_000);
  expect(house.device('strap-popeye').reading).toMatch(/^(79|80|81) beats/);
});

it('disconnected: nothing arrives until it is mended', () => {
  wear(120);
  house.hardware.setFault({ device: 'strap-popeye', fault: 'disconnected' });
  const count = house.heard.length;
  house.clock.pass(30_000);
  expect(house.heard).toHaveLength(count);
  expect(house.device('strap-popeye')).toMatchObject({ connected: false, fault: { id: 'disconnected' } });
  house.hardware.setFault({ device: 'strap-popeye', fault: null });
  house.clock.pass(4000);
  expect(house.heard.length).toBeGreaterThan(count);
});

it('stale: the last reading comes again and again', () => {
  wear(120);
  house.clock.pass(10_000);
  const last = house.of('fitness').at(-1);
  house.hardware.setFault({ device: 'strap-popeye', fault: 'stale' });
  house.clock.pass(10_000);
  const after = house.of('fitness').slice(-5);
  expect(after.map(({ data }) => data)).toEqual(Array(5).fill(last.data));
  expect(after.at(-1).timestamp).not.toBe(last.timestamp);
});

it('low battery: the readings say so', () => {
  house.hardware.setFault({ device: 'strap-popeye', fault: 'low-battery' });
  wear(120);
  expect(house.of('fitness')[0].data).toMatchObject({ BatteryLevel: 8, BatteryStatus: 'Low' });
  house.hardware.setFault({ device: 'bag-sailor-bag', fault: 'low-battery' });
  house.hardware.run({ device: 'bag-sailor-bag', action: 'punch' });
  expect(house.of('vibration')[0].data).toMatchObject({ battery: 8, battery_low: true });
});

it('a fault mends itself after fifteen minutes, and with Stop everything', () => {
  house.hardware.setFault({ device: 'strap-popeye', fault: 'stale' });
  house.clock.pass(15 * 60_000);
  expect(house.device('strap-popeye').fault).toBeNull();
  house.hardware.setFault({ device: 'strap-popeye', fault: 'stale' });
  house.hardware.stop();
  expect(house.device('strap-popeye').fault).toBeNull();
  expect(house.clock.waiting).toBe(0);
});

it('refuses what a device cannot do, and sends nothing', () => {
  const refused = (request) => house.hardware.run(request).refused;
  expect(refused({ device: 'strap-nobody', action: 'wear', values: {} })).toBe('unknown_device');
  expect(refused({ device: 'strap-popeye', action: 'explode', values: {} })).toBe('unknown_action');
  for (const bpm of [0, 500, NaN, '120', {}]) expect(refused({ device: 'strap-popeye', action: 'wear', values: { bpm } })).toBe('bad_value');
  expect(refused({ sequence: 'nothing' })).toBe('unknown_sequence');
  expect(house.hardware.setFault({ device: 'strap-popeye', fault: 'paper-out' }).refused).toBe('unknown_fault');
  expect(house.heard).toEqual([]);
});
