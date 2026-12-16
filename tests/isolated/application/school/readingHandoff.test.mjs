/**
 * The study-to-living-room handoff for story time.
 *
 * On 2026-12-16 a child's card in the study said "Story time is next, on the
 * living room TV" and nothing else happened: the TV stayed off, no session was
 * open, and the book he tapped when he got there played as ordinary content
 * with nobody's name on it — no credit. The handoff reserves the reader for the
 * child the study just sent, wakes its TV, and holds it for five minutes.
 *
 * It is an OFFER, never a takeover: a TV in use, or another child's session,
 * is left alone and nothing is announced on that screen.
 */
import { describe, it, expect, vi } from 'vitest';
import { ReadingSessionService as ProductionReadingSessionService } from "../../../../__app_modules/learning/school/server/application/ReadingSessionService.mjs";
import { makeReadingSessionHandler } from "../../../../__app_modules/learning/school/server/application/workflows/LearnerCardActions.mjs";
import { StoryTimeProgramLauncher, HANDOFF_HOLD_MS } from "../../../../__app_modules/learning/school/server/application/StoryTimeProgramLauncher.mjs";
import { ResolvePersonalCard } from "../../../../__app_modules/learning/school/server/application/usecases/ResolvePersonalCard.mjs";

const silent = { warn() {}, info() {}, error() {}, debug() {} };
const TEST_SCHEDULER = { withDeadline: (work) => work, every: () => () => {}, wait: async () => {} };
class ReadingSessionService extends ProductionReadingSessionService {
  constructor(config = {}) { super({ scheduler: TEST_SCHEDULER, ...config }); }
}

function rig({ playing = false, onTimeout = null } = {}) {
  const state = { now: 1_000_000 };
  const clock = () => new Date(state.now);
  const sent = [];
  const logs = [];
  const logger = {
    info: (event, data) => logs.push({ event, data }),
    warn: (event, data) => logs.push({ event, data }),
    error: (event, data) => logs.push({ event, data }),
    debug() {},
  };
  const realtime = { readingRoomChanged: (location, { kind, ...payload }) => sent.push({ event: kind, location, ...payload }) };
  const sessions = new ReadingSessionService({ realtime, logger: silent, clock, onTimeout });
  const woke = [];
  const handler = makeReadingSessionHandler({
    sessions,
    isPlaying: typeof playing === 'function' ? playing : () => playing,
    wakeScreen: async (args) => { woke.push(args); return { ok: true }; },
    realtime, clock, logger, ackTimeoutMs: 0, initialDeliveryBudgetMs: 0,
  });
  return {
    sessions, handler, sent, logs, woke,
    tick: (ms) => { state.now += ms; },
    handoff: (learnerId) => handler({ learnerId, location: 'livingroom', target: 'livingroom-tv', origin: 'handoff', holdMs: HANDOFF_HOLD_MS }),
    refusals: () => sent.filter((m) => /refused/.test(m.event)),
  };
}

