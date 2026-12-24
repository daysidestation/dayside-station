// @vitest-environment node
// The gym's virtual devices, read by the same code that reads the real ones.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DeviceEventRouter } from '../../../__app_modules/wellness/fitness/browser/hooks/fitness/DeviceEventRouter.js';
import { DeviceManager } from '../../../__app_modules/wellness/fitness/browser/hooks/fitness/DeviceManager.js';
import { normalizePressureMatMessage, pressureMatFitnessEvent } from '../../../__app_modules/wellness/fitness/browser/context/fitnessPressureMat.js';
import { PressureMatActivityTracker } from '../../../__app_modules/wellness/fitness/browser/hooks/fitness/PressureMatActivityTracker.js';
import { virtualHouse } from './virtualHouse.mjs';

let house;
beforeEach(async () => { house = await virtualHouse(); });
afterEach(() => house.close());
const run = (request) => { const answer = house.hardware.run(request); expect(answer.refused).toBeUndefined(); return answer; };

/** The Fitness page's own reading of what arrived. */
function fitnessPage() {
  const router = new DeviceEventRouter();
  const devices = new DeviceManager();
  router.setDeviceManager(devices);
  router.setEquipmentCatalog(house.settings.fitness.equipment);
  for (const message of house.heard) router.route(message);
  return devices;
}

it('lists what the household owns, in words a visitor knows', () => {
  const devices = house.hardware.state().devices.filter(({ place }) => place === 'Gym');
  expect(devices.map(({ name }) => name)).toEqual([
    "Popeye's heart rate strap", "Robin's heart rate strap", "Olive's heart rate strap", "Mickey's heart rate strap", "Dorothy's heart rate strap",
    'The Spinach Cycle', 'The Greenwood Bike', 'Buttons on The Spinach Cycle', 'Buttons on The Greenwood Bike', "The Sailor's Bag", 'The Low Step', 'Skipping Rope',
  ]);
  expect(devices.every(({ connected, place, apps }) => connected && place === 'Gym' && apps.includes('Fitness'))).toBe(true);
  // Internal numbers and addresses stay on the server.
  expect(JSON.stringify(devices)).not.toMatch(/9000\d|9100\d|demo-gym|demo-rope-1|low-step-mat/);
});

it('a strap reaches the Fitness page as a heart rate that climbs to what was asked', () => {
  run({ device: 'strap-robin', action: 'wear', values: { bpm: 150 } });
  expect(house.device('strap-robin').reading).toMatch(/^\d+ beats a minute$/);
  house.clock.pass(40_000);
  const rates = house.of('fitness').map(({ data }) => data.ComputedHeartRate);
  expect(rates).toHaveLength(21);
  expect(rates[0]).toBeLessThan(115);
  expect(rates.at(-1)).toBeGreaterThanOrEqual(149);
  expect(house.of('fitness')[0]).toMatchObject({ source: 'fitness', type: 'ant', profile: 'HR', deviceId: 90002 });
  expect(fitnessPage().getDevice('90002')).toMatchObject({ type: 'heart_rate', heartRate: rates.at(-1) });
});

it('a bike turns, changes speed without a jump, and comes to rest', () => {
  run({ device: 'bike-spinach-cycle', action: 'pedal', values: { rpm: 60 } });
  house.clock.pass(15_000);
  expect(fitnessPage().getDevice('91001').cadence).toBeGreaterThan(55);
  const before = house.of('fitness').at(-1).data.CumulativeCadenceRevolutionCount;
  const { running } = run({ device: 'bike-spinach-cycle', action: 'pedal', values: { rpm: 100 } });
  expect(running).toHaveLength(1);
  expect(house.of('fitness').at(-1).data.CalculatedCadence).toBeLessThan(80);
  house.hardware.stop({ run: running[0].id });
  const last = house.of('fitness').at(-1).data;
  expect(last.CalculatedCadence).toBe(0);
  expect(last.CumulativeCadenceRevolutionCount).toBeGreaterThanOrEqual(before);
  const count = house.heard.length;
  house.clock.pass(60_000);
  expect(house.heard).toHaveLength(count);
});

