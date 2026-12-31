/**
 * A card or book tapped AGAIN at a reader with an open session.
 *
 * On 2026-12-30 a child's book was refused `read-recently`. They tapped their
 * card again, then the book again, 21 and 25 s later: both were swallowed by
 * the trigger debounce and nothing changed on screen. A third card tap was
 * accepted, but did not move the idle deadline, and the session timed out 26 s
 * later with the child still there.
 *
 * Two rules: a debounced tap is ANSWERED (never acted on), and a card tapped
 * at an open session is activity.
 */
import { describe, it, expect } from 'vitest';
import { ReadingSessionService } from '../../../../__app_modules/learning/school/server/application/ReadingSessionService.mjs';
import { ReadingSessionInterceptor } from '../../../../__app_modules/learning/school/server/application/readingSessionInterceptor.mjs';
import { makeReadingSessionHandler } from '../../../../__app_modules/learning/school/server/application/workflows/LearnerCardActions.mjs';

const silent = { warn() {}, info() {}, error() {}, debug() {} };
const scheduler = { withDeadline: (work) => work, every: () => () => {}, wait: async () => {} };
const LOCATION = 'reader-a';
const TARGET = 'screen-a';
const SUGGESTIONS = [{ contentId: 'book:2', title: 'Two' }, { contentId: 'book:3', title: 'Three' }];

function rig({ repeat = null, mode = {} } = {}) {
  const state = { now: 1_000_000, repeat };
  const clock = () => new Date(state.now);
  const sent = [];
  const realtime = { readingRoomChanged: (location, { kind, ...payload }) => sent.push({ ...payload, event: kind, location }) };
  const sessions = new ReadingSessionService({ realtime, clock, logger: silent, scheduler, idleTimeoutMs: 120_000 });
  const interceptor = new ReadingSessionInterceptor({
    sessions, realtime, clock, logger: silent,
    storyTime: {
      status: async () => ({ enrolled: true, error: false, count: 0, target: 2, ...mode }),
      repeatCheck: async () => state.repeat,
    },
  });
  const handler = makeReadingSessionHandler({ sessions, realtime, clock, logger: silent, isPlaying: () => false });
  const bookTap = (contentId) => ({ kind: 'content', location: LOCATION, target: TARGET, expression: { action: 'play', contentId } });
  const cardTap = (learnerId) => ({ kind: 'learner', op: 'reading-session', learnerId, location: LOCATION, target: TARGET });
  return {
    state, sent, sessions, interceptor, bookTap, cardTap,
    tick: (ms) => { state.now += ms; },
    card: (learnerId) => handler({ learnerId, location: LOCATION, target: TARGET }),
    again: (response, sinceMs = 20_000) => interceptor.noteRepeatedTap({ location: LOCATION, response, sinceMs }),
    open: (learnerId = 'learner-a') => {
      sessions.open({ location: LOCATION, learnerId, target: TARGET });
      sent.length = 0;
    },
  };
}
const REPEAT = { refuse: true, lastReadOn: '2026-12-29', today: '2026-12-30', noRepeatDays: 4, suggestions: SUGGESTIONS };

describe('the same learner\'s card at an open session is activity', () => {
  it('refreshes the idle deadline', async () => {
    const r = rig();
    r.open();
    r.tick(108_000);
    expect(await r.card('learner-a')).toMatchObject({ status: 'reading_session_open' });
    r.tick(26_000);
    expect(await r.sessions.sweep()).toEqual([]);
    expect(r.sessions.current(LOCATION)).not.toBeNull();
    r.tick(95_000);
    expect(await r.sessions.sweep()).toHaveLength(1);
  });

  it('keeps the same session, face and revision, and marks the replay as a tap', async () => {
    const r = rig();
    r.open();
    const before = r.sessions.current(LOCATION);
    r.tick(50_000);
    await r.card('learner-a');
    const after = r.sessions.current(LOCATION);
    expect(after).toMatchObject({ sessionId: before.sessionId, presentationId: before.presentationId, revision: before.revision });
    expect(r.sent).toEqual([expect.objectContaining({ event: 'session-open', tapped: true, sessionId: before.sessionId })]);
  });

  it('counts during the countdown too, where the card itself is refused', async () => {
    const r = rig();
    r.open();
    await r.interceptor.claim(r.bookTap('book:1'));
    r.tick(100_000);
    await r.card('learner-a');
    r.tick(30_000);
    expect(await r.sessions.sweep()).toEqual([]);
  });

  it('a refused card of ANOTHER learner does not hold the session open', async () => {
    const r = rig();
    r.open();
    await r.interceptor.claim(r.bookTap('book:1'));
    r.tick(100_000);
    await r.card('learner-b');
    r.tick(30_000);
    expect(await r.sessions.sweep()).toHaveLength(1);
  });

  it('a touch never moves the clock of a playing story', () => {
    const r = rig();
    r.open();
    r.sessions.update(LOCATION, { state: 'reading' });
    const at = r.sessions.current(LOCATION).lastActivityAt;
    r.tick(5_000);
    r.sessions.touch(LOCATION);
    expect(r.sessions.current(LOCATION).lastActivityAt).toBe(at);
  });
});

