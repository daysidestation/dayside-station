// @vitest-environment node
// SD07.2: a strength run the server holds survives every later save of the
// session. Real service, real YAML store, temp directories.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Session } from '../../domain/entities/Session.mjs';
import { mergeStrengthRuns } from '../../domain/workout/strengthLog.mjs';
import { HH, SRC, sessionRecord, strengthRun, makeHarness } from '../../../../../../tests/_lib/fitness/sessionMergeFixtures.mjs';

const RUN_1 = strengthRun('w1', '2026-10-10T02:05:00.000Z');
const RUN_2 = strengthRun('w1', '2026-10-10T02:08:00.000Z', 3);
const OTHER = strengthRun('w2', '2026-10-10T02:09:00.000Z');
// What the kiosk posts on autosave: the whole session, with no strength block.
const autosavePayload = () => sessionRecord(SRC, '02:00:00', '02:10:00');

describe('SD07.2 strength runs survive later saves', () => {
  let h;
  beforeEach(() => {
    h = makeHarness();
    h.seed(sessionRecord(SRC, '02:00:00', '02:05:00'));
  });
  afterEach(() => h.cleanup());

  const runsOnDisk = () => h.onDisk(SRC).strength?.runs ?? [];

  it('an ordinary save after a logged run keeps the run', async () => {
    await h.service.recordStrengthRun(SRC, RUN_1, HH);

    await h.service.saveSession(autosavePayload(), HH);

    expect(runsOnDisk()).toEqual([RUN_1]);
  });

  it('one workout completed at 1, 1 and 2 keeps the runs at 1 and 2, across autosaves', async () => {
    await h.service.recordStrengthRun(SRC, RUN_1, HH);
    await h.service.saveSession(autosavePayload(), HH);
    await h.service.recordStrengthRun(SRC, { ...RUN_1 }, HH);
    await h.service.saveSession(autosavePayload(), HH);
    await h.service.recordStrengthRun(SRC, RUN_2, HH);
    await h.service.saveSession(autosavePayload(), HH);

    expect(runsOnDisk()).toEqual([RUN_1, RUN_2]);
  });

  it('an autosave racing a strength completion keeps both, in either order', async () => {
    await Promise.all([
      h.service.saveSession(autosavePayload(), HH),
      h.service.recordStrengthRun(SRC, RUN_1, HH),
    ]);
    expect(runsOnDisk()).toEqual([RUN_1]);
    expect(h.onDisk(SRC).session.end).toBe('2026-10-10 02:10:00');

    await Promise.all([
      h.service.recordStrengthRun(SRC, RUN_2, HH),
      h.service.saveSession(autosavePayload(), HH),
    ]);
    expect(runsOnDisk()).toEqual([RUN_1, RUN_2]);
  });

  it('two distinct completions reported at once are both kept', async () => {
    await Promise.all([
      h.service.recordStrengthRun(SRC, RUN_1, HH),
      h.service.recordStrengthRun(SRC, OTHER, HH),
    ]);

    expect(runsOnDisk()).toHaveLength(2);
    expect(runsOnDisk()).toEqual(expect.arrayContaining([RUN_1, OTHER]));
  });

  it('a duplicate report at once is kept as one run', async () => {
    await Promise.all([
      h.service.recordStrengthRun(SRC, RUN_1, HH),
      h.service.recordStrengthRun(SRC, { ...RUN_1 }, HH),
    ]);

    expect(runsOnDisk()).toEqual([RUN_1]);
  });

  it('a payload that carries an older copy of the runs does not drop a newer stored run', async () => {
    await h.service.recordStrengthRun(SRC, RUN_1, HH);
    await h.service.recordStrengthRun(SRC, RUN_2, HH);

    await h.service.saveSession({ ...autosavePayload(), strength: { runs: [RUN_1] } }, HH);

    expect(runsOnDisk()).toEqual([RUN_1, RUN_2]);
  });
});

describe('SD07.2 the Session aggregate owns its strength runs', () => {
  it('copies the block it is given, so the caller cannot change the runs afterwards', () => {
    const given = { runs: [RUN_1] };
    const session = new Session({ sessionId: SRC, strength: given });

    given.runs.push(OTHER);
    given.runs[0] = OTHER;

    expect(session.getStrengthRuns()).toEqual([RUN_1]);
  });

  it('hands out a copy of the runs, so a reader cannot change them', () => {
    const session = new Session({ sessionId: SRC, strength: { runs: [RUN_1] } });

    session.getStrengthRuns().push(OTHER);

    expect(session.getStrengthRuns()).toEqual([RUN_1]);
  });

  it('absorbs runs held elsewhere without losing or doubling any', () => {
    const session = new Session({ sessionId: SRC, strength: { runs: [RUN_2] } });

    session.absorbStrengthRuns({ runs: [RUN_1, RUN_2] });

    expect(session.getStrengthRuns()).toEqual([RUN_1, RUN_2]);
  });

  it('stays without a strength block when there are no runs anywhere', () => {
    const session = new Session({ sessionId: SRC });
    session.absorbStrengthRuns(null);
    expect(session.strength).toBeNull();
  });
});

describe('SD07.2 mergeStrengthRuns', () => {
  it('keeps every distinct run, oldest first, and one copy of a run both sides hold', () => {
    expect(mergeStrengthRuns({ runs: [RUN_1, OTHER] }, { runs: [RUN_2, RUN_1] }).runs).toEqual([RUN_1, RUN_2, OTHER]);
  });

  it('takes the incoming copy of a run both sides hold', () => {
    const revised = { ...RUN_1, setsCompleted: 4 };
    expect(mergeStrengthRuns({ runs: [RUN_1] }, { runs: [revised] }).runs).toEqual([revised]);
  });

  it('does not double a run that has no completion time', () => {
    const untimed = { workoutId: 'w3', setsCompleted: 1, setsPlanned: 1, groups: [] };
    expect(mergeStrengthRuns({ runs: [untimed] }, { runs: [{ ...untimed }] }).runs).toEqual([untimed]);
  });

  it('returns null when neither side has a run', () => {
    expect(mergeStrengthRuns(null, { runs: [] })).toBeNull();
  });
});
