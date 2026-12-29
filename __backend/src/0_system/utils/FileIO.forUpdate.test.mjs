// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { keepUnreadableCopy, loadYamlForUpdate } from './FileIO.mjs';

describe('reading a document that will be written back (SD04.3)', () => {
  let dir; let file; let base;
  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'for-update-')); base = path.join(dir, 'sub', 'doc'); file = `${base}.yml`; mkdirSync(path.dirname(file)); });
  afterEach(() => { try { chmodSync(path.dirname(file), 0o755); } catch { /* gone */ } rmSync(dir, { recursive: true, force: true }); });

  it('answers not found only for an absent file', () => {
    expect(loadYamlForUpdate(base, Array.isArray)).toEqual({ found: false, file: null, value: undefined });
    writeFileSync(file, '[]\n');
    expect(loadYamlForUpdate(base, Array.isArray)).toEqual({ found: true, file, value: [] });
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
