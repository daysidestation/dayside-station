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
