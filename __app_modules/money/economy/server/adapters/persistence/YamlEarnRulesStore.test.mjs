// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { YamlEarnRulesStore } from "./YamlEarnRulesStore.mjs";
import { EarnRulesService } from '../../application/EarnRulesService.mjs';

const silent = { info() {}, warn() {}, error() {}, debug() {} };

describe('YamlEarnRulesStore', () => {
  let root;
  let store;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'earn-rules-'));
    store = new YamlEarnRulesStore({ configService: { getHouseholdPath: (rel) => path.join(root, rel) }, logger: silent });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const doc = (revision) => ({ revision, revisedAt: '2026-09-26T16:00:00.000Z', revisedBy: 'parent', currency: 'silver', rules: [{ id: 'green-day', kind: 'day-met', reward: { silver: revision, gems: 0 } }], users: {} });

  it('reads null before anything is written', async () => {
    expect(await store.read()).toBeNull();
    expect(await store.history()).toEqual([]);
  });

  it('round-trips the current document at economy/earn-rules.yml', async () => {
    await store.write(doc(1), { previous: { revision: 0 } });
    expect(await store.read()).toEqual(doc(1));
    expect(fs.existsSync(path.join(root, 'economy', 'earn-rules.yml'))).toBe(true);
  });

  it('archives each replaced revision (never the unwritten revision 0) and lists history newest first', async () => {
    await store.write(doc(1), { previous: { revision: 0 } });
    await store.write(doc(2), { previous: doc(1) });
    await store.write(doc(3), { previous: doc(2) });
    expect((await store.history()).map((d) => d.revision)).toEqual([2, 1]);
    expect(fs.readdirSync(path.join(root, 'economy', 'earn-rules.history')).sort()).toEqual(['0001.yml', '0002.yml']);
  });

  it('a corrupt file reads as an error, not as "no rules" — silently paying defaults would be wrong', async () => {
    fs.mkdirSync(path.join(root, 'economy'), { recursive: true });
    fs.writeFileSync(path.join(root, 'economy', 'earn-rules.yml'), 'rules: [unclosed');
    await expect(store.read()).rejects.toThrow(/earn-rules/);
  });

  const service = () => new EarnRulesService({
    store, clock: () => new Date('2026-09-26T16:00:00.000Z'), logger: silent,
  });
  const current = () => path.join(root, 'economy', 'earn-rules.yml');
  const archive = name => path.join(root, 'economy', 'earn-rules.history', name);

  it('keeps old award metadata and effective rates across a scheduled revision', async () => {
    const old = doc(1);
    old.rules[0].gem = { category: 'participation' };
    old.note = 'archive me';
    fs.mkdirSync(path.dirname(current()), { recursive: true });
    fs.writeFileSync(current(), JSON.stringify(old), { mode: 0o600 });
    const next = await service().replace({
      doc: { ...doc(2), baseRevision: 1, effectiveFrom: '2026-09-28' },
      actorId: 'editor', nextMonday: () => '2026-09-28',
    });
    expect(next.revision).toBe(2);
    expect((await service().get('2026-09-27')).rules[0]).toMatchObject({
      reward: { silver: 1 }, award: { category: 'participation' },
    });
    expect((await service().get('2026-09-28')).rules[0].reward.silver).toBe(2);
    expect((await store.history())[0]).toMatchObject({ revision: 1, note: old.note });
    expect(fs.statSync(current()).mode & 0o777).toBe(0o600);
  });

  it('preserves the public validation error for a readable non-list without replacing it', async () => {
    fs.mkdirSync(path.dirname(current()), { recursive: true });
    fs.writeFileSync(current(), 'rules: {}');
    await expect(service().get()).rejects.toMatchObject({
      code: 'INVALID_EARN_RULES', message: 'rules must be a list',
    });
    expect(fs.readFileSync(current(), 'utf8')).toBe('rules: {}');
  });

  it('refuses default pricing or replacement when the stored earn rules cannot be trusted', async () => {
    fs.mkdirSync(path.dirname(current()), { recursive: true });
    for (const raw of [
      '', 'null', 'false', '[]', '{}', 'private: [', JSON.stringify({ ...doc(1), revision: '1' }),
      JSON.stringify({ ...doc(1), revision: -1 }), JSON.stringify({ ...doc(1), rules: {} }),
      JSON.stringify({ ...doc(1), rules: [null] }), JSON.stringify({ ...doc(1), users: [] }),
    ]) {
      fs.writeFileSync(current(), raw);
      await expect(store.read()).rejects.toThrow();
      await expect(service().get()).rejects.toThrow();
      await expect(service().replace({ doc: doc(2), actorId: 'editor' })).rejects.toThrow();
      await expect(store.write(doc(2), { previous: doc(1) })).rejects.toThrow();
      expect(fs.readFileSync(current(), 'utf8')).toBe(raw);
      expect(fs.existsSync(archive('0001.yml'))).toBe(false);
    }
  });

  it('stops a stale edit and an archive collision before replacing either revision', async () => {
    await store.write(doc(1));
    const other = new YamlEarnRulesStore({ configService: { getHouseholdPath: rel => path.join(root, rel) }, logger: silent });
    const seen = await other.read();
    await store.write(doc(2), { previous: doc(1) });
    const contents = fs.readFileSync(current(), 'utf8');
    await expect(other.write({ ...doc(2), revisedBy: 'other' }, { previous: seen }))
      .rejects.toMatchObject({ code: 'STALE_RULES' });
    const sameNumber = { ...doc(2), revisedBy: 'another' };
    await expect(store.write(doc(3), { previous: sameNumber })).rejects.toMatchObject({ code: 'STALE_RULES' });
    for (const raw of ['private: [', JSON.stringify(sameNumber), JSON.stringify(doc(7))]) {
      fs.writeFileSync(archive('0002.yml'), raw);
      await expect(store.write(doc(3), { previous: doc(2) })).rejects.toThrow();
      expect(fs.readFileSync(archive('0002.yml'), 'utf8')).toBe(raw);
      expect(fs.readFileSync(current(), 'utf8')).toBe(contents);
    }
    await expect(store.history()).rejects.toThrow();
  });

  it('retains the exact archived revision on retry after current-file publication fails', async () => {
    await store.write(doc(1));
    const rename = fs.renameSync;
    const failure = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === current()) throw Object.assign(new Error('interrupted'), { code: 'EIO' });
      return rename(from, to);
    });
    await expect(store.write(doc(2), { previous: doc(1) })).rejects.toThrow();
    failure.mockRestore();
    expect(await store.read()).toEqual(doc(1));
    const file = archive('0001.yml');
    fs.appendFileSync(file, '\n# archived\n');
    const preserved = fs.readFileSync(file, 'utf8');
    await store.write(doc(2), { previous: doc(1) });
    expect(fs.readFileSync(file, 'utf8')).toBe(preserved);
    expect(await store.read()).toEqual(doc(2));
  });

  it('protects dangling links, extension conflicts and read failures without exposing file contents', async () => {
    fs.mkdirSync(path.dirname(current()), { recursive: true });
    fs.symlinkSync('missing.yml', current());
    await expect(store.write(doc(1))).rejects.toThrow();
    expect(fs.readlinkSync(current())).toBe('missing.yml');
    fs.unlinkSync(current());
    const alternate = path.join(root, 'economy', 'earn-rules.yaml');
    fs.writeFileSync(alternate, JSON.stringify(doc(1)));
    await expect(service().get()).rejects.toThrow();
    expect(fs.existsSync(current())).toBe(false);
    fs.renameSync(alternate, current());
    const read = fs.readFileSync;
    vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
      if (name === current()) throw Object.assign(new Error('private'), { code: 'EACCES' });
      return read(name, ...args);
    });
    await expect(service().get()).rejects.toMatchObject({ message: expect.not.stringContaining('private') });
    await expect(store.write(doc(2), { previous: doc(1) })).rejects.toThrow();
    expect(read(current(), 'utf8')).toBe(JSON.stringify(doc(1)));
  });

  it('archives the built-in revision for a first scheduled edit and refuses inaccessible history', async () => {
    await service().replace({
      doc: { ...doc(1), baseRevision: 0, effectiveFrom: '2026-09-28' },
      actorId: 'editor', nextMonday: () => '2026-09-28',
    });
    expect((await store.history()).map(row => row.revision)).toEqual([0]);
    expect((await service().get('2026-09-27')).revision).toBe(0);
    const list = fs.readdirSync;
    vi.spyOn(fs, 'readdirSync').mockImplementation((dir, ...args) => {
      if (dir === path.dirname(archive('0000.yml'))) throw Object.assign(new Error('private'), { code: 'EIO' });
      return list(dir, ...args);
    });
    await expect(service().get('2026-09-27')).rejects.toMatchObject({
      code: 'CONFIG_UNREADABLE', message: expect.not.stringContaining('private'),
    });
  });

  it('distinguishes a missing current revision from a new installation', async () => {
    await store.write(doc(1));
    await store.write(doc(2), { previous: doc(1) });
    fs.unlinkSync(current());
    await expect(service().get()).rejects.toMatchObject({ code: 'CONFIG_UNREADABLE' });
    await expect(store.write(doc(1))).rejects.toThrow();
    expect(fs.existsSync(current())).toBe(false);
    expect(await store.history()).toEqual([doc(1)]);
  });

  it('refuses to publish over a current file older than the retained history', async () => {
    await store.write(doc(1));
    fs.mkdirSync(path.dirname(archive('0002.yml')), { recursive: true });
    fs.writeFileSync(archive('0002.yml'), JSON.stringify(doc(2)));
    await expect(store.write(doc(2), { previous: doc(1) })).rejects.toThrow();
    expect(fs.existsSync(archive('0001.yml'))).toBe(false);
    expect(await store.read()).toEqual(doc(1));
    expect(await store.history()).toEqual([doc(2)]);
  });

  it('retries a first scheduled edit if only the unchanged default was archived', async () => {
    const edit = {
      doc: { ...doc(1), baseRevision: 0, effectiveFrom: '2026-09-28' },
      actorId: 'editor', nextMonday: () => '2026-09-28',
    };
    const rename = fs.renameSync;
    const failed = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === current()) throw Object.assign(new Error('interrupted'), { code: 'EIO' });
      return rename(from, to);
    });
    await expect(service().replace(edit)).rejects.toThrow();
    failed.mockRestore();
    expect(fs.existsSync(current())).toBe(false);
    const initial = fs.readFileSync(archive('0000.yml'), 'utf8');
    await expect(service().replace(edit)).resolves.toMatchObject({ revision: 1 });
    expect(fs.readFileSync(archive('0000.yml'), 'utf8')).toBe(initial);
  });
});
