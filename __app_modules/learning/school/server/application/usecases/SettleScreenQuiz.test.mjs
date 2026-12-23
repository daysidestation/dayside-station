import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEvent, reduceSession } from "../../domain/sessions/sessionEvents.mjs";
import { SettleScreenQuiz } from "./SettleScreenQuiz.mjs";

const NOW = '2026-12-22T17:00:00.000Z';
const noLogs = { info() {}, warn() {}, error() {} };
const answers = (wrong = []) => ['q1', 'q2', 'q3', 'q4'].map(itemId => ({
  itemId, prompt: `${itemId}?`, given: 'a', correct: !wrong.includes(itemId), attemptId: `att_${itemId}`,
}));

describe('SettleScreenQuiz', () => {
  let logs; let unit; let settle; let close; let remediation; let queued;
  const append = (sessionId, fields) => {
    const { errors, event } = createEvent({ at: NOW, sessionId, ...fields });
    expect(errors).toEqual([]);
    logs[sessionId] = [...(logs[sessionId] ?? []), { ...event, sessionId, seq: (logs[sessionId]?.length ?? 0) + 1 }];
  };
  const state = id => reduceSession(logs[id] ?? []);
  const link = (extra = {}) => settle.link({ workSessionId: 'work_1', learnerId: 'kid1', bankId: 'caps', ...extra });

  beforeEach(() => {
    logs = {}; queued = [];
    unit = { unitId: 'u1', bank: 'caps', passing: { percent: 75 } };
    append('work_1', { type: 'created', learnerId: 'kid1', unitId: 'u1' });
    close = { execute: vi.fn(async ({ sessionId }) => {
      const { gradedPercent } = state(sessionId);
      append(sessionId, { type: 'outcome_recorded', outcomeId: `out_${sessionId}`, result: gradedPercent >= 75 ? 'passed' : 'needs_remediation', reason: 'percent' });
    }) };
    remediation = { execute: vi.fn(async () => {
      append('work_2', { type: 'created', learnerId: 'kid1', unitId: 'u1', remediationOf: 'work_1', variant: 1 });
      append('work_1', { type: 'remediation_opened', newSessionId: 'work_2', variant: 1 });
      return { status: 'opened', newSessionId: 'work_2' };
    }) };
    settle = new SettleScreenQuiz({
      curriculum: { getUnit: async () => unit },
      sessions: { readEvents: async id => logs[id] ?? [], appendEvent: async (id, event) => append(id, event) },
      reviewQueue: { enqueue: async rows => { queued.push(...rows); } },
      closeSessionOutcome: close, openRemediation: remediation, clock: () => new Date(NOW), logger: noLogs,
    });
  });

  it('hands in, grades and closes the lesson', async () => {
    expect(await link()).toBe('work_1');
    expect(await settle.execute({ workSessionId: 'work_1', answers: answers(['q2']) }))
      .toEqual({ sessionId: 'work_1', percent: 75, passingPercent: 75, passed: true });
    await vi.waitFor(() => expect(state('work_1').outcome?.result).toBe('passed'));
    expect(logs.work_1.map(event => event.type)).toEqual(['created', 'submitted', 'graded', 'outcome_recorded']);
    expect(logs.work_1[1].transport).toBe('screen');
    expect(logs.work_1[2]).toMatchObject({ correctCount: 3, totalCount: 4, missedItemIds: ['q2'], attemptIds: ['att_q1', 'att_q2', 'att_q3', 'att_q4'] });
    expect(queued.map(row => row.verdict)).toEqual(['correct', 'incorrect', 'correct', 'correct']);
  });

  it('settles a lesson once', async () => {
    await settle.execute({ workSessionId: 'work_1', answers: answers() });
    expect(await settle.execute({ workSessionId: 'work_1', answers: answers() })).toBeNull();
    expect(await link()).toBeNull();
    expect(close.execute).toHaveBeenCalledTimes(1);
  });

  it('settles once when the last answer arrives twice at the same moment', async () => {
    const both = await Promise.all([1, 2].map(() => settle.execute({ workSessionId: 'work_1', answers: answers() })));
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(close.execute).toHaveBeenCalledTimes(1);
  });

  it('makes trying again the lesson\'s next attempt', async () => {
    await settle.execute({ workSessionId: 'work_1', answers: answers(['q1', 'q2']) });
    expect(await link()).toBe('work_2');
    // Asking twice does not open a third attempt.
    expect(await link()).toBe('work_2');
    expect(remediation.execute).toHaveBeenCalledTimes(1);
  });

  it('does not link another learner, another bank, printed work or an unknown session', async () => {
    expect(await link({ learnerId: 'kid2' })).toBeNull();
    expect(await link({ bankId: 'other' })).toBeNull();
    expect(await link({ workSessionId: 'nope' })).toBeNull();
    append('work_1', { type: 'issued', artifactId: 'sheet_1' });
    expect(await link()).toBeNull();
  });

  it('leaves card courses and checkpoint lessons to their own rules', async () => {
    unit = { ...unit, practice: {} };
    expect(await link()).toBeNull();
    unit = { unitId: 'u1', bank: 'caps', checkpointAssessment: true };
    expect(await link()).toBeNull();
  });

  it('keeps the grade when closing fails', async () => {
    close.execute.mockRejectedValueOnce(new Error('printer'));
    expect(await settle.execute({ workSessionId: 'work_1', answers: answers() })).toMatchObject({ passed: true });
    expect(state('work_1').state).toBe('graded');
  });
});
