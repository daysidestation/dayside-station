import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLEManager } from '../src/ble.mjs';

const ADDR_A = 'AA:BB:CC:00:00:11';
const ADDR_B = 'AA:BB:CC:00:00:22';

function capture(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  try { fn(); } finally { console.log = orig; }
  return lines;
}

test('old string config never auto-assigns an unknown BLE HR device', () => {
  const m = new BLEManager(() => {});
  capture(() => m.configureBleUsers(['user-a']));
  capture(() => m._matchHRDevice(ADDR_A, 'Armband'));
  assert.equal(m.hrMatched.size, 0);
});

test('a device whose address is configured is matched to its user', () => {
  const m = new BLEManager(() => {});
  capture(() => m.configureBleUsers([{ user: 'user-a', address: ADDR_A }]));
  capture(() => m._matchHRDevice(ADDR_A.toLowerCase(), 'Strap'));
  assert.equal(m.hrMatched.get(ADDR_A.toLowerCase()), 'user-a');
  assert.deepEqual(m.bleUsers, ['user-a']);
});

test('a second, unknown device is still ignored when another is configured', () => {
  const m = new BLEManager(() => {});
  capture(() => m.configureBleUsers([{ user: 'user-a', address: ADDR_A }, 'user-b']));
  capture(() => m._matchHRDevice(ADDR_B, 'Other'));
  assert.equal(m.hrMatched.size, 0);
});

test('an unknown device is logged once per address with name and address', () => {
  const m = new BLEManager(() => {});
  capture(() => m.configureBleUsers([{ user: 'user-a', address: ADDR_A }]));
  const first = capture(() => m._matchHRDevice(ADDR_B, 'Other'));
  const again = capture(() => m._matchHRDevice(ADDR_B, 'Other'));
  const third = capture(() => m._matchHRDevice(ADDR_B.toLowerCase(), 'Other'));
  assert.equal(first.filter(l => l.includes(ADDR_B) && l.includes('Other')).length, 1);
  assert.equal(again.length, 0);
  assert.equal(third.length, 0);
  const next = capture(() => m._matchHRDevice('AA:BB:CC:00:00:33', 'Third'));
  assert.equal(next.length, 1);
});

test('a matched address re-pairs after a disconnect and a re-found', () => {
  const m = new BLEManager(() => {});
  capture(() => m.configureBleUsers([{ user: 'user-a', address: ADDR_A }]));
  capture(() => m._matchHRDevice(ADDR_A, 'Strap'));
  capture(() => m._handleHRMessage({ status: 'disconnected', address: ADDR_A }));
  assert.equal(m.hrMatched.size, 0);
  capture(() => m._handleHRMessage({ status: 'found', address: ADDR_A, name: 'Strap' }));
  assert.equal(m.hrMatched.get(ADDR_A), 'user-a');
});

test('two entries sharing one address warn at configure time, last wins', () => {
  const m = new BLEManager(() => {});
  const lines = capture(() => m.configureBleUsers([
    { user: 'user-a', address: ADDR_A }, { user: 'user-b', address: ADDR_A.toLowerCase() },
  ]));
  assert.equal(lines.filter(l => l.includes('both user-a and user-b')).length, 1);
  capture(() => m._matchHRDevice(ADDR_A, 'Strap'));
  assert.equal(m.hrMatched.get(ADDR_A), 'user-b');
});

test('all-address-less config warns once at configure time', () => {
  const m = new BLEManager(() => {});
  const lines = capture(() => m.configureBleUsers(['user-a', 'user-b']));
  assert.equal(lines.filter(l => l.includes('can never pair')).length, 1);
  const ok = capture(() => m.configureBleUsers([{ user: 'user-a', address: ADDR_A }]));
  assert.equal(ok.filter(l => l.includes('can never pair')).length, 0);
});
