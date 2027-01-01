// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { DevicePackages } from './DevicePackages.mjs';

const digest = 'a'.repeat(64);
let folder, packages, now;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'packages-')); now = Date.now(); packages = new DevicePackages({ folder, keepMs: 1000, clock: { now: () => now } }); });
afterEach(() => rmSync(folder, { recursive: true, force: true }));
const add = (at, words, id = 'den-tv', name = digest) => packages.add(id, name, at, Readable.from([Buffer.from(words)]));

it('puts the parts together, and says where to go on when one does not follow', async () => {
  expect(await add(0, 'one ')).toEqual({ ok: true, size: 4 });
  expect(await add(9, 'three')).toEqual({ ok: false, error: 'not_next', size: 4 });
  expect(await add(4, 'two')).toEqual({ ok: true, size: 7 });
  const { size, stream } = packages.open('den-tv', digest);
  expect([size, await text(stream)]).toEqual([7, 'one two']);
});

it('keeps one package for each device, for a while, and gives it to that device only', async () => {
  await add(0, 'old');
  await add(0, 'new', 'den-tv', 'b'.repeat(64));
  expect(packages.open('den-tv', digest)).toBe(null);
  expect(packages.open('office-tv', 'b'.repeat(64))).toBe(null);
  now += 5000;
  expect(packages.open('den-tv', 'b'.repeat(64))).toBe(null);
});

it('takes no other name for a file', async () => {
  for (const [id, name] of [['../x', digest], ['den-tv', '../../x'], ['den-tv', undefined]]) {
    expect(await packages.add(id, name ?? null, 0, Readable.from(['x']))).toEqual({ ok: false, error: 'invalid' });
    expect(packages.open(id, name)).toBe(null);
  }
});
