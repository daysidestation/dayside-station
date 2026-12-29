// @vitest-environment node
// SD07.1 and SD07.2: a merge never treats one session as two, and it carries
// strength runs and frames before the source is retired. Real service, real
// YAML store, temp directories.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  HH, DATE, SRC, TGT, NOW, at, sessionRecord, strengthRun, makeHarness,
} from '../../../../../../tests/_lib/fitness/sessionMergeFixtures.mjs';

const MINUTE = 60_000;

describe('SD07.1 merging a session into itself is refused before any work', () => {
  let h;
  beforeEach(() => {
    h = makeHarness();
    h.seed(sessionRecord(SRC, '02:00:00', '02:10:00', { strength: { runs: [strengthRun('w1', '2026-10-10T02:05:00.000Z')] } }));
    h.seedFrames(SRC, { [`${DATE}_0000.jpg`]: 'frame-a', [`${DATE}_0001.jpg`]: 'frame-b' });
  });
  afterEach(() => h.cleanup());

  const cases = [
    ['bare into prefixed', SRC, `fs_${SRC}`],
    ['prefixed into bare', `fs_${SRC}`, SRC],
    ['the same id twice', SRC, SRC],
    ['the same second in another spelling', `${DATE} 02:00:00`, SRC],
  ];
  for (const [label, source, target] of cases) {
    it(`${label}: validation error, 0 saves, 0 deletes, file and frames unchanged`, async () => {
      const before = h.recordBytes(SRC);

      await expect(h.service.mergeSessions(source, target, HH))
        .rejects.toMatchObject({ name: 'ValidationError', code: 'SAME_SESSION' });

      expect(h.calls).toEqual({ save: 0, delete: 0 });
      expect(h.recordBytes(SRC)).toBe(before);
      expect(h.frameFiles(SRC)).toEqual([`${DATE}_0000.jpg`, `${DATE}_0001.jpg`]);
      expect(h.manifest(SRC).captures).toHaveLength(2);
    });
  }

  it('an id that is not 14 digits is refused with 0 saves and 0 deletes', async () => {
    for (const bad of ['abc', '2026101002', '', null, '202610100200001']) {
      await expect(h.service.mergeSessions(bad, TGT, HH))
        .rejects.toMatchObject({ name: 'ValidationError', code: 'INVALID_SESSION_ID' });
      await expect(h.service.mergeSessions(SRC, bad, HH))
        .rejects.toMatchObject({ name: 'ValidationError', code: 'INVALID_SESSION_ID' });
    }
    expect(h.calls).toEqual({ save: 0, delete: 0 });
  });

  it('an id that names an impossible date or time is refused', async () => {
    for (const bad of ['20261340020000', '20260230020000', '20261010250000', '20261010026100', '20261010020061']) {
      await expect(h.service.mergeSessions(bad, SRC, HH))
        .rejects.toMatchObject({ name: 'ValidationError', code: 'INVALID_SESSION_ID' });
    }
    expect(h.calls).toEqual({ save: 0, delete: 0 });
  });

  it('a prefixed historical alias still reads the stored session', async () => {
    const session = await h.service.getSession(`fs_${SRC}`, HH);
    expect(session.sessionId.toString()).toBe(SRC);
    expect(session.getStrengthRuns()).toHaveLength(1);
  });
});

