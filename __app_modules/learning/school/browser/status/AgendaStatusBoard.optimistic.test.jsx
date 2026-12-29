import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import AgendaStatusBoard from "./AgendaStatusBoard.jsx";
import { applyBoardChange, boardChangeFromSchoolEvent, boardChangeFromGateEvent, summarize } from "./agendaStatusModel.js";

// 2026-12-01: a learner's fresh server recompute took 0.5-1 s on the loaded
// host, so a disc turned that long after the event. The board now paints what
// the event says at once and lets the re-read (which still runs) have the last
// word.
vi.mock("../schoolApi.js", () => ({
  schoolApi: { agendaPreview: vi.fn(), boardDay: vi.fn(), stateGates: vi.fn(), earningsRoster: vi.fn(), boardCoins: vi.fn(), learnerTerm: vi.fn() },
}));
const wsHandlers = [];
vi.mock("../../../../../frontend/src/hooks/useWebSocket.js", () => ({
  useWebSocketSubscription: (topic, cb) => { wsHandlers.push({ topic, cb }); },
}));
vi.mock('../../../../../frontend/src/services/WebSocketService.js', async () => {
  const { createSchoolRealtimeSource } = await import('#testlib/school/realtimeSource.mjs');
  return { wsService: createSchoolRealtimeSource() };
});
import { schoolApi } from "../schoolApi.js";
import { schoolLog } from "../schoolLog.js";

const DAY = '2026-12-01';
const KID = [{ id: 'learner1', name: 'Learner One' }];
const latest = (topic) => wsHandlers.filter((h) => h.topic === topic).at(-1);
const discs = () => [...document.querySelectorAll('.school-status-board__pill')].map((li) => li.dataset.state);

function deferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

function digest(sessions = [], dayCompletion = null) {
  return { ok: true, status: 200, data: { studyDay: DAY, learners: [{ learnerId: 'learner1', sessions, ...(dayCompletion ? { dayCompletion } : {}) }] } };
}

const MATH_SCI = {
  ok: true, status: 200, data: {
    sections: [
      { subject: 'math', next: { unitId: 'math.1' }, obligation: { state: 'obligated' } },
      { subject: 'science', next: { unitId: 'sci.1' }, obligation: { state: 'obligated' } },
    ],
    entries: [{ unitId: 'math.1', subject: 'math' }, { unitId: 'sci.1', subject: 'science' }],
  },
};

let selfService;
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  wsHandlers.length = 0;
  schoolApi.stateGates.mockResolvedValue({ ok: false });
  schoolApi.learnerTerm.mockResolvedValue({ ok: false });
  schoolApi.earningsRoster.mockResolvedValue({ ok: false });
  schoolApi.boardCoins.mockResolvedValue({ ok: false });
  selfService = vi.spyOn(schoolLog, 'selfService');
});
afterEach(() => { selfService.mockRestore(); });

/** Board on screen with both discs pending; the next digest read hangs until released. */
async function boardWithHungReread(plan = MATH_SCI) {
  schoolApi.boardDay.mockResolvedValue(digest());
  schoolApi.agendaPreview.mockResolvedValue(plan);
  render(<AgendaStatusBoard kids={KID} day={DAY} />);
  await screen.findByLabelText(/of \d+ done/);
  const reread = deferred();
  schoolApi.boardDay.mockImplementation(() => reread.promise);
  return reread;
}

