// __backend/src/1_adapters/persistence/yaml/YamlComposerSongStore.test.mjs
// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { load } from 'js-yaml';
import * as ids from '#system/utils/id.mjs';

import { YamlComposerSongStore as ComposerSongStore } from './YamlComposerSongStore.mjs';

const configService = {
  getUserDir: (id) => path.join(root, id),
  getUserProfile: (id) => (['kc', 'learner1'].includes(id) ? { id } : null),
  getDefaultHouseholdId: () => 'home',
  getHouseholdUsers: () => ['kc', 'learner1'],
  getHouseholdAppConfig: () => ({ composer: { versions_keep: 5, share_tag: 'family' } }),
};
const store = () => new ComposerSongStore({ configService, logger: { info() {}, warn() {}, debug() {} } });
const XML = '<score-partwise><part id="P1"><measure number="1"/></part></score-partwise>';

let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'composer-')); });
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('ComposerSongStore', () => {
  it('returns null list for an unknown user', () => {
    expect(store().list('nobody')).toBeNull();
  });
  it('creates then reads back meta + musicxml', () => {
    const s = store();
    const { id } = s.create('kc', { title: 'My Tune', musicxml: XML, meta: { tags: ['wip'] } });
    expect(id).toMatch(/^[a-z0-9-]{1,64}$/);
    const got = s.get('kc', id);
    expect(got.musicxml).toBe(XML);
    expect(got.meta.title).toBe('My Tune');
    expect(got.meta.revision).toBe(1);
    expect(s.list('kc').map(x => x.id)).toContain(id);
  });
  it('save bumps revision and rotates the prior xml into the versions ring', () => {
    const s = store();
    const { id } = s.create('kc', { title: 'T', musicxml: XML });
    const r = s.save('kc', id, { musicxml: XML + '<!--v2-->', meta: { title: 'T2' }, revision: 1 });
    expect(r.ok).toBe(true);
    expect(r.revision).toBe(2);
    expect(s.get('kc', id).meta.title).toBe('T2');
    // versions ring holds the prior xml
    const versions = s.listVersions('kc', id);
    expect(versions.length).toBe(1);
  });
  it('rejects a stale-revision save as a conflict without writing', () => {
    const s = store();
    const { id } = s.create('kc', { title: 'T', musicxml: XML });
    s.save('kc', id, { musicxml: XML + '<!--v2-->', meta: {}, revision: 1 }); // now rev 2
    const r = s.save('kc', id, { musicxml: XML + '<!--stale-->', meta: {}, revision: 1 });
    expect(r.conflict).toBe(true);
    expect(s.get('kc', id).meta.revision).toBe(2); // unchanged
  });
  it('lists shared songs across users when meta.share is true', () => {
    const s = store();
    const a = s.create('kc', { title: 'Shared', musicxml: XML, meta: { share: true } });
    s.create('learner1', { title: 'Private', musicxml: XML });
    const shared = s.listShared();
    expect(shared.map(x => x.id)).toEqual([a.id]);
  });
  it('rejects a path-traversal id in listVersions (does not leak files outside the composer dir)', () => {
    const s = store();
    const outside = path.join(root, 'kc', 'etc.versions');
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, '1.musicxml'), 'outside');
    expect(s.listVersions('kc', '../../../etc')).toEqual([]);
  });
  it('remove deletes both meta and blob', () => {
    const s = store();
    const { id } = s.create('kc', { title: 'T', musicxml: XML });
    expect(s.get('kc', id)).not.toBeNull();
    expect(s.remove('kc', id)).toBe(true);
    expect(s.get('kc', id)).toBeNull();
  });
});

// Empty XML containers carrying only synthetic title metadata.
const prior = '\uFEFF<?xml version="1.0"?>\r\n<score-partwise version="4.0"><work><work-title>First</work-title></work></score-partwise>\r\n';
const update = { musicxml: '<score-partwise><!-- second --></score-partwise>', revision: 1 };
function fixture(s) {
  const { id } = s.create('learner1', { title: 'Example', musicxml: prior });
  const dir = path.join(root, 'learner1', 'apps', 'piano', 'composer');
  const xml = path.join(dir, id + '.musicxml');
  const meta = path.join(dir, id + '.meta.yml');
  const versions = path.join(dir, id + '.versions');
  const archive = path.join(versions, '1.musicxml');
  return { id, dir, xml, meta, versions, archive };
}

