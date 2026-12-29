import { describe, it, expect, beforeEach } from 'vitest';
import { EnforceArcadeGameBudget } from "./EnforceArcadeGameBudget.mjs";
import { ArcadeGameSession } from "../../domain/entities/ArcadeGameSession.mjs";
import { ArcadeGameSessionState } from "../../domain/value-objects/ArcadeGameSessionState.mjs";

const T0 = Date.parse('2026-09-11T20:00:00.000Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();
const MIN = 60_000;
const quiet = { info() {}, warn() {}, error() {} };

/** A session with exactly `playedSec` of observed play. */
function session(playedSec) {
  const s = ArcadeGameSession.open({
    id: 'ps_1', deviceId: 'tv', surface: 'console-emulator',
    content: { contentId: 'g' }, trustedGapMs: 3_600_000,
  });
  s.observe({ state: ArcadeGameSessionState.PLAYING, observedAt: at(0) });
  if (playedSec) s.observe({ state: ArcadeGameSessionState.PLAYING, observedAt: at(playedSec) });
  return s;
}

let killed, spoken, notified, sessions;
const terminator = { endPlay: async (d) => { killed.push(d); return { ok: true }; } };
const speaker = { say: async (d, t) => { spoken.push(t); return true; } };
const notify = async (_s, p) => { notified.push(p); };

const build = (grantedMs, over = {}) => new EnforceArcadeGameBudget({
  grants: { forSession: async () => (grantedMs === undefined ? null : { grantedMs, grantRef: 'g1' }) },
  terminator, speaker, notify, sessions, logger: quiet, ...over,
});

beforeEach(() => {
  killed = []; spoken = []; notified = [];
  sessions = { saved: [], save: async (s) => sessions.saved.push(s.id) };
});

describe('EnforceArcadeGameBudget — refuses to act without authority', () => {
  it('does nothing when there is no grant', async () => {
    await build(undefined).progress(session(60 * 60));
    expect(killed).toEqual([]);
    expect(notified).toEqual([]);
  });

  it('does nothing when the grant cannot be fetched', async () => {
    const e = build(MIN, { grants: { forSession: async () => { throw new Error('economy down'); } } });
    await e.progress(session(60 * 60));
    expect(killed).toEqual([]);
  });

  it('an unlimited grant never warns and never expires', async () => {
    await build(null).progress(session(10 * 60 * 60));
    expect(killed).toEqual([]);
    expect(spoken).toEqual([]);
  });
});

describe('EnforceArcadeGameBudget — the warning ladder runs before anything is killed', () => {
  it('warns on screen and out loud together', async () => {
    await build(30 * MIN).progress(session(25 * 60 + 1));
    expect(notified[0].warning).toMatch(/SAVE YOUR GAME/);
    expect(spoken[0]).toMatch(/save your game/i);
    expect(killed).toEqual([]);
  });

  it('does not repeat a rung it already announced', async () => {
    const e = build(30 * MIN);
    await e.progress(session(25 * 60 + 1));
    await e.progress(session(25 * 60 + 30));
    expect(notified).toHaveLength(1);
  });

  it('warns rather than expiring in the same tick', async () => {
    // A tick that crosses a rung says its piece; expiry waits for the next one.
    await build(30 * MIN).progress(session(30 * 60 - 10));
    expect(killed).toEqual([]);
  });
});

describe('EnforceArcadeGameBudget — expiry', () => {
  it('stops play and settles the session as expired', async () => {
    const e = build(10 * MIN);
    const s = session(20 * 60);
    await e.progress(s);           // crosses rungs -> warns
    await e.progress(s);           // still warning down the ladder
    await e.progress(s);
    await e.progress(s);           // ladder exhausted -> expires
    expect(killed).toEqual(['tv']);
    expect(s.isEnded()).toBe(true);
    expect(s.endReason).toBe('expired');
    expect(sessions.saved).toEqual(['ps_1']);
  });

  it('announces the ended session after a successful stop and durable settlement', async () => {
    const ended = [];
    const e = build(10 * MIN, { announcer: { ended: async (s) => ended.push(s.toSnapshot()) } });
    const s = session(20 * 60);
    for (let i = 0; i < 5; i += 1) await e.progress(s);
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ id: 'ps_1', status: 'ended', endReason: 'expired' });
  });

  it('does NOT settle the session when the stop failed', async () => {
    // The game is still running; recording it as finished would stop the meter
    // while a child keeps playing.
    const e = build(10 * MIN, { terminator: { endPlay: async () => ({ ok: false, error: 'adb gone' }) } });
    const s = session(20 * 60);
    for (let i = 0; i < 5; i += 1) await e.progress(s);
    expect(s.isEnded()).toBe(false);
    expect(sessions.saved).toEqual([]);
  });

  it('a failing speaker never blocks the stop', async () => {
    const e = build(10 * MIN, { speaker: { say: async () => { throw new Error('mute'); } } });
    const s = session(20 * 60);
    for (let i = 0; i < 5; i += 1) await e.progress(s);
    expect(killed).toEqual(['tv']);
  });

  it('ignores an already-ended session', async () => {
    const s = session(20 * 60);
    s.end({ endedAt: at(1300), reason: 'quit' });
    await build(MIN).progress(s);
    expect(killed).toEqual([]);
  });
});

