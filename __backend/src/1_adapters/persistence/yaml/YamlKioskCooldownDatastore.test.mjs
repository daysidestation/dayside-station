// @vitest-environment node
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { YamlKioskCooldownDatastore } from './YamlKioskCooldownDatastore.mjs';

const configService = { getHouseholdPath: (k) => `/h/${k}` };
test('missing file reads as no devices', async () => {
  const repo = new YamlKioskCooldownDatastore({ configService, load: () => null, save: () => {} });
  assert.deepEqual(await repo.read(), { devices: {} });
});
test('malformed cooldown file reads as none and warns', async () => {
  const warns = [];
  const repo = new YamlKioskCooldownDatastore({ configService, load: () => { throw new Error('bad yaml'); }, save: () => {}, logger: { warn: (e, d) => warns.push([e, d]) } });
  assert.deepEqual(await repo.read(), { devices: {} });
  assert.equal(warns[0][0], 'shutdown.cooldowns.unreadable');
});
test('save then read round-trips', async () => {
  const files = {};
  const repo = new YamlKioskCooldownDatastore({ configService, load: (p) => files[p] ?? null, save: (p, d) => { files[p] = structuredClone(d); } });
  const doc = { devices: { portal: { locked_at: 'a', locked_until: 'b', kind: 'k', score: 3, day: '2026-12-17', count_today: 1, released_by: null } } };
  await repo.save(doc);
  assert.ok(Object.keys(files)[0].endsWith('/shutdown/kiosk-cooldowns.yml'));
  assert.deepEqual(await repo.read(), doc);
});
test('non-object device entries are dropped with one warning', async () => {
  const warns = [];
  const repo = new YamlKioskCooldownDatastore({ configService, load: () => ({ devices: { a: null, b: 'x' } }), save: () => {}, logger: { warn: (e, d) => warns.push([e, d]) } });
  assert.deepEqual(await repo.read(), { devices: {} });
  assert.equal(warns.length, 1);
  assert.equal(warns[0][0], 'shutdown.cooldowns.unreadable');
  assert.ok(warns[0][1].reason);
});
test('good entries survive next to dropped ones', async () => {
  const good = { locked_until: 'x' };
  const repo = new YamlKioskCooldownDatastore({ configService, load: () => ({ devices: { a: null, b: good } }), save: () => {}, logger: { warn: () => {} } });
  assert.deepEqual(await repo.read(), { devices: { b: good } });
});
test('wrong-shaped files warn and read as none', async () => {
  for (const raw of ['scalar', 5, { devices: [] }, { devices: 'x' }, []]) {
    const warns = [];
    const repo = new YamlKioskCooldownDatastore({ configService, load: () => raw, save: () => {}, logger: { warn: (e, d) => warns.push([e, d]) } });
    assert.deepEqual(await repo.read(), { devices: {} });
    assert.equal(warns[0]?.[0], 'shutdown.cooldowns.unreadable', JSON.stringify(raw));
  }
});
test('empty file (undefined) reads as no devices without warning', async () => {
  const warns = [];
  const repo = new YamlKioskCooldownDatastore({ configService, load: () => undefined, save: () => {}, logger: { warn: (e) => warns.push(e) } });
  assert.deepEqual(await repo.read(), { devices: {} });
  assert.equal(warns.length, 0);
});
test('the same bad file warns once across reads, and again after it recovers and breaks again', async () => {
  const warns = []; let mode = 'bad';
  const repo = new YamlKioskCooldownDatastore({ configService, load: () => { if (mode === 'bad') throw new Error('bad yaml'); return { devices: {} }; }, save: () => {}, logger: { warn: (e, d) => warns.push([e, d]) } });
  await repo.read(); await repo.read(); await repo.read();
  assert.equal(warns.length, 1);
  mode = 'ok'; await repo.read(); mode = 'bad'; await repo.read();
  assert.equal(warns.length, 2);
});
