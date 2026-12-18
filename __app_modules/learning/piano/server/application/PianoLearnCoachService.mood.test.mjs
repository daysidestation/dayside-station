// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { PianoLearnCoachService } from './PianoLearnCoachService.mjs';
import { pianoCoachFixture } from '../../../../../tests/_lib/pianoCoachFixture.mjs';

const SCORE = 'files-test-musicxml';
const miss = { criteria: { completeness: 1, cleanliness: 0.5, placement: 1 }, verdict: { passed: false }, diagnostics: { expected_notes: 10, matched_notes: 10, wrong_notes: 3, missed_notes: 0 } };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the mood judge on the coach service', () => {
  it('a saved take never waits on the judge; its judgement lands in the state for the next response', async () => {
    const f = pianoCoachFixture();
    let release;
    const moodJudge = { afterTake: vi.fn(() => new Promise((resolve) => { release = resolve; })) };
    const service = new PianoLearnCoachService({ ...f, moodJudge });
    const response = await service.record('learner4', SCORE, f.outcome('take-1', { result: miss }));
    expect(response.state.mood).toBeUndefined();
    await flush();
    const call = moodJudge.afterTake.mock.calls[0][0];
    expect(call).toMatchObject({ userId: 'learner4', scoreKey: SCORE, dayKey: '2026-10-26', mood: null });
    expect(call.takes.map((take) => take.id)).toEqual(['take-1']);
    expect(await call.loadAttempt('take-1')).toMatchObject({ attempt_id: 'take-1' });
    release({ label: 'frustrated', confidence: 0.8, at: call.now, dayKey: call.dayKey, basis: 'take-1', takes: 1, acts: true });
    await flush(); await flush();
    const saved = f.records.get(`learner4/${SCORE}`).learnCoach;
    expect(saved.mood).toMatchObject({ label: 'frustrated', acts: true, basis: 'take-1' });
    expect(saved.revision).toBe(response.revision + 1);
    expect((await service.get('learner4', SCORE)).state.mood.label).toBe('frustrated');
  });

  it('a failing judge leaves the take as saved', async () => {
    const f = pianoCoachFixture();
    const moodJudge = { afterTake: vi.fn(async () => { throw new Error('boom'); }) };
    const warn = vi.fn();
    const service = new PianoLearnCoachService({ ...f, moodJudge, logger: { info() {}, warn } });
    const response = await service.record('learner4', SCORE, f.outcome('take-1', { result: miss }));
    await flush(); await flush();
    expect(f.records.get(`learner4/${SCORE}`).learnCoach.revision).toBe(response.revision);
    expect(warn).toHaveBeenCalledWith('piano.learn.mood.dropped', expect.objectContaining({ reason: 'error' }));
  });

  it('a judgement about a take no longer in the sitting is dropped', async () => {
    const f = pianoCoachFixture();
    const service = new PianoLearnCoachService(f);
    await service.record('learner4', SCORE, f.outcome('take-1', { result: miss }));
    expect(await service.noteMood('learner4', SCORE, f.plan, { label: 'frustrated', confidence: 0.9, at: '2026-10-26T18:00:00.000Z', dayKey: '2026-10-26', basis: 'other', takes: 1, acts: true })).toBeNull();
    expect(f.records.get(`learner4/${SCORE}`).learnCoach.mood).toBeUndefined();
  });
});
