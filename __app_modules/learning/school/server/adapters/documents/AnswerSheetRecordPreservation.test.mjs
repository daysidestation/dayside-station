import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import { YamlAllocationStore } from './YamlAllocationStore.mjs';
import { YamlHeldCardScanStore } from './YamlHeldCardScanStore.mjs';

const cardId = '1111111';
const request = {
  documentId: 'quiz', rev: 'r1', learnerId: 'student', seed: 12,
  rowRange: { start: 1, end: 2 }, sessionId: 'session-a',
};
const observation = { fingerprint: 'a'.repeat(64), state: 'held', evidence: { reason: 'ambiguous' } };
const review = { action: 'redo', reviewerId: 'teacher', terminal: true };
const legacy = { ...request, cardId, recordId: 'quiz@r1:v0:1-2', variant: 0, renderedAt: 'then', status: 'live' };
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
const read = (file) => fs.readFileSync(file, 'utf8');
let directory, cardFile, heldFile, allocations, scans;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'answer-sheet-'));
  cardFile = path.join(directory, 'cards', cardId + '.yml');
  heldFile = path.join(directory, 'scan-protection', 'held-scans.yml');
  for (const file of [cardFile, heldFile]) fs.mkdirSync(path.dirname(file));
  allocations = new YamlAllocationStore({ directory });
  scans = new YamlHeldCardScanStore({ directory });
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(directory, { recursive: true, force: true });
});

