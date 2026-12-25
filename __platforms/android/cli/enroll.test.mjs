import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { enroll, withPair } from './enroll.mjs';

const sha = t => createHash('sha256').update(t).digest('hex');
const FILE = '# fleet\nshield: { host: 192.0.2.1, token: old }\nlivingroom-tv: { host: 192.0.2.1, token: old }\nportal: { host: 192.0.2.2, token: other }\nplaceholders: { a: b }\n';

function world(t, text = FILE) {
  const dir = mkdtempSync(join(tmpdir(), 'enroll-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const w = { dir, text, active: null, staged: null, adbCalls: [], failSave: false };
  w.deps = {
    log: () => {},
    load: async () => w.text,
    save: async next => { if (w.failSave) throw new Error('store down'); w.text = next; },
    adb: async args => {
      w.adbCalls.push(args);
      if (args.includes('tcp:0')) return '40001\n';
      if (args.includes('broadcast')) {
        w.staged = [args[args.indexOf('control') + 1], args[args.indexOf('recovery') + 1]];
        return 'Broadcast completed: result=1';
      }
      return '';
    },
    request: async (url, { headers: h }) => {
      const key = sha(h['X-Dayside-Token']);
      if (url.endsWith('/trust/stage')) {
        if (key !== w.active?.[1]) return { status: 401 };
        w.staged = [h['X-Dayside-Control-Hash'], h['X-Dayside-Recovery-Hash']];
        return { status: 200 };
      }
      if (url.endsWith('/trust/commit')) {
        if (key !== w.staged?.[1] || sha(h['X-Dayside-Control']) !== w.staged[0]) return { status: 403 };
        w.active = w.staged; w.staged = null;
        return { status: 200 };
      }
      return { status: key === w.active?.[1] ? 200 : 401 };
    },
  };
  w.go = (mode, device = 'shield') => enroll({ device, mode, dir }, w.deps);
  return w;
}

test('first pairing saves both tokens, updates the alias and leaves other devices alone', async t => {
  const w = world(t);
  await w.go('first');
  const saved = parse(w.text);
  assert.deepEqual([sha(saved.shield.controlToken), sha(saved.shield.recoveryToken)], w.active);
  assert.deepEqual(saved['livingroom-tv'], saved.shield);
  assert.ok(!('token' in saved.shield));
  assert.deepEqual(saved.portal, { host: '192.0.2.2', token: 'other' });
  assert.match(w.text, /# fleet/);
  assert.ok(!existsSync(join(w.dir, 'shield.json')));
  const words = JSON.stringify(w.adbCalls);
  assert.ok(!words.includes(saved.shield.controlToken) && !words.includes(saved.shield.recoveryToken));
  assert.ok(w.adbCalls.at(-1).includes('--remove'));
});

test('renewal replaces the pair without the adb broadcast', async t => {
  const w = world(t);
  await w.go('first');
  const before = parse(w.text).shield;
  w.adbCalls.length = 0;
  await w.go('renew');
  assert.notEqual(parse(w.text).shield.controlToken, before.controlToken);
  assert.ok(!w.adbCalls.some(args => args.includes('broadcast')));
});

test('a failed save keeps the pair, and the next run finishes without pairing again', async t => {
  const w = world(t);
  await w.go('first');
  w.failSave = true;
  await assert.rejects(w.go('renew'), /store down/);
  assert.ok(existsSync(join(w.dir, 'shield.json')));
  const accepted = w.active;
  w.failSave = false;
  await w.go('renew');
  assert.deepEqual(w.active, accepted);
  assert.equal(sha(parse(w.text).shield.recoveryToken), accepted[1]);
});

test('a refused pairing changes nothing that is saved', async t => {
  const w = world(t);
  const adb = w.deps.adb;
  w.deps.adb = async args => args.includes('broadcast') ? 'Broadcast completed: result=0' : adb(args);
  await assert.rejects(w.go('first'), /did not accept/);
  assert.equal(w.text, FILE);
});

test('renewing a device that was never enrolled is refused', async t => {
  await assert.rejects(world(t).go('renew'), /never enrolled/);
});

test('an unknown device is refused', () => {
  assert.throws(() => withPair(FILE, 'nope', {}), /unknown device/);
});

const withoutAdb = w => { w.deps.adb = async args => { w.adbCalls.push(args); throw new Error('no device'); }; };

test('with no ADB a renewal goes over the home network', async t => {
  const w = world(t);
  await w.go('first');
  const before = parse(w.text).shield.controlToken;
  withoutAdb(w);
  const urls = [];
  const request = w.deps.request;
  w.deps.request = (url, options) => { urls.push(url); return request(url, options); };
  await w.go('renew');
  assert.notEqual(parse(w.text).shield.controlToken, before);
  assert.ok(urls.length && urls.every(url => url.startsWith('http://192.0.2.1:8781/')));
});

test('with no ADB a first pairing is refused, unless the device already holds the pair', async t => {
  const w = world(t);
  withoutAdb(w);
  await assert.rejects(w.go('first'), /needs ADB/);
  assert.equal(w.text, FILE);
  const pair = JSON.parse(readFileSync(join(w.dir, 'shield.json'), 'utf8'));
  w.active = [sha(pair.controlToken), sha(pair.recoveryToken)];
  await w.go('first');
  assert.equal(parse(w.text).shield.controlToken, pair.controlToken);
});

test('a first pairing puts the device setup back afterwards; a renewal does not', async t => {
  const w = world(t);
  const calls = [];
  w.deps.setup = async ({ device, controlToken }, host) => calls.push([device, host, sha(controlToken) === w.active[0]]);
  await w.go('first');
  assert.deepEqual(calls, [['shield', '192.0.2.1', true]]);
  await w.go('renew');
  assert.equal(calls.length, 1);
});