describe('SD07.2 merging two distinct sessions carries strength runs and frames', () => {
  let h;
  beforeEach(() => { h = makeHarness(); });
  afterEach(() => h.cleanup());

  const seedPair = ({ sourceOverrides = {}, targetOverrides = {} } = {}) => {
    h.seed(sessionRecord(SRC, '02:00:00', '02:10:00', sourceOverrides));
    h.seed(sessionRecord(TGT, '02:15:00', '02:25:00', targetOverrides));
  };

  it('a strength run on the source is on the target after the merge', async () => {
    const run = strengthRun('w1', '2026-10-10T02:05:00.000Z');
    seedPair({ sourceOverrides: { strength: { runs: [run] } } });

    await h.service.mergeSessions(SRC, TGT, HH);

    expect(h.onDisk(TGT).strength.runs).toEqual([run]);
    expect(h.onDisk(SRC)).toBeNull();
  });

  it('runs on both sides are all kept, oldest first, and a run reported on both is kept once', async () => {
    const a = strengthRun('w1', '2026-10-10T02:05:00.000Z');
    const b = strengthRun('w2', '2026-10-10T02:20:00.000Z');
    const c = strengthRun('w1', '2026-10-10T02:08:00.000Z', 3);
    seedPair({
      sourceOverrides: { strength: { runs: [a, c] } },
      targetOverrides: { strength: { runs: [a, b] } },
    });

    await h.service.mergeSessions(SRC, TGT, HH);

    expect(h.onDisk(TGT).strength.runs).toEqual([a, c, b]);
  });

  it('frames and manifest entries of both sessions are on the target, and same-named frames are both kept', async () => {
    seedPair();
    h.seedFrames(SRC, { [`${DATE}_0000.jpg`]: 'source-0', [`${DATE}_0001.jpg`]: 'source-1' }, { startAt: at('02:00:00') });
    h.seedFrames(TGT, { [`${DATE}_0000.jpg`]: 'target-0', [`${DATE}_0002.jpg`]: 'target-2' }, { startAt: at('02:15:00') });

    await h.service.mergeSessions(SRC, TGT, HH);

    const manifest = h.manifest(TGT);
    expect(manifest.captures).toHaveLength(4);
    const contents = manifest.captures.map((c) => h.readFrame(TGT, c.filename));
    expect(contents).toEqual(['source-0', 'source-1', 'target-0', 'target-2']);
    // Every manifest entry points at the target's own folder.
    for (const capture of manifest.captures) {
      expect(capture.path).toBe(`${h.paths(TGT).screenshotsRelativeBase}/${capture.filename}`);
    }
    expect(h.frameFiles(TGT)).toHaveLength(4);
    expect(h.onDisk(SRC)).toBeNull();
    expect(h.mediaDirExists(SRC)).toBe(false);
  });

  it('a later whole-session save of the target keeps the merged runs, frames and merged-from mark', async () => {
    const run = strengthRun('w1', '2026-10-10T02:05:00.000Z');
    seedPair({ sourceOverrides: { strength: { runs: [run] } } });
    h.seedFrames(SRC, { [`${DATE}_0000.jpg`]: 'source-0' });
    await h.service.mergeSessions(SRC, TGT, HH);

    // The kiosk posts the target again from its own memory: no strength, no metadata.
    await h.service.saveSession(sessionRecord(TGT, '02:15:00', '02:26:00'), HH);

    const stored = h.onDisk(TGT);
    expect(stored.strength.runs).toEqual([run]);
    expect(stored.metadata.mergedFrom).toEqual([SRC]);
    expect(h.manifest(TGT).captures.map((c) => c.filename)).toEqual([`${DATE}_0000.jpg`]);
  });

  it('a frame in the source folder that no manifest lists is carried too', async () => {
    seedPair();
    h.seedFrames(SRC, { [`${DATE}_0000.jpg`]: 'source-0' });
    fs.writeFileSync(path.join(h.paths(SRC).screenshotsDir, `${DATE}_0009.jpg`), 'unlisted');

    await h.service.mergeSessions(SRC, TGT, HH);

    expect(h.readFrame(TGT, `${DATE}_0009.jpg`)).toBe('unlisted');
    expect(h.mediaDirExists(SRC)).toBe(false);
  });

  it('the source is kept when the target cannot be verified on disk', async () => {
    const run = strengthRun('w1', '2026-10-10T02:05:00.000Z');
    seedPair({ sourceOverrides: { strength: { runs: [run] } } });
    h.seedFrames(SRC, { [`${DATE}_0000.jpg`]: 'source-0' });
    // The store reports a copied frame as missing from the target.
    h.store.missingCaptureFiles = async () => [`${DATE}_0000.jpg`];

    await expect(h.service.mergeSessions(SRC, TGT, HH)).rejects.toMatchObject({ code: 'MERGE_NOT_VERIFIED' });

    expect(h.onDisk(SRC).strength.runs).toEqual([run]);
    expect(h.frameFiles(SRC)).toEqual([`${DATE}_0000.jpg`]);
    expect(h.calls.delete).toBe(0);
    // The next call starts again from the copy, with the source still whole.
    expect(await h.store.readMergeJournal(SRC, TGT, HH)).toMatchObject({ step: 'copy' });
  });

  it('an interrupted frame copy leaves the source whole, and a second call finishes without folding twice', async () => {
    const run = strengthRun('w1', '2026-10-10T02:05:00.000Z');
    seedPair({ sourceOverrides: { strength: { runs: [run] } } });
    h.seedFrames(SRC, { [`${DATE}_0000.jpg`]: 'source-0', [`${DATE}_0001.jpg`]: 'source-1' });

    const realCopy = h.store.copyCaptures.bind(h.store);
    h.store.copyCaptures = async (...args) => {
      // Copy the first frame only, then fail as a full disk or a restart would.
      fs.mkdirSync(h.paths(TGT).screenshotsDir, { recursive: true });
      fs.writeFileSync(path.join(h.paths(TGT).screenshotsDir, `${DATE}_0000.jpg`), 'source-0');
      throw new Error('copy interrupted');
    };
    await expect(h.service.mergeSessions(SRC, TGT, HH)).rejects.toThrow('copy interrupted');

    expect(h.onDisk(SRC).strength.runs).toEqual([run]);
    expect(h.frameFiles(SRC)).toHaveLength(2);
    expect(h.onDisk(TGT).session.start).toBe(`${DATE} 02:15:00`);
    expect(await h.store.readMergeJournal(SRC, TGT, HH)).toMatchObject({ sourceSessionId: SRC, targetSessionId: TGT, step: 'copy' });

    h.store.copyCaptures = realCopy;
    await h.service.mergeSessions(SRC, TGT, HH);

    const target = h.onDisk(TGT);
    expect(target.session.start).toBe(`${DATE} 02:00:00`);
    expect(target.strength.runs).toEqual([run]);
    expect(h.manifest(TGT).captures.map((c) => c.filename)).toEqual([`${DATE}_0000.jpg`, `${DATE}_0001.jpg`]);
    expect(h.frameFiles(TGT)).toEqual([`${DATE}_0000.jpg`, `${DATE}_0001.jpg`]);
    expect(h.onDisk(SRC)).toBeNull();
    expect(await h.store.readMergeJournal(SRC, TGT, HH)).toBeNull();
  });

  it('a merge interrupted after the target was saved resumes without folding the source in again', async () => {
    const run = strengthRun('w1', '2026-10-10T02:05:00.000Z');
    seedPair({ sourceOverrides: { strength: { runs: [run] } } });
    h.seedFrames(SRC, { [`${DATE}_0000.jpg`]: 'source-0' });

    const realRetire = h.store.retireMergedSource.bind(h.store);
    h.store.retireMergedSource = async () => { throw new Error('stopped before retirement'); };
    await expect(h.service.mergeSessions(SRC, TGT, HH)).rejects.toThrow('stopped before retirement');

    const afterFirst = h.onDisk(TGT);
    expect(afterFirst.timeline.tick_count).toBeGreaterThan(3);
    expect(h.onDisk(SRC)).not.toBeNull();

    h.store.retireMergedSource = realRetire;
    // Long after the window: a merge that was admitted is still finished.
    const later = makeHarnessOver(h, NOW + 6 * 60 * MINUTE);
    await later.mergeSessions(SRC, TGT, HH);

    const target = h.onDisk(TGT);
    expect(target.timeline.tick_count).toBe(afterFirst.timeline.tick_count);
    expect(target.timeline.series).toEqual(afterFirst.timeline.series);
    expect(target.strength.runs).toEqual([run]);
    expect(h.manifest(TGT).captures).toHaveLength(1);
    expect(h.onDisk(SRC)).toBeNull();
    expect(h.mediaDirExists(SRC)).toBe(false);
  });

  it('a source folder that cannot be removed is reported, kept on record, and cleared by a later call', async () => {
    seedPair();
    h.seedFrames(SRC, { [`${DATE}_0000.jpg`]: 'source-0' });
    // A file the merge does not know sits in the source media folder.
    const stray = path.join(path.dirname(h.paths(SRC).screenshotsDir), 'notes.txt');
    fs.writeFileSync(stray, 'kept');

    const outcome = await h.service.mergeSessionsWithOutcome(SRC, TGT, HH);

    expect(outcome.sourceRetired).toBe(false);
    expect(h.warnings.map((w) => w.event)).toContain('fitness.sessions.merge.source_not_retired');
    expect(fs.readFileSync(stray, 'utf8')).toBe('kept');
    expect(h.readFrame(TGT, `${DATE}_0000.jpg`)).toBe('source-0');
    expect(await h.store.readMergeJournal(SRC, TGT, HH)).toMatchObject({ step: 'retire' });

    fs.rmSync(stray);
    const again = await h.service.mergeSessionsWithOutcome(SRC, TGT, HH);

    expect(again.sourceRetired).toBe(true);
    expect(h.mediaDirExists(SRC)).toBe(false);
    expect(await h.store.readMergeJournal(SRC, TGT, HH)).toBeNull();
    expect(h.manifest(TGT).captures).toHaveLength(1);
  });
});