describe('physical card histories', () => {
  it('retains pre-delivery allocations and quarantine evidence across a fresh writer', async () => {
    const row = { ...legacy, annotation: { source: 'manual' } };
    write(cardFile, [row]);
    const quarantine = await allocations.quarantineRows({
      cardId, rows: request.rowRange, heldScanId: 'hold', reviewerId: 'teacher', reason: 'verify',
    });
    const restarted = new YamlAllocationStore({ directory });
    await restarted.updateStatus({ cardId, recordId: row.recordId, status: 'satisfied' });
    expect(await allocations.findByCard(cardId)).toEqual([{ ...row, status: 'satisfied', rowQuarantines: [quarantine] }]);
    expect(fs.statSync(cardFile).mode & 0o777).toBe(0o600);
  });

  it('refuses to replace damaged or misidentified card histories', async () => {
    for (const raw of [
      'private: [', '', 'null', '{}', '[false]', JSON.stringify([legacy, legacy]),
      JSON.stringify([{ ...legacy, cardId: '2222222' }]), JSON.stringify([{ ...legacy, status: 'unknown' }]),
      JSON.stringify([{ ...legacy, predecessorCardId: '../escape' }]),
      JSON.stringify([{ ...legacy, rowItems: [{ row: 5, itemType: 'true_false', itemId: 'wrong-row' }] }]),
      JSON.stringify([{ ...legacy, rowRange: { start: 2, end: 3 } }]),
      JSON.stringify([{ ...legacy, rowQuarantines: [{ rows: request.rowRange, clearances: 'bad' }] }]),
    ]) {
      fs.writeFileSync(cardFile, raw);
      await expect(allocations.allocate({ cardId, request })).rejects.toMatchObject({
        code: expect.stringMatching(/^YAML_/), message: expect.not.stringContaining('private'),
      });
      expect(read(cardFile)).toBe(raw);
    }
  });

  it('rechecks a minted card even when the directory listing is stale', async () => {
    write(cardFile, [legacy]);
    const stale = new YamlAllocationStore({ directory, io: { list: () => [] }, rng: () => 0.15 });
    await expect(stale.allocateNext({ request: { ...request, learnerId: 'someone-else' } })).rejects.toThrow();
    expect(read(cardFile)).toBe(JSON.stringify([legacy]));
  });

  it('blocks fresh selection, automatic allocation and resolution when an existing card is unreadable', async () => {
    fs.writeFileSync(cardFile, 'private: [');
    const store = new YamlAllocationStore({ directory, rng: () => 0.15 });
    await expect(store.allocate({ request })).rejects.toMatchObject({ code: 'YAML_MALFORMED' });
    await expect(store.allocateNext({ request })).rejects.toMatchObject({ code: 'YAML_MALFORMED' });
    await expect(store.findByCard(cardId)).rejects.toMatchObject({ code: 'YAML_MALFORMED' });
    expect(read(cardFile)).toBe('private: [');
    expect(await store.listCardIds()).toEqual([cardId]);
  });

  it('refuses an automatic issue when another card contains invalid allocation identity', async () => {
    write(cardFile, [{ ...legacy, recordId: 'quiz@r1:v0:3-4' }]);
    await expect(allocations.allocateNext({ request: { ...request, learnerId: 'someone-else' } })).rejects.toThrow();
    expect(await allocations.listCardIds()).toEqual([cardId]);
  });

  it('does not automatically reuse a legacy card with more than one owner', async () => {
    write(cardFile, [legacy, {
      ...legacy, learnerId: 'another', rowRange: { start: 3, end: 4 }, recordId: 'quiz@r1:v0:3-4',
    }]);
    const { record } = await allocations.allocateNext({ request: { ...request, documentId: 'second' } });
    expect(record.cardId).not.toBe(cardId);
    expect(record.predecessorCardId).toBeNull();
    expect(await allocations.findByCard(cardId)).toHaveLength(2);
  });

  it('refuses live or cancelled retries with changed ownership or row mapping', async () => {
    const original = await allocations.allocate({ cardId, request });
    await allocations.markDelivered(original);
    await expect(allocations.allocate({ cardId, request: { ...request, seed: 13 } }))
      .rejects.toMatchObject({ code: 'ALLOCATION_RECORD_ID_CONFLICT' });
    const second = { ...request, documentId: 'quiz-b', rowItems: [{ row: 1, itemType: 'true_false', itemId: 'q' }] };
    const { record } = await allocations.allocateNext({ request: second });
    expect((await allocations.allocateNext({ request: second })).duplicate).toBe(true);
    for (const override of [{ sessionId: 'session-b' }, { rowItems: [] }]) {
      await expect(allocations.allocateNext({ request: { ...second, ...override } }))
        .rejects.toMatchObject({ code: 'ALLOCATION_RECORD_ID_CONFLICT' });
    }
    await allocations.release({ cardId, rows: record.rowRange });
    const released = read(cardFile);
    await expect(allocations.allocateNext({ request: { ...second, seed: 13 } }))
      .rejects.toMatchObject({ code: 'ALLOCATION_RECORD_ID_CONFLICT' });
    expect(read(cardFile)).toBe(released);
  });

  it('does not commit a rollover against absent, foreign or conflicting history', async () => {
    const next = await allocations.allocate({
      cardId: '2222222', request: { ...request, predecessorCardId: cardId },
    });
    const nextFile = path.join(directory, 'cards', '2222222.yml');
    const pending = read(nextFile);
    for (const prior of [null, [{ ...legacy, learnerId: 'another' }], [{ ...legacy, successorCardId: '3333333' }]]) {
      if (prior) write(cardFile, prior);
      await expect(allocations.markDelivered(next)).rejects.toThrow();
      expect(read(nextFile)).toBe(pending);
      if (prior) expect(read(cardFile)).toBe(JSON.stringify(prior));
    }
  });

  it.each(['markDelivered', 'confirmHistoricalDelivery'])('repairs interrupted lineage on %s replay', async (method) => {
    write(cardFile, [legacy]);
    const next = await allocations.allocate({
      cardId: '2222222', request: { ...request, predecessorCardId: cardId },
    });
    const args = { ...next, deliveredAt: 'initial', confirmedBy: 'teacher', at: 'initial' };
    const rename = fs.renameSync;
    const failure = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === cardFile) throw Object.assign(new Error('interrupted'), { code: 'EIO' });
      return rename(from, to);
    });
    await expect(allocations[method](args)).rejects.toThrow();
    failure.mockRestore();
    expect(read(cardFile)).toBe(JSON.stringify([legacy]));
    const restarted = new YamlAllocationStore({ directory });
    const replay = await restarted[method]({ ...args, at: 'later', deliveredAt: 'later' });
    expect(replay.deliveredAt).toBe('initial');
    expect(await restarted.findByCard(cardId)).toMatchObject([{ successorCardId: next.cardId }]);
  });
});

