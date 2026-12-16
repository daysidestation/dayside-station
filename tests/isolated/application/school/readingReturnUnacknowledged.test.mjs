// 2026-12-16: a Shield page reload left a bare Player over the launch card, the
// server's return presentation was never ACKed, and the session sat in
// `returning` — refusing the child's card and book — until the idle timeout.
// A return now has its own ACK bound; past it the sweep closes the session
// `presentation-unacknowledged`, which the card handler lets the child reclaim.
import { describe, it, expect } from 'vitest';
import {
  ReadingSessionService as ProductionReadingSessionService, RETURN_ACK_TIMEOUT_MS,
} from "../../../../__app_modules/learning/school/server/application/ReadingSessionService.mjs";

const silent = { warn() {}, info() {}, error() {}, debug() {} };
const TEST_SCHEDULER = { withDeadline: (work) => work, every: () => () => {}, wait: async () => {} };

function service() {
  let now = Date.parse('2026-12-16T19:00:00Z');
  const timeouts = [];
  const s = new ProductionReadingSessionService({
    scheduler: TEST_SCHEDULER, logger: silent,
    clock: () => new Date(now),
    idleTimeoutMs: 10 * 60_000, // long, so only the new bound can close it
    onTimeout: (gone) => timeouts.push(gone),
  });
  return { s, timeouts, advance: (ms) => { now += ms; } };
}

function returningSession() {
  const ctx = service();
  ctx.s.open({ location: 'livingroom', learnerId: 'kid' });
  ctx.s.update('livingroom', { state: 'reading', pick: { pickId: 'p' }, playing: { pickId: 'p' } });
  const returned = ctx.s.beginReturn('livingroom', { reason: 'progress-stalled' });
  return { ...ctx, returned };
}

describe('ReadingSessionService — an un-ACKed return does not strand the room', () => {
  it('past the bound, the sweep closes it presentation-unacknowledged (reclaimable), without a teardown', async () => {
    const { s, advance, timeouts } = returningSession();
    advance(RETURN_ACK_TIMEOUT_MS + 1);
    await s.sweep();
    expect(s.current('livingroom')).toBeNull();
    expect(s.recentlyDeparted('livingroom')).toMatchObject({ reason: 'presentation-unacknowledged' });
    expect(timeouts).toEqual([]); // the TV is not switched off under the child
  });

  it('inside the bound it is left alone', async () => {
    const { s, advance } = returningSession();
    advance(RETURN_ACK_TIMEOUT_MS - 1_000);
    await s.sweep();
    expect(s.current('livingroom')).toMatchObject({ state: 'returning' });
  });

  it('an ACKed return is never closed by the bound', async () => {
    const { s, advance, returned } = returningSession();
    advance(5_000);
    s.acknowledge('livingroom', returned.presentation);
    advance(RETURN_ACK_TIMEOUT_MS * 2);
    await s.sweep();
    expect(s.current('livingroom')).toMatchObject({ state: 'prompt', learnerId: 'kid' });
  });

  it('the bound is well above the completion ceremony that legitimately holds the card back', () => {
    expect(RETURN_ACK_TIMEOUT_MS).toBeGreaterThanOrEqual(30_000);
  });
});
