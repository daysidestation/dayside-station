// tests/isolated/adapters/notification-ledger-store.test.mjs
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { YamlNotificationLedgerStore } from '#adapters/persistence/yaml/YamlNotificationLedgerStore.mjs';

let dir, store;
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'ledger-')); store = new YamlNotificationLedgerStore({ basePath: dir }); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('YamlNotificationLedgerStore', () => {
  it('round-trips lastSent', () => {
    expect(store.getLastSent('kckern', 'ceremony:x')).toBeNull();
    store.recordSent({ username: 'kckern', dedupeKey: 'ceremony:x', category: 'ceremony', atMs: 1000 });
    expect(store.getLastSent('kckern', 'ceremony:x')).toBe(1000);
  });
  it('recordSuppressed does NOT move lastSent', () => {
    store.recordSent({ username: 'kckern', dedupeKey: 'k', category: 'ceremony', atMs: 1000 });
    store.recordSuppressed({ username: 'kckern', dedupeKey: 'k', category: 'ceremony', reason: 'cooldown', atMs: 2000 });
    expect(store.getLastSent('kckern', 'k')).toBe(1000);
  });
  it('recentEvents returns newest-first and includes both kinds', () => {
    store.recordSent({ username: 'kckern', dedupeKey: 'k', category: 'ceremony', atMs: 1000 });
    store.recordSuppressed({ username: 'kckern', dedupeKey: 'k', category: 'ceremony', reason: 'cooldown', atMs: 2000 });
    const ev = store.recentEvents(10);
    expect(ev[0]).toMatchObject({ at: 2000, suppressed: true, reason: 'cooldown' });
    expect(ev[1]).toMatchObject({ at: 1000, delivered: true, reason: 'ok' });
  });
  it('bounds the events log', () => {
    for (let i = 0; i < 250; i++) store.recordSent({ username: 'u', dedupeKey: 'k', category: 'system', atMs: i });
    expect(store.recentEvents(1000).length).toBeLessThanOrEqual(200);
  });
  it('prunes cooldown entries older than the retention window', () => {
    const now = 30 * 24 * 60 * 60 * 1000; // day 30
    store.recordSent({ username: 'u', dedupeKey: 'old', category: 'ceremony', atMs: 1000 }); // ancient
    store.recordSent({ username: 'u', dedupeKey: 'fresh', category: 'ceremony', atMs: now }); // triggers prune with nowMs=now
    expect(store.getLastSent('u', 'old')).toBeNull();   // pruned
    expect(store.getLastSent('u', 'fresh')).toBe(now);  // kept
  });
});

it('retains extra ledger fields and earlier events when recording a suppression', () => {
  const file = path.join(dir, 'ledger.yml');
  const older = { at: 12, reason: 'legacy', detail: { attempt: 1 } };
  writeFileSync(file, yaml.dump({ events: [older], extra: 'import' }));
  store.recordSuppressed({ username: 'reader', dedupeKey: 'sample', atMs: 25, reason: 'quiet' });
  expect(yaml.load(readFileSync(file, 'utf8'))).toMatchObject({
    events: [older, { at: 25, reason: 'quiet' }], extra: 'import',
  });
});

it('refuses to overwrite malformed cooldowns or event history', () => {
  const file = path.join(dir, 'ledger.yml');
  const event = { username: 'reader', dedupeKey: 'sample', atMs: 25 };
  for (const text of ['[', 'null', '[]', 'events: {}', 'events: [null]', 'cooldowns: []', 'cooldowns: { key: bad }']) {
    writeFileSync(file, text);
    expect(() => store.recordSent(event)).toThrow();
    expect(() => store.recordSuppressed(event)).toThrow();
    expect(readFileSync(file, 'utf8')).toBe(text);
  }
});
