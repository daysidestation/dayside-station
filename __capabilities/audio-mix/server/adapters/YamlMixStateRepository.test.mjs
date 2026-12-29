import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, readdirSync, existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { YamlMixStateRepository } from './YamlMixStateRepository.mjs';

let root;
let base;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'audio-mix-repo-'));
  base = join(root, 'state', 'audio-mix');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const record = { deviceId: 'screen-a', revision: 3, channels: { master: { level: 70, muted: false } }, migrated: false };

describe('YamlMixStateRepository', () => {
  it('round-trips a record', async () => {
    const repo = new YamlMixStateRepository({ basePath: base });
    await repo.save(record);
    expect(existsSync(join(base, 'devices', 'screen-a.yml'))).toBe(true);
    expect(await repo.load('screen-a')).toEqual(record);
  });

  it('load of a missing id is null', async () => {
    expect(await new YamlMixStateRepository({ basePath: base }).load('screen-b')).toBeNull();
  });

  it('a corrupt device file loads as unreadable and warns; a save keeps its bytes aside (DS2)', async () => {
    const logger = { warn: vi.fn(), info: vi.fn() };
    const repo = new YamlMixStateRepository({ basePath: base, logger });
    mkdirSync(join(base, 'devices'), { recursive: true });
    writeFileSync(join(base, 'devices', 'screen-a.yml'), 'channels: [unclosed\n  : : bad');
    expect(await repo.load('screen-a')).toEqual({ unreadable: true });
    expect(readdirSync(join(base, 'devices'))).toEqual(['screen-a.yml']);
    expect(logger.warn).toHaveBeenCalledWith('audio-mix.state.unreadable', { deviceId: 'screen-a' });
    await repo.save(record);
    expect(await repo.load('screen-a')).toEqual(record);
    const kept = readdirSync(join(base, 'devices')).filter((name) => name.includes('.unreadable-'));
    expect(kept).toHaveLength(1);
    expect(readFileSync(join(base, 'devices', kept[0]), 'utf8')).toBe('channels: [unclosed\n  : : bad');
  });

  it('trims stored as a list are never replaced (DS2)', async () => {
    mkdirSync(base, { recursive: true });
    const file = join(base, 'content-trims.yml');
    writeFileSync(file, '- plex:1\n- -4\n');
    const repo = new YamlMixStateRepository({ basePath: base, logger: { warn: vi.fn() } });
    expect(await repo.loadContentTrims()).toEqual({});
    expect(await repo.setContentTrim('plex:2', -3)).toEqual({ ok: false, code: 'TRIMS_UNREADABLE' });
    expect(await repo.mergeContentTrims({ 'plex:2': -3 })).toEqual({ added: 0 });
    expect(readFileSync(file, 'utf8')).toBe('- plex:1\n- -4\n');
  });

  it('a device file that is not a mapping loads as unreadable and warns', async () => {
    const logger = { warn: vi.fn(), info: vi.fn() };
    const repo = new YamlMixStateRepository({ basePath: base, logger });
    mkdirSync(join(base, 'devices'), { recursive: true });
    writeFileSync(join(base, 'devices', 'screen-a.yml'), '- 1\n- 2\n');
    expect(await repo.load('screen-a')).toEqual({ unreadable: true });
    expect(logger.warn).toHaveBeenCalledWith('audio-mix.state.unreadable', { deviceId: 'screen-a' });
  });

  it('refuses unsafe device ids and writes nothing', async () => {
    const repo = new YamlMixStateRepository({ basePath: base });
    await expect(repo.save({ ...record, deviceId: '../x' })).rejects.toThrow();
    await expect(repo.load('a/b')).rejects.toThrow();
    await expect(repo.save({ ...record, deviceId: 'browser:abc' })).rejects.toThrow();
    await expect(repo.save({ ...record, deviceId: '' })).rejects.toThrow();
    expect(readdirSync(root)).toEqual([]);
  });

  it('content trims: missing is empty; merge never overwrites', async () => {
    const repo = new YamlMixStateRepository({ basePath: base });
    expect(await repo.loadContentTrims()).toEqual({});
    expect(await repo.mergeContentTrims({ 'plex:show:9': -4 })).toEqual({ added: 1 });
    expect(await repo.mergeContentTrims({ 'plex:show:9': -9, 'plex:77': -2 })).toEqual({ added: 1 });
    expect(await repo.loadContentTrims()).toEqual({ 'plex:show:9': -4, 'plex:77': -2 });
  });

  it('content trims: `replaces` overwrites a trim only while it holds a listed earlier value, and removes one the new import drops', async () => {
    const repo = new YamlMixStateRepository({ basePath: base });
    await repo.mergeContentTrims({ 'plex:1': 12, 'plex:2': 12, 'plex:3': -60, 'plex:4': 3, 'plex:5': 12 });
    const r = await repo.mergeContentTrims(
      { 'plex:1': -3.1, 'plex:2': 2, 'plex:4': 1, 'plex:6': -2 },
      { replaces: { 'plex:1': [12], 'plex:2': [11.9, 12], 'plex:3': [-60], 'plex:4': [12], 'plex:5': [9] } },
    );
    expect(r).toEqual({ added: 1, replaced: 2, removed: 1 });
    expect(await repo.loadContentTrims()).toEqual({
      'plex:1': -3.1, 'plex:2': 2, // held the earlier import's value: replaced
      'plex:4': 3, // changed since (3 is not 12): kept
      'plex:5': 12, // listed value does not match: kept
      'plex:6': -2, // new
    }); // plex:3 held the earlier value and the new import has none: removed
  });

  it('content trims: bad values are skipped and out-of-range ones clamped', async () => {
    const repo = new YamlMixStateRepository({ basePath: base });
    expect(await repo.mergeContentTrims({ a: 'x', b: -90, '': -3 })).toEqual({ added: 1 });
    expect(await repo.loadContentTrims()).toEqual({ b: -60 });
  });

  it('serializes concurrent writes', async () => {
    const repo = new YamlMixStateRepository({ basePath: base });
    await Promise.all([repo.mergeContentTrims({ a: -1 }), repo.mergeContentTrims({ b: -2 }), repo.mergeContentTrims({ c: -3 })]);
    expect(await repo.loadContentTrims()).toEqual({ a: -1, b: -2, c: -3 });
  });

  it('a corrupt content-trims file reads as empty, warns once, and is never overwritten', async () => {
    mkdirSync(base, { recursive: true });
    const file = join(base, 'content-trims.yml');
    writeFileSync(file, 'plex:1: [unclosed\n  - : :\n');
    const logger = { warn: vi.fn(), info: vi.fn() };
    const repo = new YamlMixStateRepository({ basePath: base, logger });
    expect(await repo.loadContentTrims()).toEqual({});
    expect(await repo.loadContentTrims()).toEqual({});
    expect(logger.warn.mock.calls.filter(([e]) => e === 'audio-mix.content-trims.unreadable')).toHaveLength(1);
    expect(await repo.mergeContentTrims({ 'plex:2': -3 })).toEqual({ added: 0 });
    expect(readFileSync(file, 'utf8')).toBe('plex:1: [unclosed\n  - : :\n');
  });

  it('keeps the trims in memory and still sees a hand edit of the file', async () => {
    const repo = new YamlMixStateRepository({ basePath: base });
    await repo.mergeContentTrims({ a: -1 });
    expect(await repo.loadContentTrims()).toEqual({ a: -1 });
    const first = await repo.loadContentTrims();
    first.a = -50; // callers get a copy
    expect(await repo.loadContentTrims()).toEqual({ a: -1 });
    writeFileSync(join(base, 'content-trims.yml'), 'a: -1\nb: -7\n');
    expect(await repo.loadContentTrims()).toEqual({ a: -1, b: -7 });
  });
  it('content trims: setContentTrim writes one selector (clamped) and answers the previous value', async () => {
    const repo = new YamlMixStateRepository({ basePath: base });
    await repo.mergeContentTrims({ 'plex:show:9': -19.1, 'plex:1': -2 });
    expect(await repo.setContentTrim('plex:show:9', 3.25)).toEqual({ ok: true, previous: -19.1, db: 3.25 });
    expect(await repo.setContentTrim('plex:show:8', 40)).toEqual({ ok: true, previous: null, db: 20 });
    expect(await repo.loadContentTrims()).toEqual({ 'plex:show:9': 3.25, 'plex:1': -2, 'plex:show:8': 20 });
  });

  it('content trims: setContentTrim never overwrites an unreadable file', async () => {
    const logger = { warn: vi.fn(), info: vi.fn() };
    mkdirSync(base, { recursive: true });
    writeFileSync(join(base, 'content-trims.yml'), 'a: [unclosed\n');
    const repo = new YamlMixStateRepository({ basePath: base, logger });
    expect(await repo.setContentTrim('plex:show:9', 0)).toEqual({ ok: false, code: 'TRIMS_UNREADABLE' });
    expect(readFileSync(join(base, 'content-trims.yml'), 'utf8')).toBe('a: [unclosed\n');
  });
});