it('each handlebar button signs on the person the household gave it', () => {
  const choices = house.device('buttons-spinach-cycle').actions[0].values[0].options;
  expect(choices.map(({ label }) => label)).toEqual([
    'Press button 1: Popeye', 'Press button 2: Robin', 'Press button 3: Olive', 'Press button 4: Mickey', 'Hold button 4: Dorothy',
  ]);
  for (const { id } of choices) run({ device: 'buttons-spinach-cycle', action: 'press', values: { button: id } });
  expect(house.of('rider_select').map(({ equipmentId, userId }) => [equipmentId, userId]))
    .toEqual(['popeye', 'robin', 'olive', 'mickey', 'dorothy'].map((who) => ['spinach_cycle', who]));
});

it('the bag shakes under a punch and hangs still after it', async () => {
  run({ device: 'bag-sailor-bag', action: 'punch', values: { force: 'hard' } });
  // The sensor adapter lets through one message in 50 ms, by the machine's clock.
  await new Promise((done) => setTimeout(done, 60));
  house.clock.pass(1000);
  expect(house.of('vibration').map(({ equipmentId, data }) => [equipmentId, data.vibration])).toEqual([['sailor_bag', true], ['sailor_bag', false]]);
  expect(fitnessPage().getDevice('sailor_bag')).toMatchObject({ name: "The Sailor's Bag", type: 'punching_bag' });
});

it('steps on the mat are counted once each, and a stomp counts as a step too', () => {
  const tracker = new PressureMatActivityTracker('low_step', 'low-step-mat');
  run({ device: 'mat-low-step', action: 'step', values: { pace: 60 } });
  house.clock.pass(9500);
  run({ device: 'mat-low-step', action: 'stomp' });
  house.clock.pass(5000);
  house.hardware.stop();
  const readings = house.of('pressure-mat').map((message) => normalizePressureMatMessage(message));
  expect(readings.map((each) => pressureMatFitnessEvent(each)?.type)).toContain('pressure-mat:stomp');
  expect(readings.at(-1)).toMatchObject({ event: 'released', occupied: false, steps: 16, stomps: 1 });
  for (const [at, reading] of readings.entries()) tracker.ingest(reading, 1000 + at * 450);
  expect(tracker.snapshot(1000 + readings.length * 450).sessionSteps ?? tracker.sessionSteps).toBeGreaterThanOrEqual(15);
});

it('the rope counts jumps under the name of the household\'s rope', () => {
  run({ device: 'rope-skipping-rope', action: 'skip', values: { pace: 120 } });
  house.clock.pass(10_000);
  const rope = fitnessPage().getDevice('demo-rope-1');
  expect(rope).toMatchObject({ type: 'jumprope', name: 'Skipping Rope', revolutionCount: 20 });
});

describe('a sequence', () => {
  it('plays its steps in time and lets go of everything at the end', () => {
    const { running } = run({ sequence: 'popeye-rides', visitor: 'a' });
    expect(running).toMatchObject([{ label: "Popeye's ride", sequence: 'popeye-rides', visitor: 'a' }]);
    house.clock.pass(3000);
    expect(house.of('rider_select')).toMatchObject([{ equipmentId: 'spinach_cycle', userId: 'popeye' }]);
    house.clock.pass(132_000);
    expect(house.device('strap-popeye').reading).toMatch(/^16[5-7] beats/);
    house.clock.pass(60_000);
    expect(house.device('strap-popeye').reading).toMatch(/^1(1[789]) beats/);
    house.clock.pass(60_000);
    expect(house.hardware.state().running).toEqual([]);
    expect(house.device('bike-spinach-cycle').reading).toBe('0 turns a minute');
    expect(house.clock.waiting).toBe(0);
  });

  it('stops in the middle, and nothing more comes', () => {
    run({ sequence: 'race-of-two' });
    house.clock.pass(20_000);
    house.hardware.stop();
    const count = house.heard.length;
    house.clock.pass(600_000);
    expect(house.heard).toHaveLength(count);
    expect(house.clock.waiting).toBe(0);
  });

  it('every one in the demo can be played to its end', () => {
    const wanted = house.settings['virtual-devices'].sequences.map(({ id }) => id);
    expect(house.hardware.state().sequences.map(({ id }) => id)).toEqual(wanted);
    for (const sequence of wanted) { run({ sequence }); house.clock.pass(16 * 60_000); expect(house.hardware.state().running).toEqual([]); }
  });
});