describe('EnforceArcadeGameBudget — construction', () => {
  it('requires the grant and terminator ports', () => {
    expect(() => new EnforceArcadeGameBudget({ terminator })).toThrow(/grants/);
    expect(() => new EnforceArcadeGameBudget({ grants: { forSession: async () => null } })).toThrow(/terminator/);
  });
});

// J15-D: what each answer from the grants port means to the enforcer.
describe('EnforceArcadeGameBudget: the grant contract', () => {
  const logged = () => { const seen = []; return { seen, logger: { info() {}, warn: (e, d) => seen.push(['warn', e, d]), error: (e, d) => seen.push(['error', e, d]) } }; };
  const withGrant = (grant, log) => build(0, { grants: { forSession: async () => grant }, ...(log ? { logger: log.logger } : {}) });

  it('null is abstention: nothing is enforced and nothing is reported', async () => {
    const log = logged();
    await withGrant(null, log).progress(session(60 * 60));
    expect([killed, spoken, notified, log.seen]).toEqual([[], [], [], []]);
  });

  it.each([
    ['an empty object', {}],
    ['a grant with only a ref', { grantRef: 'g1' }],
    ['a time left undefined', { grantedMs: undefined, grantRef: 'g1' }],
    ['a time that is not a number', { grantedMs: '600000', grantRef: 'g1' }],
    ['something that is not an object', 'unlimited'],
  ])('%s is malformed: reported as such, and neither unlimited nor a reason to stop a game', async (_name, grant) => {
    const log = logged();
    await withGrant(grant, log).progress(session(60 * 60));
    expect([killed, spoken, notified]).toEqual([[], [], []]);
    expect(log.seen).toEqual([['error', 'arcade.budget.grant_malformed', expect.objectContaining({ sessionId: 'ps_1', deviceId: 'tv', grantRef: grant?.grantRef ?? null })]]);
  });

  it('explicit null time is unlimited: no warning, no stop, no report', async () => {
    const log = logged();
    await withGrant({ grantedMs: null, grantRef: 'admin' }, log).progress(session(10 * 60 * 60));
    expect([killed, spoken, log.seen]).toEqual([[], [], []]);
  });

  it('zero is no time at all: the game is stopped', async () => {
    await withGrant({ grantedMs: 0, grantRef: 'unpaid' }).progress(session(1));
    expect(killed).toEqual(['tv']);
  });

  it('a jump across the 300, 60 and 20 second rungs says the most urgent one, once, then stops at zero', async () => {
    const e = withGrant({ grantedMs: 30 * MIN, grantRef: 'g1' });
    await e.progress(session(30 * 60 - 15));   // 15 s left: all three rungs crossed at once
    expect(spoken).toEqual(['20 seconds of arcade time left. Please save your game.']);
    await e.progress(session(30 * 60 - 10));   // nothing more to say
    expect(spoken).toHaveLength(1);
    expect(killed).toEqual([]);
    await e.progress(session(30 * 60));
    expect(killed).toEqual(['tv']);
  });
});
