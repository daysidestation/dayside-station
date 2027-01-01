// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentTranscriptFileStore } from "./AgentTranscriptFileStore.mjs";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const tmp = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'transcripts-')); roots.push(root); return root; };

const query = { agentId: 'agent', userId: 'reader', startedAt: '2026-09-04T18:00:00Z' };
const turn = turnId => ({ ...query, turnId, startedAt: new Date('2026-09-04T18:00:05.123Z'),
  transcript: { turnId, output: { text: turnId } } });
const folder = root => path.join(root, 'logs/agents/agent/2026-09-04/reader');

it('keeps distinct same-time turns with a shared prefix and replays each save once', async () => {
  const root = tmp();
  const store = new AgentTranscriptFileStore({ mediaDir: root });
  const first = turn('turn1234-first'), second = turn('turn1234-second');
  await Promise.all([store.save(first), store.save(second)]);
  const files = fs.readdirSync(folder(root)).sort();
  expect(files).toHaveLength(2);
  expect(files).toContain('180005-123-turn1234.json');
  for (const item of [first, second]) {
    await store.save(item);
    expect(await store.find({ ...query, turnId: item.turnId })).toEqual(item.transcript);
  }
  expect(fs.readdirSync(folder(root)).sort()).toEqual(files);
});

it('refuses to replace a damaged transcript or a different payload for the same turn', async () => {
  const root = tmp();
  const store = new AgentTranscriptFileStore({ mediaDir: root });
  const first = turn('turn1234-first');
  const file = path.join(folder(root), '180005-123-turn1234.json');
  fs.mkdirSync(folder(root), { recursive: true });
  for (const original of ['{"broken":', 'null', '[]', JSON.stringify({ turnId: first.turnId, extra: 'original' })]) {
    fs.writeFileSync(file, original);
    await expect(store.save(first)).rejects.toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
    expect(fs.readdirSync(folder(root))).toEqual([path.basename(file)]);
  }
});

it('prefers an exact turn over a legacy prefix-only record without rewriting either', async () => {
  const root = tmp();
  const store = new AgentTranscriptFileStore({ mediaDir: root });
  const file = path.join(folder(root), '180005-123-turn1234.json');
  const older = { output: 'previous format', extra: { note: 'old' } };
  fs.mkdirSync(folder(root), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(older));
  const later = turn('turn1234-second');
  await store.save(later);
  expect(await store.find({ ...query, turnId: later.turnId })).toEqual(later.transcript);
  expect(await store.find({ ...query, turnId: 'turn1234-legacy' })).toEqual(older);
  expect(fs.readFileSync(file, 'utf8')).toBe(JSON.stringify(older));
});

it('distinguishes turns when the caller supplies the ID outside a legacy payload', async () => {
  const root = tmp();
  const store = new AgentTranscriptFileStore({ mediaDir: root });
  const first = { ...turn('aaaaaaaa-first'), transcript: { output: 'one' } };
  const second = { ...turn('aaaaaaaa-second'), transcript: { output: 'two' } };
  await store.save(first);
  await store.save(second);
  for (const item of [first, second]) {
    expect(await store.find({ ...query, turnId: item.turnId })).toEqual(item.transcript);
  }
  fs.unlinkSync(path.join(folder(root), '180005-123-aaaaaaaa.json'));
  await store.save(second);
  expect(fs.readdirSync(folder(root))).toHaveLength(1);
  expect(await store.find({ ...query, turnId: first.turnId })).toBeNull();
});

describe('AgentTranscriptFileStore.find', () => {
  it('finds a turn by its id in the run day, or the next day for a run that crossed midnight', async () => {
    const store = new AgentTranscriptFileStore({ mediaDir: tmp() });
    await store.save({ agentId: 'nutrition-auditor', userId: 'alice', turnId: 'turn1234abcd', startedAt: new Date('2026-09-04T18:00:05.123Z'),
      transcript: { turnId: 'turn1234abcd', toolCalls: [] } });
    await store.save({ agentId: 'nutrition-auditor', userId: 'alice', turnId: 'late5678wxyz', startedAt: new Date('2026-09-05T00:00:40.000Z'),
      transcript: { turnId: 'late5678wxyz', toolCalls: [{ name: 'read_capture' }] } });
    expect(await store.find({ agentId: 'nutrition-auditor', userId: 'alice', startedAt: '2026-09-04T18:00:00.000Z', turnId: 'turn1234abcd' }))
      .toEqual({ turnId: 'turn1234abcd', toolCalls: [] });
    expect((await store.find({ agentId: 'nutrition-auditor', userId: 'alice', startedAt: '2026-09-04T23:59:50.000Z', turnId: 'late5678wxyz' })).toolCalls)
      .toEqual([{ name: 'read_capture' }]);
  });
  it('answers null for a missing, expired or unsafe lookup', async () => {
    const store = new AgentTranscriptFileStore({ mediaDir: tmp() });
    expect(await store.find({ agentId: 'nutrition-auditor', userId: 'alice', startedAt: '2026-09-04T18:00:00.000Z', turnId: 'nothere1' })).toBeNull();
    expect(await store.find({ agentId: '../etc', userId: 'alice', startedAt: '2026-09-04T18:00:00.000Z', turnId: 'turn1234' })).toBeNull();
    expect(await store.find({ agentId: 'nutrition-auditor', userId: 'alice', startedAt: 'not a date', turnId: 'turn1234' })).toBeNull();
    expect(await store.find({ agentId: 'nutrition-auditor', userId: 'alice', startedAt: '2026-09-04T18:00:00.000Z', turnId: '' })).toBeNull();
    expect(await store.find({ agentId: 'nutrition-auditor', userId: 'alice', startedAt: '2026-09-04T18:00:00.000Z', turnId: ['turn1234'] })).toBeNull();
  });
});
