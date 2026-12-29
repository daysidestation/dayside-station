// @vitest-environment node
// SD07.1 at the HTTP surface: POST /sessions/merge refuses a same-session merge
// and ids that are not a real date and time before any record is read or
// written. Real router, real service, real YAML store, temp directory.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createFitnessRouter } from './fitness.mjs';
import {
  HH, DATE, SRC, TGT, sessionRecord, strengthRun, makeHarness,
} from '../../../../../tests/_lib/fitness/sessionMergeFixtures.mjs';

const silentLogger = { error() {}, warn() {}, info() {}, debug() {} };

describe('fitness POST /sessions/merge', () => {
  let h; let app;

  beforeEach(() => {
    h = makeHarness();
    h.seed(sessionRecord(SRC, '02:00:00', '02:10:00', { strength: { runs: [strengthRun('w1', '2026-10-10T02:05:00.000Z')] } }));
    h.seed(sessionRecord(TGT, '02:15:00', '02:25:00'));
    h.seedFrames(SRC, { [`${DATE}_0000.jpg`]: 'frame-a' });
    const router = createFitnessRouter({
      configService: { getDefaultHouseholdId: () => HH, getHouseholdPath: (p) => `${h.tmpDir}/data/${p}` },
      sessionService: h.service,
      logger: silentLogger,
    });
    app = express();
    app.use(express.json());
    app.use('/api/fitness', router);
  });
  afterEach(() => h.cleanup());

  const merge = (sourceSessionId, targetSessionId) =>
    request(app).post('/api/fitness/sessions/merge').send({ sourceSessionId, targetSessionId, household: HH });

  for (const [label, source, target] of [
    ['bare into prefixed', SRC, `fs_${SRC}`],
    ['prefixed into bare', `fs_${SRC}`, SRC],
    ['the same id twice', SRC, SRC],
  ]) {
    it(`SD07.1 ${label}: 400 SAME_SESSION, 0 saves, 0 deletes, record and frames kept`, async () => {
      const before = h.recordBytes(SRC);

      const res = await merge(source, target);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('SAME_SESSION');
      expect(h.calls).toEqual({ save: 0, delete: 0 });
      expect(h.recordBytes(SRC)).toBe(before);
      expect(h.frameFiles(SRC)).toEqual([`${DATE}_0000.jpg`]);
    });
  }

  it('SD07.1 an id that is not 14 digits or not a real date is a 400 with nothing written', async () => {
    for (const bad of ['abc', '20261340020000', '20260230020000', '20261010250000']) {
      const res = await merge(bad, TGT);
      expect([bad, res.status, res.body.code]).toEqual([bad, 400, 'INVALID_SESSION_ID']);
    }
    expect((await merge(SRC, undefined)).status).toBe(400);
    expect(h.calls).toEqual({ save: 0, delete: 0 });
  });

  it('SD07.2 two distinct sessions merge, and the response says the source was retired', async () => {
    const res = await merge(SRC, TGT);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ merged: true, sessionId: TGT, sourceRetired: true, durationMs: 25 * 60_000 });
    expect(h.onDisk(TGT).strength.runs).toHaveLength(1);
    expect(h.frameFiles(TGT)).toEqual([`${DATE}_0000.jpg`]);
    expect(h.onDisk(SRC)).toBeNull();
  });
});
