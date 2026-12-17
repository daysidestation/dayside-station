// @vitest-environment node
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { KioskCooldownService } from './KioskCooldownService.mjs';

const LA = 'America/Los_Angeles';
function rig(start = '2026-12-17T17:30:00Z', over = {}) {
  let doc = { devices: {} }; let t = Date.parse(start);
  const events = [], logs = [], changed = [];
  const repo = { read: async () => structuredClone(doc), save: async (d) => { doc = structuredClone(d); } };
  const svc = new KioskCooldownService({
    repo, timezone: LA, clock: { now: () => t },
    notify: async (e) => { events.push(e); }, onChanged: () => { changed.push(t); },
    logger: { info: (e, d) => logs.push(['info', e, d]), warn: (e, d) => logs.push(['warn', e, d]) }, ...over,
  });
  return { svc, events, logs, changed, advance: (ms) => { t += ms; }, set: (iso) => { t = Date.parse(iso); }, get t() { return t; } };
}

test('trip stores a 10-minute record and notifies once', async () => {
  const r = rig();
  const rec = await r.svc.trip({ deviceId: 'portal', kind: 'mash', score: 9 });
  assert.equal(rec.locked_until, new Date(r.t + 600000).toISOString());
  assert.equal(rec.count_today, 1);
  assert.deepEqual(r.events, [{ deviceId: 'portal', kind: 'mash', lockedAt: rec.locked_at, lockedUntil: rec.locked_until, hold: false }]);
  assert.equal(r.logs.find((l) => l[1] === 'kiosk.cooldown.started')[2].countToday, 1);
  assert.equal(r.changed.length, 1);
  const a = await r.svc.active('portal', r.t);
  assert.deepEqual(a, { lockedAt: rec.locked_at, lockedUntil: rec.locked_until, kind: 'mash', hold: false, source: 'friction' });
});
test('second trip the same local day is 30 minutes', async () => {
  const r = rig();
  await r.svc.trip({ deviceId: 'portal', kind: 'mash', score: 1 });
  r.advance(11 * 60000);
  const rec = await r.svc.trip({ deviceId: 'portal', kind: 'mash', score: 1 });
  assert.equal(rec.locked_until, new Date(r.t + 1800000).toISOString());
  assert.equal(rec.count_today, 2);
  r.advance(31 * 60000);
  const third = await r.svc.trip({ deviceId: 'portal', kind: 'mash', score: 1 });
  assert.equal(third.locked_until, '2026-12-18T08:00:00.000Z');
  assert.equal(r.events.at(-1).hold, true);
  assert.equal((await r.svc.active('portal')).hold, true);
});
test('count resets on a new local day', async () => {
  const r = rig();
  await r.svc.trip({ deviceId: 'portal', kind: 'k', score: 1 });
  r.set('2026-12-18T08:30:00Z');
  const rec = await r.svc.trip({ deviceId: 'portal', kind: 'k', score: 1 });
  assert.equal(rec.count_today, 1);
  assert.equal(rec.day, '2026-12-18');
});
test('trip while active returns null and does not notify', async () => {
  const r = rig();
  await r.svc.trip({ deviceId: 'portal', kind: 'k', score: 1 });
  assert.equal(await r.svc.trip({ deviceId: 'portal', kind: 'k', score: 1 }), null);
  assert.equal(r.events.length, 1);
});
test('simultaneous trips start only one lockout', async () => {
  const r = rig();
  const res = await Promise.all([1, 2, 3].map((n) => r.svc.trip({ deviceId: 'portal', kind: 'k', score: n })));
  assert.equal(res.filter(Boolean).length, 1);
  assert.equal(r.events.length, 1);
});
test('release ends it early and records released_by', async () => {
  const r = rig();
  await r.svc.trip({ deviceId: 'portal', kind: 'k', score: 1 });
  assert.equal(await r.svc.release({ deviceId: 'portal', actorId: 'parent' }), true);
  assert.equal(await r.svc.active('portal'), null);
  assert.equal(await r.svc.release({ deviceId: 'portal', actorId: 'parent' }), false);
  assert.equal(r.logs.some((l) => l[1] === 'kiosk.cooldown.released'), true);
  assert.equal(r.changed.length, 2);
  // the record stays for the day's count
  r.advance(60000);
  assert.equal((await r.svc.trip({ deviceId: 'portal', kind: 'k', score: 1 })).count_today, 2);
});
test('active is null after lockedUntil', async () => {
  const r = rig();
  await r.svc.trip({ deviceId: 'portal', kind: 'k', score: 1 });
  r.advance(600000);
  assert.equal(await r.svc.active('portal'), null);
  assert.deepEqual(await r.svc.list(r.t), []);
  assert.equal((await r.svc.list(r.t - 1)).length, 1);
});
test('a failing notify does not undo the lockout', async () => {
  const r = rig('2026-12-17T17:30:00Z', { notify: async () => { throw new Error('down'); } });
  const rec = await r.svc.trip({ deviceId: 'portal', kind: 'k', score: 1 });
  assert.ok(rec);
  assert.ok(await r.svc.active('portal'));
  assert.equal(r.logs.some((l) => l[0] === 'warn' && l[1] === 'kiosk.cooldown.notify_failed'), true);
});
test('a failing onChanged does not fail trip or release', async () => {
  const r = rig('2026-12-17T17:30:00Z', { onChanged: () => { throw new Error('x'); } });
  assert.ok(await r.svc.trip({ deviceId: 'portal', kind: 'k', score: 1 }));
  assert.equal(await r.svc.release({ deviceId: 'portal', actorId: 'p' }), true);
});
test('constructor rejects a missing or unknown timezone', () => {
  const repo = { read: async () => ({ devices: {} }), save: async () => {} };
  for (const timezone of [undefined, '', 5, 'Not/AZone']) {
    assert.throws(() => new KioskCooldownService({ repo, timezone }), /timezone/);
  }
});
test('list tolerates a null record from the store', async () => {
  const repo = { read: async () => ({ devices: { portal: null } }), save: async () => {} };
  const svc = new KioskCooldownService({ repo, timezone: LA });
  assert.deepEqual(await svc.list(0), []);
  assert.equal(await svc.active('portal', 0), null);
});
