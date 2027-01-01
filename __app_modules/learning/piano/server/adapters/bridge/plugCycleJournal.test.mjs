// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHaPlugCycle, resumePlugCycles } from './haPlugCycle.mjs';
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

it('keeps the damaged bytes and records a new cycle before power is removed', async () => {
  for (const source of ['true', '{', '', '[]', 'null', '{"first":false}']) {
    fs.writeFileSync(file, source);
    logger.warn.mockClear();
    const calls = [];
    const haGateway = { callService: async (_type, service) => {
      calls.push(service);
      if (service === 'turn_off') {
        const restarted = createPlugCycleJournal({ file, logger });
        expect(restarted.pending()).toMatchObject([{ entityId: 'switch.test', offMs: 10 }]);
        expect(fs.readdirSync(root).some(name => name.startsWith('plug-cycle.json.unreadable-')
          && fs.readFileSync(join(root, name), 'utf8') === source)).toBe(true);
      }
    } };
    const cycle = createHaPlugCycle({ journal, haGateway, entityId: 'switch.test', sleep: async () => {} });
    expect(await cycle(10)).toMatchObject({ ok: true });
    expect(calls).toEqual(['turn_off', 'turn_on']);
    expect(logger.warn).toHaveBeenCalled();
    expect(journal.pending()).toEqual([]);
  }
});

it('restores every identifiable cycle once after restart even when another row is damaged', async () => {
  const source = '{"first":{"offAt":12,"offMs":10},"old":{"offAt":5},"broken":null}';
  fs.writeFileSync(file, source);
  const calls = [];
  const haGateway = { callService: async (_type, service, data) => calls.push([service, data.entity_id]) };
  for (let i = 0; i < 2; i++) {
    await resumePlugCycles({ haGateway, journal: createPlugCycleJournal({ file, logger }), logger });
  }
  expect(calls).toEqual([['turn_on', 'first'], ['turn_on', 'old']]);
  expect(journal.pending()).toEqual([]);
  const copy = fs.readdirSync(root).find(name => name.startsWith('plug-cycle.json.unreadable-'));
  expect(fs.readFileSync(join(root, copy), 'utf8')).toBe(source);
});

it('keeps the plug on when no recovery entry can be saved', async () => {
  fs.mkdirSync(file);
  const haGateway = { callService: vi.fn() };
  const cycle = createHaPlugCycle({ journal, haGateway, entityId: 'switch.test', sleep: async () => {} });
  expect(await cycle(10)).toMatchObject({ ok: false, unpowered: false });
  expect(haGateway.callService).not.toHaveBeenCalled();
  expect(fs.statSync(file).isDirectory()).toBe(true);
});

it('does not replace an unavailable journal link or interrupt repair if logging fails', () => {
  fs.symlinkSync('missing.json', file);
  logger.warn.mockImplementation(() => { throw new Error('offline'); });
  expect(() => journal.begin('one', 15, 10)).not.toThrow();
  expect(() => journal.end('one')).not.toThrow();
  expect(journal.pending()).toEqual([]);
  expect(fs.readlinkSync(file)).toBe('missing.json');
});