describe('the board paints what the event says, before its re-read lands', () => {
  it('a passed assessment turns that disc green within one render', async () => {
    const reread = await boardWithHungReread();
    expect(discs()).toEqual(['pending', 'pending']);
    const reads = schoolApi.boardDay.mock.calls.length;

    act(() => {
      latest('school').cb({ event: 'assessment-changed', learnerId: 'learner1', unitId: 'math.1', sessionId: 's1', result: 'passed', studyDay: DAY });
    });

    expect(discs()).toEqual(['passed', 'pending']);
    expect(screen.getByLabelText('1 of 2 done')).toBeTruthy();
    // The re-read still runs; it has not landed.
    expect(schoolApi.boardDay.mock.calls.length).toBe(reads + 1);
    await waitFor(() => expect(selfService).toHaveBeenCalledWith('status-board.event-applied', expect.objectContaining({
      learnerId: 'learner1', event: 'assessment-changed', msFromEvent: expect.any(Number),
    })));

    // The server agrees: no mismatch, and the landing is measured.
    await act(async () => { reread.resolve(digest([{ unitId: 'math.1', subject: 'math', outcome: { result: 'passed' } }])); });
    await waitFor(() => expect(selfService).toHaveBeenCalledWith('status-board.reread-landed', expect.objectContaining({
      learnerId: 'learner1', event: 'assessment-changed', msFromEvent: expect.any(Number),
    })));
    expect(selfService).not.toHaveBeenCalledWith('status-board.reconcile-mismatch', expect.anything());
    expect(discs()).toEqual(['passed', 'pending']);
  });

  it('the re-read wins: a disagreeing answer reconciles the card to the server and is logged', async () => {
    const reread = await boardWithHungReread();
    act(() => {
      latest('school').cb({ event: 'assessment-changed', learnerId: 'learner1', unitId: 'math.1', sessionId: 's1', result: 'passed', studyDay: DAY });
    });
    expect(discs()).toEqual(['passed', 'pending']);

    // The server says the sheet still needs a retry.
    await act(async () => { reread.resolve(digest([{ unitId: 'math.1', subject: 'math', outcome: { result: 'needs_remediation' } }])); });
    await waitFor(() => expect(discs()).toEqual(['needs-retry', 'pending']));
    expect(selfService).toHaveBeenCalledWith('status-board.reconcile-mismatch', expect.objectContaining({
      learnerId: 'learner1', event: 'assessment-changed', unitId: 'math.1', applied: 'passed', server: 'needs-retry',
    }));
  });

  it('a sheet issued turns the disc amber; an unknown unit changes nothing but still re-reads', async () => {
    await boardWithHungReread();
    act(() => { latest('school').cb({ event: 'session-issued', learnerId: 'learner1', unitId: 'sci.1', sessionId: 's2', type: 'worksheet' }); });
    expect(discs()).toEqual(['pending', 'in-progress']);
    const reads = schoolApi.boardDay.mock.calls.length;
    act(() => { latest('school').cb({ event: 'session-issued', learnerId: 'learner1', unitId: 'other.9', sessionId: 's3' }); });
    expect(discs()).toEqual(['pending', 'in-progress']);
    expect(schoolApi.boardDay.mock.calls.length).toBe(reads + 1);
  });

  it('a printed sheet steps its program disc by the plan\'s own count', async () => {
    const plan = { ok: true, status: 200, data: {
      sections: [{ subject: 'art', obligation: { state: 'obligated' },
        next: { unitId: 'printed-activity:mazes', obligationProgress: { completed: 0, total: 2 } } }],
      entries: [{ unitId: 'printed-activity:mazes', subject: 'art', program: 'printed-activity' }],
    } };
    await boardWithHungReread(plan);
    const sheet = { event: 'printed-activity-complete', learnerId: 'learner1', corpusId: 'mazes', unitId: 'printed-activity:mazes', studyDay: DAY };
    act(() => { latest('school').cb(sheet); });
    expect(discs()).toEqual(['in-progress']);
    act(() => { latest('school').cb(sheet); });
    expect(discs()).toEqual(['passed']);
  });

  it('a finished piano lesson turns its assignment green', async () => {
    const plan = { ok: true, status: 200, data: {
      sections: [{ subject: 'arts', obligation: { state: 'obligated' }, next: { unitId: 'piano-course:plex:1' } }],
      entries: [{ unitId: 'piano-course:plex:1', subject: 'arts', program: 'piano-course' }],
    } };
    await boardWithHungReread(plan);
    act(() => { latest('school').cb({ event: 'piano-lesson-complete', learnerId: 'learner1', courseId: 'plex:1', unitId: 'piano-course:plex:1', studyDate: DAY }); });
    expect(discs()).toEqual(['passed']);
    expect(screen.getByTestId('board-day-done')).toBeTruthy();
  });

  it('the day gate turning satisfied shows the check at once', async () => {
    schoolApi.boardDay.mockResolvedValue(digest([], { state: 'incomplete' }));
    schoolApi.agendaPreview.mockResolvedValue(MATH_SCI);
    render(<AgendaStatusBoard kids={KID} day={DAY} />);
    await screen.findByLabelText('0 of 2 done');
    schoolApi.boardDay.mockImplementation(() => new Promise(() => {}));
    act(() => {
      latest('state-gates').cb({ householdRevision: 5, ordinal: 1, kind: 'GateStateChanged', payload: {
        gateId: 'school.day-complete', subject: { kind: 'learner', id: 'learner1' },
        period: { id: `school-day:${DAY}` }, from: 'unsatisfied', to: 'satisfied',
      } });
    });
    expect(screen.getByTestId('board-day-done')).toBeTruthy();
  });

  it('an event for another study day paints nothing', async () => {
    await boardWithHungReread();
    act(() => {
      latest('school').cb({ event: 'assessment-changed', learnerId: 'learner1', unitId: 'math.1', result: 'passed', studyDay: '2026-11-30' });
    });
    expect(discs()).toEqual(['pending', 'pending']);
  });
});

