// Edits that load a session and save it back must not lose a write that lands
// between the two. Real store, temporary directory.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HH, SRC, at, makeHarness, sessionRecord, strengthRun } from '../../../../../../tests/_lib/fitness/sessionMergeFixtures.mjs';

let h;
beforeEach(() => { h = makeHarness(); });
afterEach(() => h.cleanup());

const capture = (n) => ({ filename: `frame-${n}.jpg`, path: `frames/frame-${n}.jpg`, timestamp: n, size: 1 });

describe('SessionService edits run inside the write queue (SD08.1)', () => {
  it('keeps every snapshot of a burst, also when no session exists yet', async () => {
    await Promise.all([1, 2, 3, 4].map((n) => h.service.addSnapshot(SRC, capture(n), HH, n)));
    expect(h.manifest(SRC).captures.map((c) => c.filename).sort()).toEqual([1, 2, 3, 4].map((n) => `frame-${n}.jpg`));
  });

  it('a whole-session save racing a snapshot keeps both', async () => {
    h.seed(sessionRecord(SRC, '02:00:00', '02:10:00'));
    await Promise.all([
      h.service.saveSession(sessionRecord(SRC, '02:00:00', '02:12:00'), HH),
      h.service.addSnapshot(SRC, capture(1), HH, 1),
      h.service.saveSession(sessionRecord(SRC, '02:00:00', '02:14:00'), HH),
    ]);
    expect(h.manifest(SRC).captures).toHaveLength(1);
    expect(h.onDisk(SRC).session.end).toBe('2026-10-10 02:14:00');
  });

  it('ending a session keeps the run, the participant and the snapshot that race it', async () => {
    h.seed({ ...sessionRecord(SRC, '02:00:00', '02:10:00'), participants: {}, roster: [] });
    await Promise.all([
      h.service.addSnapshot(SRC, capture(1), HH, 1),
      h.service.addParticipant(SRC, { name: 'Late Rider' }, HH),
      h.service.endSession(SRC, HH, at('02:20:00')),
      h.service.recordStrengthRun(SRC, strengthRun('w1', '2026-10-10T02:05:00.000Z'), HH),
      h.service.addSnapshot(SRC, capture(2), HH, 2),
    ]);
    const stored = h.onDisk(SRC);
    expect(stored.finalized).toBe(true);
    expect(stored.session.end).toBe('2026-10-10 02:20:00');
    expect(stored.roster.map((p) => p.name)).toContain('Late Rider');
    expect(stored.strength.runs).toHaveLength(1);
    expect(h.manifest(SRC).captures).toHaveLength(2);
  });
});
