// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createPlugCycleJournal } from './plugCycleJournal.mjs';

let root, file, journal, logger;
beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'piano-journal-'));
  file = join(root, 'plug-cycle.json');
  logger = { warn: vi.fn() };
  journal = createPlugCycleJournal({ file, logger });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('keeps other pending cycles and their metadata when one finishes', () => {
  const first = { offAt: 120, offMs: 10, note: 'retain' };
  fs.writeFileSync(file, JSON.stringify({ first }), { mode: 0o600 });
  journal.begin('second', 30, 150);
  const restarted = createPlugCycleJournal({ file, logger });
  expect(restarted.pending()).toEqual([{ entityId: 'first', ...first }, { entityId: 'second', offAt: 150, offMs: 30 }]);
  restarted.end('second');
  expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ first });
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
});

it('warns without throwing or replacing a damaged cycle journal', () => {
  for (const source of ['true', '{', '', '[]', 'null', '{"first":false}', '{"first":{"offAt":5}}']) {
    fs.writeFileSync(file, source);
    logger.warn.mockClear();
    expect(() => journal.end('first')).not.toThrow();
    expect(() => journal.begin('second', 20, 10)).not.toThrow();
    expect(journal.pending()).toEqual([]);
    expect(logger.warn).toHaveBeenCalled();
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
  }
});

it('still reports an intact pending cycle next to an unreadable entry', () => {
  const source = '{"first":{"offAt":12,"offMs":10},"broken":null}';
  fs.writeFileSync(file, source);
  expect(journal.pending()).toEqual([{ entityId: 'first', offAt: 12, offMs: 10 }]);
  journal.begin('third', 10, 15);
  expect(fs.readFileSync(file, 'utf8')).toBe(source);
});

it('does not replace an unavailable journal link or interrupt repair if logging fails', () => {
  fs.symlinkSync('missing.json', file);
  logger.warn.mockImplementation(() => { throw new Error('offline'); });
  expect(() => journal.begin('one', 15, 10)).not.toThrow();
  expect(() => journal.end('one')).not.toThrow();
  expect(journal.pending()).toEqual([]);
  expect(fs.readlinkSync(file)).toBe('missing.json');
});
