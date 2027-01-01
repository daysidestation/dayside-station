// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { keepUnreadableCopy, loadYamlCachedEntry, loadYamlForUpdate, resolveYamlPath, resolveYamlPathStrict, saveYaml, saveYamlToPathAtomic, selectFromYamlCached } from './FileIO.mjs';

describe('reading a document that will be written back (SD04.3)', () => {
  let dir; let file; let base;
  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'for-update-')); base = path.join(dir, 'sub', 'doc'); file = `${base}.yml`; mkdirSync(path.dirname(file)); });
  afterEach(() => { try { chmodSync(path.dirname(file), 0o755); } catch { /* gone */ } rmSync(dir, { recursive: true, force: true }); });

  it('answers not found only for an absent file', () => {
    expect(loadYamlForUpdate(base, Array.isArray)).toEqual({ found: false, file: null, value: undefined });
    writeFileSync(file, '[]\n');
    expect(loadYamlForUpdate(base, Array.isArray)).toEqual({ found: true, file, value: [] });
  });

  it.each(['.yml', '.yaml'])('refuses a dangling %s link with or without an explicit suffix', suffix => {
    const link = base + suffix;
    symlinkSync('absent.yml', link);
    for (const target of [base, link]) {
      const error = expect.objectContaining({ code: 'YAML_DANGLING_LINK', file: link });
      expect(() => loadYamlForUpdate(target, Array.isArray)).toThrow(error);
      expect(() => resolveYamlPathStrict(target)).toThrow(error);
      expect(() => loadYamlCachedEntry(target)).toThrow(error);
      expect(() => selectFromYamlCached(target, value => value)).toThrow(error);
      expect(resolveYamlPath(target)).toBeNull();
    }
    expect(readlinkSync(link)).toBe('absent.yml');
  });

  it('does not skip a broken preferred extension to update a different document', () => {
    const alternate = base + '.yaml';
    writeFileSync(alternate, '[prior]');
    symlinkSync('absent.yml', file);
    expect(() => loadYamlForUpdate(base, Array.isArray)).toThrow(expect.objectContaining({ code: 'YAML_DANGLING_LINK', file }));
    expect(loadYamlForUpdate(alternate, Array.isArray)).toEqual({ found: true, file: alternate, value: ['prior'] });
    expect(resolveYamlPath(base)).toBe(alternate);
    expect(readlinkSync(file)).toBe('absent.yml');
  });

  it('retains strict read access to a resolvable link', () => {
    writeFileSync(path.join(dir, 'source.yml'), '[prior]');
    symlinkSync('../source.yml', file);
    expect(loadYamlForUpdate(base, Array.isArray)).toEqual({ found: true, file, value: ['prior'] });
    expect(loadYamlCachedEntry(base)).toEqual({ found: true, file, value: ['prior'] });
    expect(() => loadYamlForUpdate(base, Array.isArray, { rejectLinks: true }))
      .toThrow(expect.objectContaining({ code: 'YAML_LINK', file }));
  });

  it.each(['.yml', '.yaml'])('leaves a linked %s document intact even if it appears after the read', suffix => {
    const link = base + suffix;
    const target = path.join(dir, 'source.yml');
    writeFileSync(target, '[prior]');
    expect(loadYamlForUpdate(base, Array.isArray)).toMatchObject({ found: false });
    symlinkSync('../source.yml', link);
    for (const save of [saveYaml, saveYamlToPathAtomic]) {
      expect(() => save(link, ['replacement'])).toThrow(expect.objectContaining({ code: 'YAML_LINK', file: link }));
      expect(readlinkSync(link)).toBe('../source.yml');
      expect(readFileSync(target, 'utf8')).toBe('[prior]');
      expect(readdirSync(path.dirname(file))).toEqual([path.basename(link)]);
    }
  });

  it('refuses competing extensions for a base name while preserving explicitly addressed reads', () => {
    const alternate = base + '.yaml';
    writeFileSync(file, '[one]');
    writeFileSync(alternate, '[two]');
    expect(() => loadYamlForUpdate(base, Array.isArray)).toThrow(expect.objectContaining({ code: 'YAML_AMBIGUOUS' }));
    expect(loadYamlForUpdate(file, Array.isArray).value).toEqual(['one']);
    expect(loadYamlForUpdate(alternate, Array.isArray).value).toEqual(['two']);
    expect(loadYamlCachedEntry(base).value).toEqual(['one']);
  });

  it.each([['YAML_MALFORMED', 'a: [1\n'], ['YAML_WRONG_SHAPE', ''], ['YAML_WRONG_SHAPE', 'a: 1\n']])('%s for %j', (code, text) => {
    writeFileSync(file, text);
    expect(() => loadYamlForUpdate(base, Array.isArray)).toThrow(expect.objectContaining({ code }));
  });

  it.skipIf(process.getuid?.() === 0)('throws when a parent folder is closed', () => {
    writeFileSync(file, '[]\n');
    chmodSync(path.dirname(file), 0o000);
    expect(() => loadYamlForUpdate(base, Array.isArray)).toThrow(expect.objectContaining({ code: 'EACCES' }));
  });

  it('keeps the same bytes once and different bytes separately', () => {
    expect(keepUnreadableCopy(file)).toBeNull();
    writeFileSync(file, 'one');
    const first = keepUnreadableCopy(file);
    expect(keepUnreadableCopy(file)).toBe(first);
    writeFileSync(file, 'two');
    const second = keepUnreadableCopy(file);
    expect([first, second].map((copy) => readFileSync(copy, 'utf8'))).toEqual(['one', 'two']);
    expect(readdirSync(path.dirname(file))).toHaveLength(3);
  });
});