describe('composition deletion', () => {
  it('removes the existing long-suffix pair without deleting older revisions or reporting a missing pair as removed', () => {
    const s = store();
    const { id, dir, xml, meta, archive } = fixture(s);
    const alternate = meta.replace(/\.yml$/, '.yaml');
    fs.renameSync(meta, alternate);
    s.save('learner1', id, update);
    expect(s.remove('learner1', id)).toBe(true);
    expect(fs.existsSync(alternate)).toBe(false);
    expect(fs.existsSync(xml)).toBe(false);
    expect(fs.readFileSync(archive, 'utf8')).toBe(prior);
    expect(fs.readdirSync(dir)).toEqual([id + '.versions']);
    expect(s.remove('learner1', id)).toBe(false);
  });

  it('requires a single verified pair and leaves ambiguous, damaged and linked files untouched', () => {
    const s = store();
    for (const change of [
      ({ meta }) => fs.copyFileSync(meta, meta.replace(/\.yml$/, '.yaml')),
      ({ meta }) => fs.writeFileSync(meta, 'private: ['),
      ({ meta }) => fs.writeFileSync(meta, 'id: other\nrevision: 1'),
      ({ xml }) => fs.writeFileSync(xml, '<score-partwise>'),
      ({ xml }) => fs.unlinkSync(xml),
      ({ meta }) => fs.unlinkSync(meta),
      ({ xml }) => { fs.renameSync(xml, xml + '.old'); fs.symlinkSync(xml + '.old', xml); },
      ({ meta }) => { fs.unlinkSync(meta); fs.symlinkSync('missing', meta); },
    ]) {
      const files = fixture(s);
      change(files);
      const snapshot = () => fs.readdirSync(files.dir).sort().map(name => {
        const file = path.join(files.dir, name);
        return [name, fs.lstatSync(file).isSymbolicLink() ? fs.readlinkSync(file) : fs.readFileSync(file)];
      });
      const before = snapshot();
      expect(() => s.remove('learner1', files.id)).toThrow(/composition/i);
      expect(snapshot()).toEqual(before);
    }
  });

  it('restores both originals after either deletion fails and only acknowledges a complete retry', () => {
    const s = store();
    for (const step of ['metadata', 'score', 'after-score']) {
      const { id, xml, meta, dir } = fixture(s);
      fs.appendFileSync(meta, '# retained comment\n');
      fs.chmodSync(meta, 0o600);
      fs.chmodSync(xml, 0o640);
      const bytes = fs.readFileSync(meta);
      const unlink = fs.unlinkSync;
      const failure = vi.spyOn(fs, 'unlinkSync').mockImplementation(file => {
        if (file !== (step === 'metadata' ? meta : xml)) return unlink(file);
        if (step === 'after-score') unlink(file);
        throw Object.assign(new Error('private'), { code: 'EACCES' });
      });
      expect(() => s.remove('learner1', id)).toThrow(/composition/i);
      failure.mockRestore();
      expect(fs.readFileSync(meta)).toEqual(bytes);
      expect(fs.readFileSync(xml)).toEqual(Buffer.from(prior));
      expect(fs.statSync(meta).mode & 0o777).toBe(0o600);
      expect(fs.statSync(xml).mode & 0o777).toBe(0o640);
      expect(s.remove('learner1', id)).toBe(true);
      expect(fs.readdirSync(dir)).toEqual([]);
    }
  });

  it('retains a private recovery pair if restoration is blocked and prevents a later writer from using the id', () => {
    const s = store();
    const { id, xml, meta, dir } = fixture(s);
    const pending = path.join(dir, id + '.delete-pending.zip');
    const bytes = fs.readFileSync(meta);
    const unlink = fs.unlinkSync;
    const failure = vi.spyOn(fs, 'unlinkSync').mockImplementation(file => {
      if (file !== xml) return unlink(file);
      fs.writeFileSync(meta, 'new owner', { flag: 'wx' });
      throw new Error('interrupted');
    });
    expect(() => s.remove('learner1', id)).toThrow(/composition/i);
    failure.mockRestore();
    expect(fs.readFileSync(meta, 'utf8')).toBe('new owner');
    expect(fs.statSync(pending).mode & 0o777).toBe(0o600);
    const zip = new AdmZip(fs.readFileSync(pending));
    expect(zip.readFile(path.basename(meta))).toEqual(bytes);
    expect(zip.readFile(path.basename(xml))).toEqual(Buffer.from(prior));
    fs.writeFileSync(meta, bytes);
    expect(() => s.remove('learner1', id)).toThrow();
    expect(() => s.save('learner1', id, update)).toThrow();
    fs.unlinkSync(xml);
    fs.unlinkSync(meta);
    vi.spyOn(ids, 'shortId').mockReturnValue(id);
    expect(() => s.create('learner1', { musicxml: prior })).toThrow();
    expect(fs.existsSync(pending)).toBe(true);
  });

  it('does not attach an earlier score to competing metadata during rollback', () => {
    const s = store();
    const { id, xml, meta, dir } = fixture(s);
    const pending = path.join(dir, id + '.delete-pending.zip');
    const unlink = fs.unlinkSync;
    const competing = 'id: ' + id + '\nrevision: 2\n';
    const failure = vi.spyOn(fs, 'unlinkSync').mockImplementation(file => {
      if (file !== pending) return unlink(file);
      fs.writeFileSync(meta, competing, { flag: 'wx' });
      throw new Error('interrupted');
    });
    expect(() => s.remove('learner1', id)).toThrow();
    failure.mockRestore();
    expect(fs.readFileSync(meta, 'utf8')).toBe(competing);
    expect(fs.existsSync(xml)).toBe(false);
    expect(new AdmZip(fs.readFileSync(pending)).readFile(path.basename(xml))).toEqual(Buffer.from(prior));
  });

  it('refuses deletion if the score changes while the recovery copy is being verified', () => {
    const s = store();
    const { id, xml, meta, dir } = fixture(s);
    const pending = path.join(dir, id + '.delete-pending.zip');
    const read = fs.readFileSync;
    const change = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      const bytes = read(file, ...args);
      if (file === pending) fs.writeFileSync(xml, update.musicxml);
      return bytes;
    });
    expect(() => s.remove('learner1', id)).toThrow();
    change.mockRestore();
    expect(fs.existsSync(meta)).toBe(true);
    expect(read(xml, 'utf8')).toBe(update.musicxml);
    expect(new AdmZip(read(pending)).readFile(path.basename(xml))).toEqual(Buffer.from(prior));
  });

  it('retains a newer revision written while comparing the live score with the delete backup', () => {
    const s = store();
    const { id, dir, xml, meta } = fixture(s);
    const pending = path.join(dir, id + '.delete-pending.zip');
    const read = fs.readFileSync;
    const original = read(meta);
    const replacement = JSON.stringify({ ...load(original.toString()), revision: 2, title: 'Updated' });
    let changed = false;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      const content = read(file, ...args);
      if (!changed && file === xml && fs.existsSync(pending)) {
        changed = true;
        fs.writeFileSync(meta, replacement);
      }
      return content;
    });
    try {
      expect(() => s.remove('learner1', id)).toThrow();
    } finally {
      spy.mockRestore();
    }
    expect(changed).toBe(true);
    expect(read(meta, 'utf8')).toBe(replacement);
    expect(read(xml, 'utf8')).toBe(prior);
    expect(new AdmZip(read(pending)).readFile(path.basename(meta))).toEqual(original);
  });

  it('refuses if the validated metadata was replaced before the recovery snapshot', () => {
    const s = store();
    const { id, xml, meta } = fixture(s);
    const replacement = 'id: another-owner\nrevision: 2\n';
    const read = fs.readFileSync;
    let replaced = false;
    const change = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      const bytes = read(file, ...args);
      if (!replaced && file === xml) { replaced = true; fs.writeFileSync(meta, replacement); }
      return bytes;
    });
    expect(() => s.remove('learner1', id)).toThrow();
    change.mockRestore();
    expect(read(meta, 'utf8')).toBe(replacement);
    expect(read(xml, 'utf8')).toBe(prior);
  });

  it('keeps the live pair intact when recovery verification fails', () => {
    const s = store();
    const { id, xml, meta, dir } = fixture(s);
    const pending = path.join(dir, id + '.delete-pending.zip');
    const read = fs.readFileSync;
    const bytes = read(meta);
    const failure = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) =>
      file === pending ? Buffer.from('incomplete') : read(file, ...args));
    expect(() => s.remove('learner1', id)).toThrow();
    failure.mockRestore();
    expect(read(meta)).toEqual(bytes);
    expect(read(xml, 'utf8')).toBe(prior);
  });
});

