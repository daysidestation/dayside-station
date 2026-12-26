import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { ANTPlusManager } from '../src/ant.mjs';

async function fixture(t) {
  const events = [];
  const lines = [];
  const channel = new EventEmitter();
  channel.startScanner = async () => {};
  const manager = new ANTPlusManager(() => {}, { logEvent: (_, name, fields) => events.push({ name, ...fields }) });
  await manager.setupSensorScanning({ getChannel: () => channel }, 0, {});
  let now = 100000;
  let beats = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(console, 'log', line => lines.push(String(line)));
  t.mock.timers.enable({ apis: ['setInterval'] });
  manager.startPresenceSweep();
  return {
    manager, events, lines,
    advance(ms) { now += ms; t.mock.timers.tick(ms); },
    // One HR page. `beat: false` repeats the last beat count: a strap that is sending but not counting.
    send(hr, { after = 250, beat = true } = {}) {
      now += after;
      if (beat) beats++;
      channel.emit('data', 'HR', 1, { ComputedHeartRate: hr, BeatCount: beats % 256, BeatTime: (beats * 600) % 65536 });
    },
    names: () => events.map(e => e.name),
  };
}

test('a sensor arriving and going away reaches the log store', async t => {
  const { manager, events, send, advance, names } = await fixture(t);
  for (let i = 0; i < 6; i++) send(100 + i);
  assert.deepEqual(names(), ['fitness.ant.sensor_up']);
  advance(15000);
  assert.deepEqual(names(), ['fitness.ant.sensor_up', 'fitness.ant.sensor_down']);
  assert.equal(events[1].deviceId, 1);
  assert.ok(events[1].silentMs >= 10000);
  await manager.cleanup();
});

test('each radio gap is a line, and the store gets one summary a minute', async t => {
  const { manager, events, lines, send, advance } = await fixture(t);
  for (let i = 0; i < 6; i++) send(100);
  send(101, { after: 1900 });
  assert.equal(lines.filter(l => l.includes('radio gap')).length, 0);
  send(102, { after: 2300 });
  send(103, { after: 4500 });
  assert.deepEqual(lines.filter(l => l.includes('radio gap')).map(l => l.match(/radio gap (\d+)ms/)[1]), ['2300', '4500']);
  assert.equal(events.filter(e => e.name === 'fitness.ant.radio_gaps').length, 0);
  for (let i = 0; i < 61; i++) { send(104, { after: 0 }); advance(1000); }
  const summaries = events.filter(e => e.name === 'fitness.ant.radio_gaps');
  assert.equal(summaries.length, 1);
  assert.deepEqual({ ...summaries[0], name: undefined, profile: undefined },
    { name: undefined, profile: undefined, deviceId: 1, count: 2, totalMs: 6800, maxMs: 4500 });
  await manager.cleanup();
});

test('a strap that sends without counting beats is logged when it stops and when it resumes', async t => {
  const { manager, events, lines, send } = await fixture(t);
  for (let i = 0; i < 6; i++) send(100);
  for (let i = 0; i < 16; i++) send(100, { beat: false });
  assert.equal(lines.filter(l => l.includes('HR withheld')).length, 1);
  assert.equal(events.filter(e => e.name === 'fitness.ant.hr_beat_frozen').length, 0);
  send(101);
  const frozen = events.filter(e => e.name === 'fitness.ant.hr_beat_frozen');
  assert.equal(frozen.length, 1);
  assert.equal(frozen[0].deviceId, 1);
  assert.ok(frozen[0].packets >= 1 && frozen[0].durationMs > 0);
  assert.equal(lines.filter(l => l.includes('beat count moving again')).length, 1);
  await manager.cleanup();
});