describe('State Gates events that arrive late, twice or without an order', () => {
  const gate = (householdRevision, ordinal, to, extra = {}) => ({
    ...(householdRevision == null ? {} : { householdRevision, ordinal }), transitionId: `t:${householdRevision}:${ordinal}`, kind: 'GateStateChanged',
    payload: { gateId: 'school.day-complete', subject: { kind: 'learner', id: 'learner1' }, period: { id: `school-day:${DAY}` }, from: 'unsatisfied', to },
    ...extra,
  });
  const retired = (householdRevision, ordinal, period = DAY) => ({
    householdRevision, ordinal, kind: 'StateRetired',
    payload: { observationKind: 'gate', gateId: 'school.day-complete', subject: { kind: 'learner', id: 'learner1' }, period: { id: `school-day:${period}` }, cause: 'policy_activated' },
  });
  const hear = (event) => act(() => { latest('state-gates').cb(event); });
  /** A board whose re-reads never land, so only the events paint. */
  async function board({ verdict = 'incomplete', ringRevision = null } = {}) {
    if (ringRevision != null) schoolApi.stateGates.mockResolvedValue({ ok: true, status: 200, data: { currentRevision: ringRevision, items: [] } });
    schoolApi.boardDay.mockResolvedValue(digest([], { state: verdict }));
    schoolApi.agendaPreview.mockResolvedValue(MATH_SCI);
    render(<AgendaStatusBoard kids={KID} day={DAY} />);
    if (verdict === 'complete') await screen.findByTestId('board-day-done'); else await screen.findByLabelText('0 of 2 done');
    schoolApi.boardDay.mockImplementation(() => new Promise(() => {}));
  }
  const done = () => screen.queryByTestId('board-day-done') !== null;

  it('IF09.4: a delayed duplicate with a lower ordinal re-reads and does not repaint the old state', async () => {
    await board();
    hear(gate(7, 1, 'unsatisfied'));
    hear(gate(7, 3, 'satisfied'));
    expect(done()).toBe(true);
    const reads = schoolApi.boardDay.mock.calls.length;
    hear(gate(7, 1, 'unsatisfied'));
    expect(done()).toBe(true);
    expect(schoolApi.boardDay.mock.calls.length).toBe(reads + 1);
  });

  it('IF09.4: reversed revisions keep the newer state, even when the newer envelope was about another gate', async () => {
    await board();
    hear(gate(9, 0, 'satisfied'));
    hear(gate(8, 4, 'unsatisfied'));
    expect(done()).toBe(true);
    hear({ householdRevision: 12, ordinal: 0, kind: 'StateObservation', payload: { observationKind: 'gate', current: { gateId: 'other.gate' } } });
    hear(gate(11, 0, 'unsatisfied'));
    expect(done()).toBe(true);
    // Revisions 13 to 19 published nothing for this board: a gap is not an error.
    hear(gate(20, 0, 'unsatisfied'));
    expect(done()).toBe(false);
  });

  it('IF09.4: an envelope older than the snapshot, or with no order, only asks for a re-read', async () => {
    await board({ verdict: 'complete', ringRevision: 30 });
    const reads = schoolApi.boardDay.mock.calls.length;
    hear(gate(30, 2, 'unsatisfied'));
    hear(gate(null, null, 'unsatisfied'));
    expect(done()).toBe(true);
    expect(schoolApi.boardDay.mock.calls.length).toBe(reads + 2);
  });

  it("IF09.5: retiring today's day-complete gate withdraws the verdict and re-reads that learner", async () => {
    await board({ verdict: 'complete' });
    const reads = schoolApi.boardDay.mock.calls.length;
    hear(retired(40, 2));
    expect(done()).toBe(false);
    expect(schoolApi.boardDay.mock.calls.length).toBe(reads + 1);
    expect(schoolApi.boardDay.mock.calls.at(-1)[1]).toEqual({ learnerId: 'learner1' });
  });

  it('IF09.5: a retired gate for a past day leaves the card alone', async () => {
    await board({ verdict: 'complete' });
    const reads = schoolApi.boardDay.mock.calls.length;
    hear(retired(40, 2, '2026-11-30'));
    expect(done()).toBe(true);
    expect(schoolApi.boardDay.mock.calls.length).toBe(reads);
  });
});

