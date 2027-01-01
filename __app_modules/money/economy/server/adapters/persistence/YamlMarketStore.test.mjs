// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MarketJobs } from '../../application/market/MarketJobs.mjs';
import { YamlMarketStore } from './YamlMarketStore.mjs';

let dir; let store;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkt-')); store = new YamlMarketStore({ baseDir: dir }); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('YamlMarketStore', () => {
  it('reserves the week before printing and recovers after a damaged statement ledger is repaired', async () => {
    const close = Date.parse('2026-11-28T00:00:00Z');
    const file = path.join(dir, 'state', 'statements.yml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'prior: [');
    const printStatement = vi.fn();
    const jobs = new MarketJobs({
      ledger: { store, config: () => ({ config: { statements: { print_at_week_close: true } } }),
        transactions: () => [{ lines: [{ account: 'acct:k1:gems' }] }], now: () => close },
      calendar: { windowStart: () => close }, bank: { statementFor: () => ({ lines: [{}] }) },
      money: { printStatement },
    });
    for (let i = 0; i < 3; i++) await expect(jobs.printStatementsIfDue()).rejects.toThrow();
    expect(printStatement).not.toHaveBeenCalled();
    expect(fs.readFileSync(file, 'utf8')).toBe('prior: [');
    fs.writeFileSync(file, 'prior: true');
    await Promise.all([jobs.printStatementsIfDue(), jobs.printStatementsIfDue()]);
    expect(printStatement).toHaveBeenCalledTimes(1);
    expect(store.readState('statements')).toMatchObject({ prior: true, '2026-11-28': { printed: 1 } });
  });

  it('appends to date shards and reads back in order', async () => {
    await store.appendTransactions([{ id: 'a', at: '2026-11-27T10:00:00Z', ref: 'a' }, { id: 'b', at: '2026-11-28T10:00:00Z', ref: 'b' }]);
    await store.appendTransactions([{ id: 'c', at: '2026-11-28T11:00:00Z', ref: 'c' }]);
    expect(store.readJournal().map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(store.readJournal({ fromDay: '2026-11-28' }).map((t) => t.id)).toEqual(['b', 'c']);
  });
  it('refuses to append to a corrupt shard and strict reads throw', async () => {
    fs.mkdirSync(path.join(dir, 'journal'));
    fs.writeFileSync(path.join(dir, 'journal', '2026-11-28.yml'), 'a: [unclosed');
    await expect(store.appendTransactions([{ id: 'x', at: '2026-11-28T00:00:00Z' }])).rejects.toMatchObject({ code: 'CORRUPT_JOURNAL' });
    expect(() => store.readJournal({ strict: true })).toThrow(/cannot parse/);
    expect(store.readJournal()).toEqual([]);
    expect(fs.readFileSync(path.join(dir, 'journal', '2026-11-28.yml'), 'utf8')).toBe('a: [unclosed');
  });
  it('reads other days past blank legacy shards without authorizing their replacement', async () => {
    const journal = path.join(dir, 'journal');
    fs.mkdirSync(journal);
    fs.writeFileSync(path.join(journal, '2026-11-25.yml'), '');
    fs.writeFileSync(path.join(journal, '2026-11-26.yml'), 'null');
    await store.appendTransactions([{ id: 'ok', at: '2026-11-27T00:00:00Z' }]);
    expect(store.readJournal({ strict: true }).map(row => row.id)).toEqual(['ok']);
  });

  it('refuses a blank, null or unavailable journal before appending any of the requested days', async () => {
    const journal = path.join(dir, 'journal');
    fs.mkdirSync(journal);
    const first = path.join(journal, '2026-11-27.yml');
    const second = path.join(journal, '2026-11-28.yml');
    const txns = [{ id: 'x', at: '2026-11-27T00:00:00Z' }, { id: 'y', at: '2026-11-28T00:00:00Z' }];
    for (const source of ['', 'null', 'txns: [broken', 'old: 1']) {
      fs.writeFileSync(second, source);
      await expect(store.appendTransactions(txns)).rejects.toMatchObject({ code: 'CORRUPT_JOURNAL' });
      expect(fs.existsSync(first)).toBe(false);
      expect(fs.readFileSync(second, 'utf8')).toBe(source);
    }
    fs.unlinkSync(second);
    fs.symlinkSync('absent.yml', second);
    expect(store.readJournal()).toEqual([]);
    expect(() => store.readJournal({ strict: true })).toThrow(/cannot parse/);
    await expect(store.appendTransactions(txns)).rejects.toMatchObject({ code: 'CORRUPT_JOURNAL' });
    expect(fs.readlinkSync(second)).toBe('absent.yml');
    expect(fs.existsSync(first)).toBe(false);
  });
  it('serializes concurrent updates and the lock is reentrant', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => store.updateState('n', (s) => ({ ...s, [i]: i }))));
    expect(Object.keys(store.readState('n'))).toHaveLength(20);
    const r = await store.withLock(() => store.updateState('n', (s) => ({ ...s, inner: true })));
    expect(r.inner).toBe(true);
  });
  it('keeps older savings terms, unknown fields and neighboring accounts on an in-place update', async () => {
    const older = { first: { rate: 3, extra: { origin: 'prior' } }, second: { rate: 4 } };
    await store.writeState('accounts', older);
    await store.updateState('accounts', accounts => { accounts.first.rollover = true; });
    expect(store.readState('accounts')).toEqual({ ...older, first: { ...older.first, rollover: true } });
  });
  it('refuses damaged state before calling the updater even after a display read', async () => {
    fs.mkdirSync(path.join(dir, 'state'));
    const file = path.join(dir, 'state', 'approvals.yml');
    const update = vi.fn(() => ({ new: { state: 'pending' } }));
    for (const source of ['older: [unclosed', '- old', '', 'null', 'false', '2026-01-01']) {
      fs.writeFileSync(file, source);
      expect(store.readState('approvals')).toEqual({});
      await expect(store.updateState('approvals', update)).rejects.toThrow();
      expect(update).not.toHaveBeenCalled();
      expect(fs.readFileSync(file, 'utf8')).toBe(source);
    }
  });
  it('leaves unreadable state untouched and accepts a retry once the file can be read', async () => {
    const file = path.join(dir, 'state', 'accounts.yml');
    await store.writeState('accounts', { old: { rate: 3 } });
    const read = fs.readFileSync;
    const original = read(file, 'utf8');
    const denied = vi.spyOn(fs, 'readFileSync').mockImplementation((target, ...args) => {
      if (target === file) throw Object.assign(new Error('read failed'), { code: 'EIO' });
      return read(target, ...args);
    });
    const update = vi.fn(current => ({ ...current, new: {} }));
    expect(store.readState('accounts')).toEqual({});
    await expect(store.updateState('accounts', update)).rejects.toMatchObject({ code: 'EIO' });
    expect(update).not.toHaveBeenCalled();
    denied.mockRestore();
    expect(read(file, 'utf8')).toBe(original);
    await store.updateState('accounts', update);
    expect(store.readState('accounts')).toEqual({ old: { rate: 3 }, new: {} });
  });
  it('rejects non-mapping replacements without changing the collection', async () => {
    await store.updateState('accounts', () => ({ old: {} }));
    await expect(store.updateState('accounts', () => [])).rejects.toThrow();
    expect(store.readState('accounts')).toEqual({ old: {} });
  });
  it('prevents a direct replacement from overwriting damaged state', async () => {
    fs.mkdirSync(path.join(dir, 'state'));
    const file = path.join(dir, 'state', 'migration.yml');
    fs.writeFileSync(file, 'report: [unclosed');
    await expect(store.writeState('migration', { completed: true })).rejects.toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe('report: [unclosed');
  });
});
