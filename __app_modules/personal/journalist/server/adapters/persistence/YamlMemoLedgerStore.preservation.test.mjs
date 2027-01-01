import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { MemoLedger } from '../../application/services/MemoLedger.mjs';
import { SubmitVoiceMemo } from '../../application/usecases/SubmitVoiceMemo.mjs';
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

it('uses earlier memoIds and voice receipts to enforce the allowance and send only the outstanding reply', async () => {
  const previous = {
    memos: {
      spoken: { startedAt, saved: true, echoSent: true, extra: 7 },
      silent: { startedAt, outcome: 'empty' },
    },
    days: { '2026-03-06': { memoIds: ['spoken', 'silent'], bytes: 20 } },
  };
  fs.writeFileSync(file, yaml.dump(previous));
  const clock = () => Date.parse(startedAt);
  const ledger = new MemoLedger({ store, clock, timezone: () => 'UTC', limits: { memos: 2, bytes: 20 } });
  const voice = { transcribe: vi.fn(), sendTranscription: vi.fn() };
  const text = { execute: vi.fn(), saveUserMessage: vi.fn() };
  const submit = new SubmitVoiceMemo({
    memoLedger: ledger, clock, processVoiceEntry: voice, processTextEntry: text,
    journalEntryRepository: { findById: async () => ({ content: 'already saved' }), saveMessage: vi.fn() },
  });
  const input = { username: user, conversationId: 'test', audioBuffer: Buffer.from('fixture') };
  expect(ledger.usage(user)).toEqual({ memos: 2, bytes: 20 });
  expect(ledger.ledger.admission(user, 'text', 'new')).toMatchObject({ allowed: false, limit: 'inputs' });
  expect(submit.admission({ ...input, memoId: 'new' })).toMatchObject({ allowed: false, limit: 'memos' });
  expect(yaml.load(fs.readFileSync(file, 'utf8'))).toEqual(previous);
  expect(await submit.execute({ ...input, memoId: 'silent' })).toMatchObject({ kind: 'empty_transcription' });
  expect(await submit.execute({ ...input, memoId: 'spoken' })).toMatchObject({ kind: 'resumed' });
  expect(await submit.execute({ ...input, memoId: 'spoken' })).toMatchObject({ kind: 'duplicate' });
  expect(text.execute).toHaveBeenCalledOnce();
  expect(voice.transcribe).not.toHaveBeenCalled();
  expect(voice.sendTranscription).not.toHaveBeenCalled();
  expect(ledger.record(user, 'spoken')).toMatchObject({ saved: true, echoSent: true, followUpSent: true, extra: 7 });
  expect(store.read(user).memos).toEqual(previous.memos);
  expect(ledger.ledger.usage(user)).toEqual({ inputs: 2, bytes: 20, attempts: 3 });
});

it('counts decimal counters numerically and preserves epoch milliseconds across a retry', () => {
  const epoch = Date.parse(startedAt);
  const previous = {
    inputs: { 'voice:old': { startedAt: epoch, saved: false, extra: 7 } },
    days: { '2026-03-06': { inputIds: ['voice:old'], bytes: '15', attempts: '3' } },
  };
  fs.writeFileSync(file, yaml.dump(previous));
  const ledger = new MemoLedger({ store, clock: () => epoch, timezone: () => 'UTC', limits: { memos: 1, bytes: 20 } });
  expect(ledger.admission(user, 'old', 6)).toMatchObject({ allowed: false, limit: 'bytes' });
  expect(ledger.admission(user, 'old', 5)).toEqual({ allowed: true });
  ledger.countTranscription(user, 'old', 5);
  expect(ledger.ledger.usage(user)).toEqual({ inputs: 1, bytes: 20, attempts: 4 });
  expect(ledger.admission(user, 'old', 0)).toMatchObject({ allowed: false, limit: 'memos' });
  expect(ledger.record(user, 'old')).toEqual(previous.inputs['voice:old']);
});

it('combines old and current counts once and never revives a receipt after normal expiry', () => {
  const previous = {
    memos: {
      saved: { startedAt, saved: false },
      expired: { startedAt: '2026-01-01T00:00:00Z', saved: true },
    },
    inputs: { 'voice:saved': { startedAt, saved: true, echoSent: true } },
    days: { '2026-03-06': { inputIds: ['voice:saved', 'text:note'], memoIds: ['saved', 'other'], bytes: 12 } },
  };
  fs.writeFileSync(file, yaml.dump(previous));
  const ledger = new MemoLedger({ store, clock: () => Date.parse(startedAt), timezone: () => 'UTC' });
  expect(ledger.ledger.usage(user)).toEqual({ inputs: 3, attempts: 3, bytes: 12 });
  ledger.mark(user, 'saved', { followUpSent: true });
  expect(ledger.record(user, 'saved')).toMatchObject({ saved: true, echoSent: true, followUpSent: true });
  expect(ledger.record(user, 'expired')).toBeNull();
  expect(store.read(user).memos).toEqual(previous.memos);
  expect(ledger.ledger.usage(user)).toEqual({ inputs: 3, attempts: 3, bytes: 12 });
});

it('blocks attempts before work and gives a safe recovery message when usage or saved status is ambiguous', () => {
  const ledger = new MemoLedger({ store, clock: () => Date.parse(startedAt), timezone: () => 'UTC' });
  for (const source of [
    'private: [', 'inputs: null', 'days: {2026-03-06: null}', 'days: {2026-03-06: {memoIds: wrong, bytes: 1}}',
    'days: {2026-03-06: {attempts: "2.5", bytes: 1, inputIds: []}}',
    'days: {2026-03-06: {attempts: "1e2", bytes: 1, inputIds: []}}',
    'inputs: {voice:old: {startedAt: 2026-03-06, saved: "false"}}',
  ]) {
    fs.writeFileSync(file, source);
    expect(() => ledger.admission(user, 'new')).toThrow(/repair.*memo ledger/i);
    expect(() => ledger.mark(user, 'new', { saved: true })).toThrow(/repair.*memo ledger/i);
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
  }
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
