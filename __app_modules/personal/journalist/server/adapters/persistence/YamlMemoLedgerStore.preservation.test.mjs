import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { MemoLedger } from '../../application/services/MemoLedger.mjs';
import { YamlMemoLedgerStore } from './YamlMemoLedgerStore.mjs';

const user = 'sample';
const startedAt = '2026-03-06T12:00:00.000Z';
let root, file, store, dataService;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-receipts-'));
  dataService = new DataService({ configService: { getDataDir: () => root } });
  file = dataService.user.resolvePath('apps/journalist/memo_ledger', user);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  store = new YamlMemoLedgerStore({ dataService, logger: {} });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('retains older voice receipts, typed progress and owner fields across a retry', () => {
  const previous = { extension: { revision: 2 }, memos: { old: { saved: true } },
    inputs: { 'text:a': { startedAt, saved: true }, 'voice:b': { startedAt, saved: true, extra: 4 } },
    days: { '2026-03-06': { inputIds: ['text:a', 'voice:b'], bytes: 19, attempts: 2 } } };
  fs.writeFileSync(file, yaml.dump(previous));
  const ledger = new MemoLedger({ store, clock: () => Date.parse(startedAt), timezone: () => 'UTC' });
  ledger.mark(user, 'b', { outcome: 'accepted' });
  expect(store.read(user)).toEqual({ ...previous, inputs: { ...previous.inputs,
    'voice:b': { ...previous.inputs['voice:b'], outcome: 'accepted' } } });
  expect(ledger.usage(user)).toEqual({ memos: 2, bytes: 19 });
});

it('refuses a damaged memo ledger on lookup and direct replacement without dropping receipts', () => {
  const write = vi.spyOn(dataService.user, 'write');
  for (const text of ['private: [', '', 'null', 'false', '[]', 'wrong: true', 'memos: []', 'inputs: {a: null}',
    'inputs: {a: {saved: true}}', 'days: []', 'days: {today: {inputIds: wrong}}']) {
    fs.writeFileSync(file, text);
    expect(() => store.read(user), text).toThrow(/ledger/i);
    expect(() => store.write(user, { inputs: {}, days: {} }), text).toThrow(/ledger/i);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  }
  expect(write).not.toHaveBeenCalled();
});

it('stops an unrelated input from expiring a saved receipt with a damaged start time', () => {
  const ledger = new MemoLedger({ store, clock: () => Date.parse(startedAt), timezone: () => 'UTC' });
  for (const damaged of [1, '1', '2026-02-31T05:00:00Z', ['2026-01-01']]) {
    const text = yaml.dump({ inputs: { 'voice:old': { startedAt: damaged, saved: true } } });
    fs.writeFileSync(file, text);
    expect(() => ledger.mark(user, 'new', { saved: true })).toThrow(/ledger/i);
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  }
});

it('keeps quoted and unquoted receipt timestamps while expiring genuinely old inputs', () => {
  const ledger = new MemoLedger({ store, clock: () => Date.parse(startedAt), timezone: () => 'UTC' });
  fs.writeFileSync(file, `inputs:
  voice:bare: { startedAt: 2026-03-04T07:00:00Z, saved: true }
  voice:offset: { startedAt: '2026-03-05T09:30:00-08:00', saved: true }
  voice:old: { startedAt: '2025-12-30T16:00:00Z', saved: true }
`);
  ledger.mark(user, 'new', { saved: true });
  expect(store.read(user).inputs).toEqual({
    'voice:bare': { startedAt: new Date('2026-03-04T07:00:00Z'), saved: true },
    'voice:offset': { startedAt: '2026-03-05T09:30:00-08:00', saved: true },
    'voice:new': { startedAt, saved: true },
  });
});

it('stops quick input before work when the receipt lookup fails and recovers after repair', () => {
  const ledger = new MemoLedger({ store, clock: () => Date.parse(startedAt), timezone: () => 'UTC' });
  const write = vi.spyOn(dataService.user, 'write');
  const denied = vi.spyOn(dataService.user, 'readStrictEntry').mockImplementation(() => {
    throw Object.assign(new Error('private fixture text'), { code: 'EACCES' });
  });
  expect(() => ledger.record(user, 'voice')).toThrow(/ledger/i);
  expect(() => ledger.countTranscription(user, 'voice', 4)).toThrow(/ledger/i);
  expect(() => store.write(user, { inputs: {} })).toThrow(/ledger/i);
  expect(write).not.toHaveBeenCalled();
  denied.mockRestore();
  expect(store.read(user)).toBeNull();
  ledger.countTranscription(user, 'voice', 4);
  expect(ledger.record(user, 'voice')).toMatchObject({ startedAt, saved: false });
});

it('does not replace a dangling memo ledger link', () => {
  fs.symlinkSync('missing.yml', file);
  expect(() => store.write(user, { inputs: {} })).toThrow(/ledger/i);
  expect(fs.readlinkSync(file)).toBe('missing.yml');
});