describe('answer-sheet holds', () => {
  it('preserves legacy held scan evidence and replays a terminal review once', async () => {
    const heldScanId = 'answer-sheet-' + observation.fingerprint.slice(0, 20);
    const old = { ...observation, heldScanId, createdAt: 'before', annotation: 'keep', reviews: [] };
    write(heldFile, [old]);
    const args = { heldScanId, idempotencyKey: 'one', review };
    const first = await scans.appendReview(args);
    const restarted = new YamlHeldCardScanStore({ directory });
    expect(await restarted.appendReview(args)).toEqual({ review: first.review, duplicate: true });
    expect(await restarted.get(heldScanId)).toEqual({ ...old, reviews: [first.review] });
    expect(await restarted.listHeld()).toEqual([]);
    expect(fs.statSync(heldFile).mode & 0o777).toBe(0o600);
  });

  it('refuses to replace damaged or ambiguous held scan histories', async () => {
    const { record } = await scans.record(observation);
    for (const raw of [
      'private: [', '', 'null', 'false', '[{}]', JSON.stringify([record, record]),
      JSON.stringify([{ ...record, reviews: {} }]), JSON.stringify([{ ...record, reviews: [{ terminal: 'false' }] }]),
      JSON.stringify([{ ...record, evidence: null }]),
    ]) {
      fs.writeFileSync(heldFile, raw);
      await expect(scans.record({ ...observation, fingerprint: 'different' })).rejects.toMatchObject({
        code: expect.stringMatching(/^YAML_/), message: expect.not.stringContaining('private'),
      });
      expect(read(heldFile)).toBe(raw);
    }
  });

  it('rejects colliding hold identifiers and replays with conflicting review intent', async () => {
    const { record } = await scans.record(observation);
    await expect(scans.record({ ...observation, fingerprint: observation.fingerprint.slice(0, 20) + 'b'.repeat(44) }))
      .rejects.toThrow();
    const args = { heldScanId: record.heldScanId, idempotencyKey: 'one', review };
    const first = await scans.appendReview(args);
    await expect(scans.appendReview({ ...args, review: { ...review, action: 'confirm' } })).rejects.toThrow();
    expect((await scans.get(record.heldScanId)).reviews).toEqual([first.review]);
  });

  it('keeps a pending grade across restarts and refuses a changed result', async () => {
    const { record } = await scans.record(observation);
    const intent = {
      heldScanId: record.heldScanId, idempotencyKey: 'original', action: 'confirm', reviewerId: 'teacher',
      targetRecordId: legacy.recordId, targetCardId: cardId, scanKey: 'first-result', at: 'then',
    };
    const reserved = await scans.reserveGrade(intent);
    const restarted = new YamlHeldCardScanStore({ directory });
    const prior = read(heldFile);
    await expect(restarted.reserveGrade({ ...intent, scanKey: 'changed-result' })).rejects.toThrow();
    expect(await restarted.reserveGrade({ ...intent, idempotencyKey: 'new' })).toEqual(reserved);
    expect(read(heldFile)).toEqual(prior);
    expect((await restarted.listHeld())[0].pendingReview).toEqual(reserved);
  });
});

