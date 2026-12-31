import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FilesystemWeeklyReviewStore } from '../../../../__app_modules/personal/weekly-review/server/adapters/persistence/FilesystemWeeklyReviewStore.mjs';
import { WeeklyReviewService } from '../../../../__app_modules/personal/weekly-review/server/application/WeeklyReviewService.mjs';
import { createWeeklyReviewRouter } from '../../../../__app_modules/personal/weekly-review/server/api/weekly-review.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };

describe('weekly review paths built from caller input', () => {
  let root;
  let store;
  const outside = () => fs.existsSync(path.join(root, 'outside'));

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-paths-'));
    store = new FilesystemWeeklyReviewStore({ householdDir: path.join(root, 'household'), mediaPath: path.join(root, 'media'), logger });
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('POST /recording refuses a week that is not a date, before writing or transcribing', async () => {
    const transcribe = vi.fn(async () => ({ transcriptRaw: 'r', transcriptClean: 'c' }));
    const service = new WeeklyReviewService({}, {
      reviewStore: store, runCommand: async () => {}, transcriptionService: { transcribe }, logger,
    });
    const app = express().use(express.json()).use('/wr', createWeeklyReviewRouter({ weeklyReviewService: service, logger }));
    const res = await request(app).post('/wr/recording')
      .send({ audioBase64: 'AAAA', week: '../../../../outside', duration: 1 });
    expect(res.status).toBe(400);
    expect(transcribe).not.toHaveBeenCalled();
    expect(outside()).toBe(false);
    expect(fs.existsSync(path.join(root, 'media'))).toBe(false);
  });

  it('the store itself refuses a week or session id that leaves its folders', () => {
    const week = '../../../../outside';
    expect(() => store.saveTranscript(week, {}, {})).toThrow(/invalid week/);
    expect(() => store.saveSchoolShowcase(week, {})).toThrow(/invalid week/);
    expect(() => store.getRecordingStatus(week)).toThrow(/invalid week/);
    expect(() => store.listDrafts(week)).toThrow(/invalid week/);
    const chunk = { week: '2026-03-23', seq: 0, buffer: Buffer.from('x'), nowIso: '2026-03-23T00:00:00Z' };
    expect(() => store.appendDraftChunk({ ...chunk, sessionId: '../../../../outside' })).toThrow(/invalid sessionId/);
    expect(() => store.discardDraft('../../x', '2026-03-23')).toThrow(/invalid sessionId/);
    expect(() => store.beginFinalization('../../x', '2026-03-23')).toThrow(/invalid sessionId/);
    expect(outside()).toBe(false);
  });
});
