// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { BASELINE_DIR, readBaseline, readBaselineAt, writeBaseline } from './contract-baseline.mjs';

const permission = (id, serviceId, operations = []) => ({ id, serviceId, defaultRoles: [], operations });

it('keeps one file per service, one line per operation, and drops a service that is gone', ({ onTestFinished }) => {
  const directory = mkdtempSync(join(tmpdir(), 'contract-baseline-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const read = { channel: 'http', operation: 'GET /sample' }, head = { channel: 'http', operation: 'HEAD /sample' };
  const first = { gaps: [{ key: ['missing-declaration'], count: 1 }], permissions: [permission('a.read', 'a', [read, head]), permission('b.read', 'b')] };
  writeBaseline(first, directory);
  expect(readdirSync(directory).sort()).toEqual(['_gaps.json', 'a.json', 'b.json']);
  expect(readFileSync(join(directory, 'a.json'), 'utf8').split('\n').filter(line => line.includes('/sample'))).toHaveLength(2);
  expect(readBaseline(directory)).toEqual(first);
  writeBaseline({ permissions: [permission('a.read', 'a')] }, directory);
  expect(readdirSync(directory)).toEqual(['a.json']);
  expect(() => writeBaseline({ permissions: [permission('c.read', '../c')] }, directory)).toThrow('No file name');
});

it('continues a large service in a second file and removes it when it is no longer needed', ({ onTestFinished }) => {
  const directory = mkdtempSync(join(tmpdir(), 'contract-baseline-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const operations = Array.from({ length: 600 }, (_, index) => ({ channel: 'http', operation: 'GET /sample/' + index }));
  const large = { gaps: [], permissions: ['a.one', 'a.two', 'a.zed'].map(id => permission(id, 'a', operations)) };
  writeBaseline(large, directory);
  expect(readdirSync(directory).sort()).toEqual(['a.json', 'a~2.json']);
  for (const name of readdirSync(directory)) expect(statSync(join(directory, name)).size).toBeLessThan(100 * 1024);
  expect(readBaseline(directory)).toEqual(large);
  writeBaseline({ permissions: [permission('a.one', 'a')] }, directory);
  expect(readdirSync(directory)).toEqual(['a.json']);
});

it('holds each installed permission once, in files below the public tree limit', () => {
  const ids = readBaseline().permissions.map(row => row.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const name of readdirSync(BASELINE_DIR)) expect(statSync(join(BASELINE_DIR, name)).size, name).toBeLessThan(100 * 1024);
});

it('requires usable permission arrays and gap entries in the local baseline', ({ onTestFinished }) => {
  const directory = mkdtempSync(join(tmpdir(), 'contract-baseline-'));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'a.json');
  for (const row of [null, { id: 'a.read', effects: ['read'] }, { ...permission('a.read', 'a'), effects: {} }]) {
    writeFileSync(file, JSON.stringify([row]));
    expect(() => readBaseline(directory)).toThrow('Invalid reviewed baseline file');
  }
  rmSync(file);
  writeFileSync(join(directory, '_gaps.json'), '{}');
  expect(() => readBaseline(directory)).toThrow('Invalid reviewed baseline file');
});

it('reports no baseline for a commit that predates this layout', () => {
  expect(readBaselineAt('4b825dc642cb6eb9a060e54bf8d69288fbee4904')).toBeNull();
});