describe('answer-sheet persistence boundaries', () => {
  it('blocks listing and allocation when a long-suffix card would hide an existing owner', async () => {
    const alternate = cardFile.replace(/\.yml$/, '.yaml');
    write(alternate, [legacy]);
    const before = read(alternate);
    const next = { ...request, learnerId: 'someone-else' };
    await expect(allocations.listCardIds()).rejects.toThrow();
    await expect(allocations.findByCard(cardId)).rejects.toThrow();
    await expect(allocations.allocateNext({ request: next })).rejects.toThrow();
    await expect(allocations.allocate({ cardId, request: next })).rejects.toThrow();
    expect(fs.existsSync(cardFile)).toBe(false);
    write(cardFile, []);
    await expect(allocations.allocate({ cardId, request: next })).rejects.toThrow();
    expect(read(cardFile)).toBe('[]');
    expect(read(alternate)).toBe(before);
  });

  it('does not hide held evidence behind a second spelling or an alternate link', async () => {
    const { record } = await scans.record(observation);
    const alternate = heldFile.replace(/\.yml$/, '.yaml');
    fs.renameSync(heldFile, alternate);
    const before = read(alternate);
    await expect(scans.findByFingerprint(observation.fingerprint)).rejects.toThrow();
    await expect(scans.record(observation)).rejects.toThrow();
    expect(fs.existsSync(heldFile)).toBe(false);
    fs.copyFileSync(alternate, heldFile);
    await expect(scans.appendReview({ heldScanId: record.heldScanId, idempotencyKey: 'one', review })).rejects.toThrow();
    expect(read(heldFile)).toBe(before);
    expect(read(alternate)).toBe(before);
    fs.unlinkSync(alternate);
    fs.symlinkSync('missing', alternate);
    await expect(scans.record({ ...observation, fingerprint: 'new' })).rejects.toThrow();
    expect(read(heldFile)).toBe(before);
  });

  it('keeps dangling links and unreadable existing histories intact', async () => {
    for (const [file, attempt] of [
      [cardFile, () => allocations.allocate({ cardId, request })], [heldFile, () => scans.record(observation)],
    ]) {
      fs.symlinkSync('missing.yml', file);
      await expect(attempt()).rejects.toMatchObject({ code: 'YAML_DANGLING_LINK' });
      expect(fs.readlinkSync(file)).toBe('missing.yml');
      fs.unlinkSync(file);
      write(file, []);
      const readFile = fs.readFileSync;
      const failure = vi.spyOn(fs, 'readFileSync').mockImplementation((source, ...rest) => {
        if (source === file) throw Object.assign(new Error('private'), { code: 'EACCES' });
        return readFile(source, ...rest);
      });
      await expect(attempt()).rejects.toMatchObject({ code: 'EACCES', message: expect.not.stringContaining('private') });
      failure.mockRestore();
      expect(read(file)).toBe('[]');
    }
  });

  it('refuses a stale read if an outside writer changes either history', async () => {
    const now = (file) => () => { write(file, []); return 'now'; };
    const allocator = new YamlAllocationStore({ directory, now: now(cardFile) });
    const held = new YamlHeldCardScanStore({ directory, now: now(heldFile) });
    await expect(allocator.allocate({ cardId, request })).rejects.toThrow();
    await expect(held.record(observation)).rejects.toThrow();
    expect(read(cardFile)).toBe('[]');
    expect(read(heldFile)).toBe('[]');
  });

  it('serializes independent writers and preserves both submissions', async () => {
    const competing = new YamlAllocationStore({ directory });
    const other = new YamlHeldCardScanStore({ directory });
    await Promise.all([
      allocations.allocateNext({ request }),
      competing.allocateNext({ request: { ...request, documentId: 'second' } }),
      scans.record(observation),
      other.record({ ...observation, fingerprint: 'second' }),
    ]);
    const ids = await allocations.listCardIds();
    expect(ids).toHaveLength(1);
    expect((await allocations.findByCard(ids[0])).map(row => row.rowRange.start)).toEqual([1, 3]);
    expect(await scans.listHeld()).toHaveLength(2);
  });

  it('refuses changes while another CLI or server process holds the writer lock', async () => {
    for (const [file, attempt] of [
      [cardFile, () => allocations.allocate({ cardId, request })], [heldFile, () => scans.record(observation)],
    ]) {
      const lock = await acquireExclusiveFileLock(path.join(path.dirname(file), '.writer.lock'));
      try {
        await expect(attempt()).rejects.toMatchObject({ code: 'FILE_LOCK_HELD' });
        expect(fs.existsSync(file)).toBe(false);
      } finally { await lock.release(); }
      await attempt();
      expect(fs.existsSync(file)).toBe(true);
    }
  });

  it('surfaces a refused write without acknowledging the new record', async () => {
    const io = { save: () => false };
    const cards = new YamlAllocationStore({ directory, io });
    const held = new YamlHeldCardScanStore({ directory, io });
    await expect(cards.allocate({ cardId, request })).rejects.toThrow();
    await expect(held.record(observation)).rejects.toThrow();
    expect(await cards.findByCard(cardId)).toEqual([]);
    expect(await held.listHeld()).toEqual([]);
  });
});