describe('composition preservation', () => {
  it('retains the exact prior bytes and metadata extensions when a revision advances', () => {
    const s = new ComposerSongStore({ configService, logger: {} });
    const { id, xml, meta, archive } = fixture(s);
    const alternate = meta.replace(/\.yml$/, '.yaml');
    fs.appendFileSync(meta, '\neditorHint: retained\n');
    fs.renameSync(meta, alternate);
    fs.chmodSync(alternate, 0o600);
    fs.chmodSync(xml, 0o600);
    expect(s.save('learner1', id, update)).toEqual({ ok: true, revision: 2 });
    expect(fs.readFileSync(archive)).toEqual(Buffer.from(prior));
    expect(fs.readFileSync(xml, 'utf8')).toBe(update.musicxml);
    expect(fs.existsSync(meta)).toBe(false);
    expect(s.get('learner1', id).meta).toMatchObject({ id, revision: 2, editorHint: 'retained' });
    for (const file of [xml, alternate, archive]) expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('refuses to replace damaged or unreadable scores and leaves the last revision intact', () => {
    const s = new ComposerSongStore({ configService, logger: {} });
    const { id, xml, meta, versions } = fixture(s);
    const original = fs.readFileSync(meta);
    for (const bytes of [
      Buffer.alloc(0), Buffer.from('private: invalid'), Buffer.from('<score-partwise>'),
      Buffer.from('<score-partwise><work></score-partwise>'), Buffer.from('<unrelated/>'),
      Buffer.concat([Buffer.from('<score-partwise>'), Buffer.from([255]), Buffer.from('</score-partwise>')]),
    ]) {
      fs.writeFileSync(xml, bytes);
      expect(() => s.save('learner1', id, update)).toThrow();
      expect(fs.readFileSync(xml)).toEqual(bytes);
      expect(fs.readFileSync(meta)).toEqual(original);
    }
    fs.unlinkSync(xml);
    expect(() => s.save('learner1', id, update)).toThrow();
    expect(fs.existsSync(xml)).toBe(false);
    fs.symlinkSync('absent', xml);
    expect(() => s.save('learner1', id, update)).toThrow();
    expect(fs.readlinkSync(xml)).toBe('absent');
    expect(fs.existsSync(versions)).toBe(false);
    expect(fs.readFileSync(meta)).toEqual(original);
  });

  it('never treats a permission failure as a missing version', () => {
    const s = store();
    const { id, xml, meta, archive } = fixture(s);
    const read = fs.readFileSync;
    const original = read(meta);
    const failure = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      if (file === xml) throw Object.assign(new Error('private'), { code: 'EACCES' });
      return read(file, ...args);
    });
    expect(() => s.save('learner1', id, update)).toThrow();
    failure.mockRestore();
    expect(read(xml, 'utf8')).toBe(prior);
    expect(read(meta)).toEqual(original);
    expect(fs.existsSync(archive)).toBe(false);
  });

  it('rejects stale, missing and mistyped revisions before rotating history', () => {
    const s = store();
    const { id, xml, meta, versions } = fixture(s);
    const original = fs.readFileSync(meta);
    for (const revision of [0, '1', null, undefined]) {
      expect(s.save('learner1', id, { ...update, revision })).toMatchObject({
        conflict: true, current: { id, revision: 1 },
      });
    }
    expect(fs.readFileSync(xml, 'utf8')).toBe(prior);
    expect(fs.readFileSync(meta)).toEqual(original);
    expect(fs.existsSync(versions)).toBe(false);
  });

  it('refuses malformed or conflicting metadata without saving a new score', () => {
    const s = store();
    const { id, xml, meta, versions } = fixture(s);
    const original = fs.readFileSync(meta);
    for (const raw of ['private: [', '', '[]', 'false', 'null', '{}',
      JSON.stringify({ id: 'different', revision: 1 }), JSON.stringify({ id, revision: '1' })]) {
      fs.writeFileSync(meta, raw);
      expect(() => s.save('learner1', id, update)).toThrow();
      expect(fs.readFileSync(meta, 'utf8')).toBe(raw);
    }
    fs.writeFileSync(meta, original);
    fs.writeFileSync(meta.replace(/\.yml$/, '.yaml'), original);
    expect(() => s.save('learner1', id, update)).toThrow();
    expect(fs.readFileSync(xml, 'utf8')).toBe(prior);
    expect(fs.existsSync(versions)).toBe(false);
  });

  it('retains conflicting revision archives and refuses a damaged proposed replacement', () => {
    const s = store();
    const { id, xml, meta, versions, archive } = fixture(s);
    expect(() => s.save('learner1', id, { ...update, musicxml: '<score-partwise>' })).toThrow();
    fs.mkdirSync(versions, { recursive: true });
    fs.writeFileSync(archive, 'other revision');
    expect(() => s.save('learner1', id, update)).toThrow();
    expect(fs.readFileSync(archive, 'utf8')).toBe('other revision');
    expect(fs.readFileSync(xml, 'utf8')).toBe(prior);
    expect(load(fs.readFileSync(meta, 'utf8')).revision).toBe(1);
  });

  it('recovers the old score after failed metadata publication and only then prunes on successful retry', () => {
    const s = new ComposerSongStore({
      configService: { ...configService, getHouseholdAppConfig: () => ({ composer: { versions_keep: 1 } }) },
      logger: {},
    });
    const { id, xml, meta, archive, versions } = fixture(s);
    s.save('learner1', id, update);
    const next = { revision: 2, musicxml: '<score-partwise><!-- third --></score-partwise>' };
    const rename = fs.renameSync;
    const failure = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === meta) throw Object.assign(new Error('interrupted'), { code: 'EIO' });
      return rename(from, to);
    });
    expect(() => s.save('learner1', id, next)).toThrow();
    failure.mockRestore();
    expect(fs.readFileSync(xml, 'utf8')).toBe(update.musicxml);
    expect(fs.readFileSync(archive, 'utf8')).toBe(prior);
    expect(s.get('learner1', id).meta.revision).toBe(2);
    expect(s.save('learner1', id, next)).toEqual({ ok: true, revision: 3 });
    expect(fs.readdirSync(versions)).toEqual(['2.musicxml']);
    expect(fs.readFileSync(path.join(versions, '2.musicxml'), 'utf8')).toBe(update.musicxml);
  });

  it('cannot reuse a generated id belonging to a different record', () => {
    const s = store();
    const { id, xml, meta } = fixture(s);
    const original = fs.readFileSync(meta);
    vi.spyOn(ids, 'shortId').mockReturnValue(id);
    expect(() => s.create('learner1', { title: 'Another', musicxml: update.musicxml })).toThrow();
    expect(fs.readFileSync(meta)).toEqual(original);
    expect(fs.readFileSync(xml, 'utf8')).toBe(prior);
  });

  it('keeps both versions when the score changes during the archive readback', () => {
    const s = store();
    const { id, xml, meta, archive } = fixture(s);
    const other = '<score-partwise><!-- separate editor --></score-partwise>';
    const original = fs.readFileSync(meta);
    const read = fs.readFileSync;
    const changed = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      const data = read(file, ...args);
      if (file === archive) fs.writeFileSync(xml, other);
      return data;
    });
    expect(() => s.save('learner1', id, update)).toThrow();
    changed.mockRestore();
    expect(read(archive, 'utf8')).toBe(prior);
    expect(read(xml, 'utf8')).toBe(other);
    expect(read(meta)).toEqual(original);
    expect(() => s.save('learner1', id, update)).toThrow();
  });

  it('leaves the committed pair intact after an error reported after the metadata rename', () => {
    const s = store();
    const { id, xml, meta, archive } = fixture(s);
    const rename = fs.renameSync;
    const failure = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      rename(from, to);
      if (to === meta) throw Object.assign(new Error('uncertain'), { code: 'EIO' });
    });
    expect(() => s.save('learner1', id, update)).toThrow();
    failure.mockRestore();
    expect(load(fs.readFileSync(meta, 'utf8')).revision).toBe(2);
    expect(fs.readFileSync(xml, 'utf8')).toBe(update.musicxml);
    expect(fs.readFileSync(archive, 'utf8')).toBe(prior);
    expect(s.save('learner1', id, update)).toMatchObject({ conflict: true, current: { revision: 2 } });
  });

  it('refuses to publish if archive verification fails and safely supports zero retention', () => {
    const s = new ComposerSongStore({
      configService: { ...configService, getHouseholdAppConfig: () => ({ composer: { versions_keep: 0 } }) },
      logger: {},
    });
    const { id, xml, archive } = fixture(s);
    const read = fs.readFileSync;
    const failure = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      if (file === archive) throw Object.assign(new Error('unreadable'), { code: 'EIO' });
      return read(file, ...args);
    });
    expect(() => s.save('learner1', id, update)).toThrow();
    failure.mockRestore();
    expect(read(xml, 'utf8')).toBe(prior);
    expect(read(archive, 'utf8')).toBe(prior);
    expect(s.save('learner1', id, update)).toEqual({ ok: true, revision: 2 });
    expect(s.listVersions('learner1', id)).toEqual([]);
  });

  it('uses the default limit for an invalid negative retention count', () => {
    const s = new ComposerSongStore({
      configService: { ...configService, getHouseholdAppConfig: () => ({ composer: { versions_keep: -1 } }) },
      logger: {},
    });
    const { id } = fixture(s);
    for (let revision = 1; revision <= 6; revision++) s.save('learner1', id, { ...update, revision });
    expect(s.listVersions('learner1', id).sort()).toEqual([2, 3, 4, 5, 6].map(n => n + '.musicxml'));
  });
});