describe('event → change, as a pure model', () => {
  it('reads only what the payload says, never guessing', () => {
    expect(boardChangeFromSchoolEvent({ event: 'assessment-changed', unitId: 'u', result: 'passed' })).toEqual({ kind: 'unit', unitId: 'u', state: 'passed' });
    expect(boardChangeFromSchoolEvent({ event: 'assessment-changed', unitId: 'u', result: 'needs_remediation' })).toEqual({ kind: 'unit', unitId: 'u', state: 'needs-retry' });
    // A grade correction names no result: re-read only.
    expect(boardChangeFromSchoolEvent({ event: 'assessment-changed', unitId: 'u' })).toBeNull();
    expect(boardChangeFromSchoolEvent({ event: 'session-issued', unitId: 'u' })).toEqual({ kind: 'unit', unitId: 'u', state: 'in-progress' });
    expect(boardChangeFromSchoolEvent({ event: 'media-lesson-complete', unitId: 'u' })).toEqual({ kind: 'unit', unitId: 'u', state: 'in-progress' });
    expect(boardChangeFromSchoolEvent({ event: 'piano-lesson-complete', unitId: 'piano-course:c' })).toEqual({ kind: 'unit', unitId: 'piano-course:c', state: 'passed' });
    expect(boardChangeFromSchoolEvent({ event: 'piano-lesson-complete', courseId: 'c' })).toBeNull();
    expect(boardChangeFromSchoolEvent({ event: 'story-read', unitId: 'story-time:daily', pickId: 'p' })).toEqual({ kind: 'step', unitId: 'story-time:daily', key: 'story-read|p' });
    expect(boardChangeFromSchoolEvent({ event: 'book-log-changed', unitId: 'x' })).toBeNull();
    expect(boardChangeFromGateEvent({ kind: 'GateStateChanged', payload: { gateId: 'school.day-complete', to: 'satisfied', period: { id: 'school-day:2026-12-01' } } }))
      .toEqual({ kind: 'day', done: true, studyDay: '2026-12-01' });
    expect(boardChangeFromGateEvent({ kind: 'GateStateChanged', payload: { gateId: 'fitness.weekly-rings', to: 'satisfied' } })).toBeNull();
  });

  it('never lowers a disc, and only changes what it names', () => {
    const summary = summarize([{ subject: 'math', next: { unitId: 'm' } }], [{ unitId: 'p', subject: 'math', outcome: { result: 'passed' } }]);
    expect(applyBoardChange(summary, { kind: 'unit', unitId: 'p', state: 'in-progress' })).toBeNull();
    expect(applyBoardChange(summary, { kind: 'unit', unitId: 'nope', state: 'passed' })).toBeNull();
    const next = applyBoardChange(summary, { kind: 'unit', unitId: 'm', state: 'passed' });
    expect(next.summary).toMatchObject({ total: 2, done: 2 });
    expect(next.applied).toEqual({ unitId: 'm', state: 'passed' });
    expect(summary.done).toBe(1); // the input is untouched
  });
});

describe('a re-read that fails while the server restarts', () => {
  const failWith = async (response) => {
    const errors = vi.spyOn(schoolLog, 'selfServiceError').mockImplementation(() => {});
    const reread = await boardWithHungReread();
    act(() => { latest('school').cb({ event: 'assessment-changed', learnerId: 'learner1', unitId: 'math.1', sessionId: 's1', result: 'passed', studyDay: DAY }); });
    await act(async () => { reread.resolve(response); });
    await waitFor(() => expect(selfService).toHaveBeenCalledWith('status-board.reread-retry', expect.objectContaining({ learnerId: 'learner1' })));
    return errors;
  };

  it('status-board.reread-failed is not logged for a restart failure', async () => {
    const errors = await failWith({ ok: false, status: 502, data: null, restart: true });
    expect(errors).not.toHaveBeenCalledWith('status-board.reread-failed', expect.anything());
    errors.mockRestore();
  });

  it.each([500, 502])('still logs a %i the app answered itself', async (status) => {
    const errors = await failWith({ ok: false, status, data: { error: 'upstream' } });
    expect(errors).toHaveBeenCalledWith('status-board.reread-failed', expect.objectContaining({ status }));
    errors.mockRestore();
  });
});