describe('story-time handoff: the reader is reserved for the child the study sent', () => {
  it('opens a session for that child and wakes the TV', async () => {
    const r = rig();
    const result = await r.handoff('learner_s');
    expect(result.status).toBe('reading_session_presenting');
    expect(r.sessions.current('livingroom')).toMatchObject({ learnerId: 'learner_s', idleTimeoutMs: HANDOFF_HOLD_MS });
    expect(r.woke).toEqual([{ target: 'livingroom-tv', location: 'livingroom' }]);
    expect(r.logs.find((l) => l.event === 'school.reading.handoff-reserved')?.data).toMatchObject({ learnerId: 'learner_s', holdMs: HANDOFF_HOLD_MS });
  });

  it('holds the reader for five minutes, then lets it go (and the reader end policy runs)', async () => {
    const onTimeout = vi.fn(async () => ({ action: 'tv-off' }));
    const r = rig({ onTimeout });
    await r.handoff('learner_s');
    r.tick(HANDOFF_HOLD_MS - 1_000); // well past the ordinary 2-minute idle window
    expect(await r.sessions.sweep()).toEqual([]);
    expect(r.sessions.current('livingroom')).toMatchObject({ learnerId: 'learner_s' });
    r.tick(2_000);
    const closed = await r.sessions.sweep();
    expect(closed.map((s) => s.learnerId)).toEqual(['learner_s']);
    expect(r.sessions.current('livingroom')).toBeNull();
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('the child acting at the reader spends the hold: the ordinary idle window applies from there', async () => {
    const r = rig();
    await r.handoff('learner_s');
    r.tick(60_000);
    const updated = r.sessions.update('livingroom', { heldPick: { contentId: 'plex:1' } });
    expect(updated).toMatchObject({ heldUntil: null });
    expect(updated.idleTimeoutMs).toBeLessThan(HANDOFF_HOLD_MS);
  });

  it('never takes a TV that is playing something: no session, no wake, nothing said on that screen', async () => {
    const r = rig({ playing: true });
    const result = await r.handoff('learner_s');
    expect(result).toMatchObject({ status: 'reading_session_handoff_skipped', reason: 'content-playing' });
    expect(r.sessions.current('livingroom')).toBeNull();
    expect(r.woke).toEqual([]);
    expect(r.sent).toEqual([]);
  });

  it('treats an unreadable "is anything playing" as a skip, not a guess', async () => {
    const r = rig({ playing: () => { throw new Error('tracker down'); } });
    const result = await r.handoff('learner_s');
    expect(result).toMatchObject({ status: 'reading_session_handoff_skipped', reason: 'playback-unreadable' });
    expect(r.woke).toEqual([]);
  });

  it('leaves another child\'s session alone', async () => {
    const r = rig();
    r.sessions.open({ location: 'livingroom', learnerId: 'learner_a', target: 'livingroom-tv' });
    const before = r.sessions.current('livingroom');
    const result = await r.handoff('learner_s');
    expect(result).toMatchObject({ status: 'reading_session_handoff_skipped', reason: 'occupied' });
    expect(r.sessions.current('livingroom')).toBe(before);
    expect(r.refusals()).toEqual([]);
    expect(r.woke).toEqual([]);
  });

  it('a second handoff for the same child is a no-op, not a second session', async () => {
    const r = rig();
    await r.handoff('learner_s');
    const first = r.sessions.current('livingroom');
    const again = await r.handoff('learner_s');
    expect(again.status).toBe('reading_session_open');
    expect(r.sessions.current('livingroom').sessionId).toBe(first.sessionId);
    expect(r.woke).toHaveLength(1);
  });

  it('a sibling taking the reader spends the hold too', async () => {
    const r = rig();
    await r.handoff('learner_s');
    // Make the launch card rendered (switchable), the way the TV's ACK would.
    const s = r.sessions.current('livingroom');
    r.sessions.acknowledge('livingroom', s.pendingPresentation);
    const switched = r.sessions.beginSwitch({ location: 'livingroom', learnerId: 'learner_a', target: 'livingroom-tv' });
    expect(switched?.session).toMatchObject({ heldUntil: null });
  });
});

describe('StoryTimeProgramLauncher.handoff', () => {
  const launcher = (startReadingSession) => new StoryTimeProgramLauncher({
    readingLog: { listForDay: async () => [] }, assignments: { get: async () => null },
    logger: silent, startReadingSession,
  });

  it('asks for a held reader in the handoff mode', async () => {
    const start = vi.fn(async () => ({ status: 'reading_session_presenting' }));
    expect(await launcher(start).handoff({ userId: 'learner_s' })).toEqual({ decision: 'dispatched', reason: null });
    expect(start).toHaveBeenCalledWith({ learnerId: 'learner_s', origin: 'handoff', holdMs: HANDOFF_HOLD_MS });
  });

  it('reports a skip as a skip', async () => {
    const start = async () => ({ status: 'reading_session_handoff_skipped', reason: 'content-playing' });
    expect(await launcher(start).handoff({ userId: 'learner_s' })).toEqual({ decision: 'skipped', reason: 'content-playing' });
  });

  it('a Portal launch that opened the reader is dispatched, not "failed"', async () => {
    const start = async () => ({ status: 'reading_session_presenting' });
    expect(await launcher(start).launch({ userId: 'learner_s' })).toMatchObject({ decision: 'dispatched' });
  });
});

describe('the study card hands the child off when it sends them elsewhere', () => {
  const AWAY = { kind: 'elsewhere', programId: 'story-time', label: 'Story time', locationHint: 'on the living room TV' };

  function card({ handoff }) {
    const info = vi.fn();
    const uc = new ResolvePersonalCard({
      buildAgenda: { execute: async () => ({ offers: [], createdSessions: [], document: { id: 'agenda' } }) },
      receipts: { print: async () => ({ printed: true }) },
      prereader: { isPrereader: () => true, steps: async () => [AWAY, { kind: 'done' }], launchScreen: async () => ({ decision: 'dispatched' }), handoff },
      logger: { info, warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
    });
    return { uc, info };
  }

  it('tells the program the child is on their way, and answers the tap without waiting for the TV', async () => {
    let release;
    const handoff = vi.fn(() => new Promise((resolve) => { release = resolve; }));
    const { uc, info } = card({ handoff });
    expect(await uc.execute({ learnerId: 'learner_s' })).toMatchObject({ status: 'go_elsewhere', programId: 'story-time' });
    await vi.waitFor(() => expect(handoff).toHaveBeenCalledWith({ learnerId: 'learner_s', programId: 'story-time' }));
    release({ decision: 'dispatched', reason: null });
    await vi.waitFor(() => expect(info.mock.calls.find(([e]) => e === 'school.card.handoff')?.[1])
      .toMatchObject({ learnerId: 'learner_s', programId: 'story-time', decision: 'dispatched' }));
  });

  it('a handoff that throws never touches the tap', async () => {
    const { uc } = card({ handoff: async () => { throw new Error('tv down'); } });
    expect(await uc.execute({ learnerId: 'learner_s' })).toMatchObject({ status: 'go_elsewhere' });
  });
});
