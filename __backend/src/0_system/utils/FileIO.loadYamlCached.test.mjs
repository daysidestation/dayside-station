import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';
import { loadYamlCached, selectFromYamlCached, saveYamlToPathAtomic } from './FileIO.mjs';

const scratch = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const setup = (content = 'a: 1\nlist: [1, 2]\n') => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yaml-cached-'));
  scratch.push(dir);
  const base = path.join(dir, 'state');
  fs.writeFileSync(`${base}.yml`, content);
  return base;
};

describe('loadYamlCached', () => {
  it('parses an unchanged file once', () => {
    const base = setup();
    const parse = vi.spyOn(yaml, 'load');
    expect(loadYamlCached(base)).toEqual({ a: 1, list: [1, 2] });
    expect(loadYamlCached(base)).toEqual({ a: 1, list: [1, 2] });
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it('hands out clones: a caller mutating its copy changes no one else', () => {
    const base = setup();
    const first = loadYamlCached(base);
    first.a = 99; first.list.push(3);
    expect(loadYamlCached(base)).toEqual({ a: 1, list: [1, 2] });
  });

  it('an atomic rewrite is read fresh', () => {
    const base = setup();
    expect(loadYamlCached(base).a).toBe(1);
    saveYamlToPathAtomic(`${base}.yml`, { a: 2 });
    expect(loadYamlCached(base)).toEqual({ a: 2 });
  });

  it('an in-place edit is read fresh', () => {
    const base = setup();
    expect(loadYamlCached(base).a).toBe(1);
    fs.writeFileSync(`${base}.yml`, 'a: 3\nlist: [1, 2]\n');
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(`${base}.yml`, later, later);
    expect(loadYamlCached(base).a).toBe(3);
  });

  it('a missing file is null, like loadYaml', () => {
    expect(loadYamlCached(path.join(os.tmpdir(), 'no-such-yaml-file-xyz'))).toBeNull();
  });
});

describe('selectFromYamlCached', () => {
  it('parses once and hands out copies of what was picked', () => {
    const base = setup('rows: [{ id: 1, tags: [a] }, { id: 2, tags: [b] }]\n');
    const parse = vi.spyOn(yaml, 'load');
    const pick = () => selectFromYamlCached(base, ({ rows }) => rows.filter((row) => row.id === 2));
    const { found, value } = pick();
    expect(found).toBe(true);
    value[0].tags.push('changed');
    expect(pick().value).toEqual([{ id: 2, tags: ['b'] }]);
    expect(parse).toHaveBeenCalledTimes(1);
    const whole = loadYamlCached(base);
    whole.rows[0].tags.push('mine');
    expect(loadYamlCached(base).rows[0].tags).toEqual(['a']);
  });

  it('refuses a picker that changes the document, and reads a rewrite fresh', () => {
    const base = setup();
    expect(() => selectFromYamlCached(base, (doc) => { doc.a = 9; return doc; })).toThrow(TypeError);
    saveYamlToPathAtomic(`${base}.yml`, { a: 2 });
    expect(selectFromYamlCached(base, (doc) => doc.a)).toEqual({ found: true, value: 2 });
  });

  it('a missing file is not found and a malformed one throws', () => {
    const select = vi.fn();
    expect(selectFromYamlCached(path.join(os.tmpdir(), 'no-such-yaml-file-xyz'), select)).toEqual({ found: false, value: null });
    expect(select).not.toHaveBeenCalled();
    expect(() => selectFromYamlCached(setup('a: ['), select)).toThrow();
  });
});