describe('a debounced tap at an open session', () => {
  it('re-shows the refusal, with its suggestions, for the refused book', async () => {
    const r = rig({ repeat: REPEAT });
    r.open();
    await r.interceptor.claim(r.bookTap('book:1'));
    r.sent.length = 0;
    r.tick(24_000);
    expect(r.again(r.bookTap('book:1'))).toBe(true);
    expect(r.sent).toEqual([expect.objectContaining({
      event: 'book-refused', reason: 'read-recently', contentId: 'book:1', suggestions: SUGGESTIONS, tapped: true,
    })]);
    expect(r.sessions.current(LOCATION)).toMatchObject({ state: 'prompt' });
    r.tick(110_000);
    expect(await r.sessions.sweep()).toEqual([]);
  });

  it('re-shows a refusal made while the launch card was still arriving', async () => {
    const r = rig({ repeat: REPEAT });
    const reserved = r.sessions.open({ location: LOCATION, learnerId: 'learner-a', target: TARGET, state: 'starting' });
    const { pendingPresentation } = r.sessions.activate(LOCATION, reserved.sessionId);
    await r.interceptor.claim(r.bookTap('book:1'));
    r.sessions.acknowledge(LOCATION, pendingPresentation);
    r.sent.length = 0;
    expect(r.again(r.bookTap('book:1'))).toBe(true);
    expect(r.sent.map((m) => m.event)).toEqual(['book-refused']);
  });

  it('re-shows the launch card for the learner\'s own card, and counts as activity', async () => {
    const r = rig();
    r.open();
    r.tick(100_000);
    expect(r.again(r.cardTap('learner-a'))).toBe(true);
    expect(r.sent).toEqual([expect.objectContaining({ event: 'session-open', tapped: true, learnerId: 'learner-a' })]);
    r.tick(100_000);
    expect(await r.sessions.sweep()).toEqual([]);
  });

  it('pulses the picked book without picking it again', async () => {
    const r = rig();
    r.open();
    await r.interceptor.claim(r.bookTap('book:1'));
    const { pick } = r.sessions.current(LOCATION);
    r.sent.length = 0;
    expect(r.again(r.bookTap('book:1'), 3_000)).toBe(true);
    expect(r.sent).toEqual([expect.objectContaining({ event: 'book-selected', tapped: true, pickId: pick.pickId })]);
    expect(r.sessions.current(LOCATION).pick).toBe(pick);
  });

  it('says a story is in the way when a card is repeated mid-story', () => {
    const r = rig();
    r.open();
    r.sessions.update(LOCATION, { state: 'reading' });
    r.sent.length = 0;
    expect(r.again(r.cardTap('learner-b'))).toBe(true);
    expect(r.sent).toEqual([expect.objectContaining({ event: 'session-switch-refused', learnerId: 'learner-b', currentLearnerId: 'learner-a', tapped: true })]);
  });

  it('never repeats a refusal that no longer holds', async () => {
    const r = rig();
    r.open();
    r.sessions.update(LOCATION, { state: 'reading' });
    await r.interceptor.claim(r.bookTap('book:9'));
    r.sessions.update(LOCATION, { state: 'prompt', pick: null });
    r.sent.length = 0;
    r.again(r.bookTap('book:9'));
    expect(r.sent.map((m) => m.event)).toEqual(['session-open']);
  });

  it('repeats "I don\'t know that book" for an unknown tag', () => {
    const r = rig();
    r.open();
    expect(r.interceptor.noteRepeatedTap({ location: LOCATION, unknownTag: true, uid: '04aa', sinceMs: 9_000 })).toBe(true);
    expect(r.sent).toEqual([expect.objectContaining({ event: 'book-unknown', tagUid: '04aa' })]);
  });

  it.each([
    ['no session is open', (r) => r.sessions.close(LOCATION), {}],
    ['it is the reader\'s echo of the first tap', () => {}, { sinceMs: 300 }],
    ['the tag is neither a card nor a book', () => {}, { response: { kind: 'ha', op: 'scene' } }],
    ['the card does something other than reading', () => {}, { response: { kind: 'learner', op: 'print-agenda', learnerId: 'learner-a' } }],
    ['the first tap has no known outcome yet', () => {}, { response: null }],
  ])('stays silent when %s', (_name, arrange, over) => {
    const r = rig();
    r.open();
    arrange(r);
    r.sent.length = 0;
    expect(r.interceptor.noteRepeatedTap({ location: LOCATION, response: r.cardTap('learner-a'), sinceMs: 9_000, ...over })).toBe(false);
    expect(r.sent).toEqual([]);
  });

  it('never throws', () => {
    const r = rig();
    for (const bad of [undefined, null, {}, { location: 7 }]) expect(() => r.interceptor.noteRepeatedTap(bad)).not.toThrow();
  });
});