describe('SD07.2 the merge refuses sessions outside the merge window', () => {
  let h;
  afterEach(() => h.cleanup());

  it('a session that ended longer ago than the window is refused with 0 saves and 0 deletes', async () => {
    // 31 minutes after the earlier session ended.
    h = makeHarness({ now: () => at('02:41:00') });
    h.seed(sessionRecord(SRC, '02:00:00', '02:10:00'));
    h.seed(sessionRecord(TGT, '02:15:00', '02:25:00'));

    await expect(h.service.mergeSessions(SRC, TGT, HH))
      .rejects.toMatchObject({ name: 'ValidationError', code: 'MERGE_WINDOW_ELAPSED' });

    expect(h.calls).toEqual({ save: 0, delete: 0 });
    expect(h.onDisk(SRC)).not.toBeNull();
  });

  it('both sessions inside the window are merged', async () => {
    h = makeHarness({ now: () => at('02:39:00') });
    h.seed(sessionRecord(SRC, '02:00:00', '02:10:00'));
    h.seed(sessionRecord(TGT, '02:15:00', '02:25:00'));

    await h.service.mergeSessions(SRC, TGT, HH);

    expect(h.onDisk(SRC)).toBeNull();
    expect(h.onDisk(TGT).session).toMatchObject({ start: `${DATE} 02:00:00`, end: `${DATE} 02:25:00`, duration_seconds: 1500 });
  });
});

/** A second service over the same store with a later clock. */
function makeHarnessOver(h, nowMs) {
  const Service = h.service.constructor;
  return new Service({ sessionStore: h.store, defaultHouseholdId: HH, logger: { warn() {}, info() {} }, now: () => nowMs });
}
