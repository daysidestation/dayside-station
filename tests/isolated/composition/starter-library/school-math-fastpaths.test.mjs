import { describe, it, expect, vi } from 'vitest';
import { createInstalledSchoolRuntime } from '../../../../__app_modules/learning/school/server/adapters/catalog/InstalledSchoolRuntime.mjs';
import { RecordMediaCompletion } from '../../../../__app_modules/learning/school/server/application/usecases/RecordMediaCompletion.mjs';
import { RecordCheckpointAnswer } from '../../../../__app_modules/learning/school/server/application/usecases/RecordCheckpointAnswer.mjs';
const at = '2026-12-11T12:00:00Z', sessionId = 's1';
const rows = [
  { type: 'created', at, sessionId, learnerId: 'kid', unitId: 'ordinary' },
  { type: 'media_dispatched', at, sessionId, dispatchId: 'd1', target: 'tv', contentId: 'plex:1' },
  { type: 'media_completed', at, sessionId, verified: 'playhead' },
];
const sessions = { readEvents: async () => rows.map((event, i) => ({ ...event, seq: i + 1 })) };
describe('ordinary session fast paths', () => {
  const curriculum = { isRestrictedUnit: () => false, getUnit: async () => { throw new Error('offline'); } };
  it('returns an already saved completion without a curriculum read', async () => {
    expect(await new RecordMediaCompletion({ curriculum, sessions }).execute({ sessionId })).toMatchObject({ status: 'already_completed', released: true });
  });
  it('finishes ordinary active playback with exactly one curriculum read', async () => {
    let reads = 0;
    const curriculum = { isRestrictedUnit: () => false, getUnit: async () => { if (++reads > 1) throw new Error('offline'); return { media: 'ordinary-media', checkpoints: [] }; } };
    const active = { readEvents: async () => rows.slice(0, 2).map((event, i) => ({ ...event, seq: i + 1 })), appendEvent: vi.fn(async () => {}) };
    expect(await new RecordMediaCompletion({ curriculum, sessions: active }).execute({ sessionId })).toMatchObject({ status: 'completed', released: true });
    expect(reads).toBe(1);
  });
  it('returns not-playing for an answer without a curriculum read', async () => {
    expect(await new RecordCheckpointAnswer({ curriculum, sessions, bankReader: {} }).execute({ sessionId, checkpointId: 'cp-1', itemId: 'q', given: 'x' })).toMatchObject({ status: 'not_playing' });
  });
});

describe('restricted settlement retry', () => {
  it('coalesces concurrent retries for the same saved media event', async () => {
    let finish;
    const settleCheckpoint = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const curriculum = { isRestrictedUnit: () => true, getUnit: async () => ({ checkpointAssessment: true }) };
    const completion = new RecordMediaCompletion({ curriculum, sessions, settleCheckpoint });
    const first = completion.execute({ sessionId }), second = completion.execute({ sessionId });
    await vi.waitFor(() => expect(settleCheckpoint).toHaveBeenCalledTimes(1));
    finish({ status: 'settled' });
    expect((await Promise.all([first, second])).map(result => result.status)).toEqual(['already_completed', 'already_completed']);
  });
});

it('delegates other restricted checkpoint policies to their owning curriculum', async () => {
  const otherGuard = vi.fn(async (id, operation) => operation(id));
  const installedGuard = vi.fn(async operation => operation('starter'));
  const base = { withCurrentCheckpointPolicy: otherGuard };
  const { curriculum } = createInstalledSchoolRuntime({ curriculum: base, bankReader: {}, installed: { withCurrentCheckpointPolicy: installedGuard } });
  expect(await curriculum.withCurrentCheckpointPolicy('other', id => id)).toBe('other');
  expect(await curriculum.withCurrentCheckpointPolicy('starter-count-five', id => id)).toBe('starter');
  expect(otherGuard).toHaveBeenCalledTimes(1);
  expect(installedGuard).toHaveBeenCalledTimes(1);
});
