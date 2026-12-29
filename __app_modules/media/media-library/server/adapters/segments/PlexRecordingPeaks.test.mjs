import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readdirSync } from 'fs';
import os from 'os';
import path from 'path';
import { PlexRecordingPeaks, scrubToken, failureReason } from './PlexRecordingPeaks.mjs';

const pcm = () => Buffer.alloc(16000); // 1 s at 8 kHz s16le -> 200 bins
const quiet = { info() {}, warn() {} };
const fakePlex = () => ({
  getMetadata: vi.fn(async (rk) => ({ MediaContainer: { Metadata: [{ ratingKey: rk, updatedAt: 111, Media: [{ Part: [{ id: 9, key: `/library/parts/9/${rk}/file.mp3`, Stream: [] }] }] }] } })),
  buildUrl: (p) => `http://plex${p}?X-Plex-Token=t`,
});
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const settle = () => new Promise((r) => setTimeout(r, 30));
/** The extraction has written its file, however busy the computer is. */
const written = async () => { await vi.waitFor(() => expect(readdirSync(dir).some((f) => f.endsWith('.peaks'))).toBe(true), 5000); await settle(); };

let dir;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'rp-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('PlexRecordingPeaks', () => {
  it('pending first, then serves a window of the cached bins', async () => {
    const runPcm = vi.fn(async () => pcm());
    const rp = new PlexRecordingPeaks({ plex: fakePlex(), cacheDir: dir, runPcm, logger: quiet });
    expect(await rp.window('plex:100', 0.25, 0.5)).toEqual({ state: 'pending' });
    await written();
    const r = await rp.window('plex:100', 0.25, 0.5);
    expect(r.state).toBe('ready');
    expect(r.body.start).toBe(0.25);
    expect(r.body.end).toBe(0.5);
    expect(r.body.rate).toBe(200);
    expect(Buffer.from(r.body.peaks, 'base64').length).toBe(50);
    expect(readdirSync(dir)).toEqual(['100-9-111.peaks']);
    expect(runPcm.mock.calls[0][0]).toContain('http://plex/library/parts/9/100/file.mp3?X-Plex-Token=t');
    expect(runPcm.mock.calls[0][0]).not.toContain('-ss');
  });

  it('clamps the window to the recording', async () => {
    const rp = new PlexRecordingPeaks({ plex: fakePlex(), cacheDir: dir, runPcm: async () => pcm(), logger: quiet });
    await rp.window('plex:1', 0, 1); await written();
    const r = await rp.window('plex:1', 0.5, 5000);
    expect(r.body.start).toBe(0.5);
    expect(r.body.end).toBe(1);
  });

  it('a second instance reads the cache file without running', async () => {
    const mk = (runPcm) => new PlexRecordingPeaks({ plex: fakePlex(), cacheDir: dir, runPcm, logger: quiet });
    await mk(async () => pcm()).window('plex:1', 0, 1); await written();
    const runPcm = vi.fn();
    expect((await mk(runPcm).window('plex:1', 0, 1)).state).toBe('ready');
    expect(runPcm).not.toHaveBeenCalled();
  });

  it('concurrent first calls share one run', async () => {
    const runPcm = vi.fn(async () => pcm());
    const rp = new PlexRecordingPeaks({ plex: fakePlex(), cacheDir: dir, runPcm, logger: quiet });
    await Promise.all([rp.window('plex:2', 0, 1), rp.window('plex:2', 0, 1)]);
    await settle();
    expect(runPcm).toHaveBeenCalledTimes(1);
  });

  it('serializes runs of different recordings', async () => {
    const d1 = deferred();
    const runPcm = vi.fn((args) => (args.some((a) => String(a).includes('/3/')) ? d1.promise : Promise.resolve(pcm())));
    const rp = new PlexRecordingPeaks({ plex: fakePlex(), cacheDir: dir, runPcm, logger: quiet });
    await rp.window('plex:3', 0, 1);
    await rp.window('plex:4', 0, 1);
    await settle();
    expect(runPcm).toHaveBeenCalledTimes(1);
    d1.resolve(pcm());
    // The first run writes its file before the second starts: a wait of fixed length fails on a busy machine.
    await vi.waitFor(() => expect(runPcm).toHaveBeenCalledTimes(2), { timeout: 5000 });
  });

  it('a failed run reports failed and retries only after 10 minutes', async () => {
    let t = 1_000_000;
    const runPcm = vi.fn(async () => { throw new Error('ffmpeg exploded'); });
    const rp = new PlexRecordingPeaks({ plex: fakePlex(), cacheDir: dir, runPcm, now: () => t, logger: quiet });
    await rp.window('plex:5', 0, 1); await settle();
    expect(await rp.window('plex:5', 0, 1)).toEqual({ state: 'failed', reason: 'ffmpeg exploded' });
    t += 9 * 60_000;
    expect((await rp.window('plex:5', 0, 1)).state).toBe('failed');
    expect(runPcm).toHaveBeenCalledTimes(1);
    t += 2 * 60_000;
    expect((await rp.window('plex:5', 0, 1)).state).toBe('pending');
    await settle();
    expect(runPcm).toHaveBeenCalledTimes(2);
  });

  it('a failed ffmpeg never puts the Plex token in the log or the reason', async () => {
    const url = 'http://plex/library/parts/9/6/file.mp3?X-Plex-Token=sekrit-123&download=1';
    const warn = vi.fn();
    const runPcm = vi.fn(async () => {
      const e = new Error(`Command failed: nice -n 19 ffmpeg -i ${url} -f s16le -\n[in#0] Error opening input ${url}: Server returned 401\n`);
      e.code = 1;
      e.stderr = Buffer.from(`ffmpeg version 6\n[in#0] Error opening input ${url}: Server returned 401 Unauthorized\n`);
      throw e;
    });
    const rp = new PlexRecordingPeaks({ plex: fakePlex(), cacheDir: dir, runPcm, logger: { info() {}, warn } });
    await rp.window('plex:6', 0, 1); await settle();
    const r = await rp.window('plex:6', 0, 1);
    expect(r.state).toBe('failed');
    expect(r.reason).toBe('[in#0] Error opening input http://plex/library/parts/9/6/file.mp3?X-Plex-Token=***&download=1: Server returned 401 Unauthorized');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('sekrit');
    expect(JSON.stringify(warn.mock.calls)).toContain('X-Plex-Token=***');
  });

  it('a failure with no stderr gives a short, token-free reason', () => {
    expect(failureReason(Object.assign(new Error('Command failed: ffmpeg -i http://p?X-Plex-Token=abc'), { code: 'ETIMEDOUT' }))).toBe('ffmpeg failed (exit ETIMEDOUT)');
    expect(failureReason(new Error('fetch http://p/x?a=1&X-Plex-Token=abc failed\nmore'))).toBe('fetch http://p/x?a=1&X-Plex-Token=*** failed');
    expect(scrubToken('a?x-plex-token=zz&b=1 c')).toBe('a?x-plex-token=***&b=1 c');
  });

  it('non-plex ids, missing parts and missing plex fail', async () => {
    const rp = new PlexRecordingPeaks({ plex: fakePlex(), cacheDir: dir, runPcm: async () => pcm(), logger: quiet });
    expect(await rp.window('files:x', 0, 1)).toEqual({ state: 'failed', reason: 'unsupported source' });
    const plex = { getMetadata: async () => ({ MediaContainer: { Metadata: [{}] } }), buildUrl: (p) => p };
    expect((await new PlexRecordingPeaks({ plex, cacheDir: dir, runPcm: async () => pcm(), logger: quiet }).window('plex:7', 0, 1)).state).toBe('failed');
    expect((await new PlexRecordingPeaks({ cacheDir: dir, logger: quiet }).window('plex:7', 0, 1)).state).toBe('failed');
  });

  it('rejects ids that are not a plain numeric rating key', async () => {
    const plex = fakePlex();
    const rp = new PlexRecordingPeaks({ plex, cacheDir: dir, runPcm: async () => pcm(), logger: quiet });
    for (const id of ['plex:../../x', 'plex:1/2', 'plex:', 'plex:12a'])
      expect(await rp.window(id, 0, 1)).toEqual({ state: 'failed', reason: 'unsupported source' });
    expect(plex.getMetadata).not.toHaveBeenCalled();
  });

  it('an empty extraction is a failure, not a cached recording', async () => {
    let t = 5_000_000;
    const runPcm = vi.fn(async () => Buffer.alloc(0));
    const rp = new PlexRecordingPeaks({ plex: fakePlex(), cacheDir: dir, runPcm, now: () => t, logger: quiet });
    await rp.window('plex:8', 0, 1); await settle();
    expect((await rp.window('plex:8', 0, 1)).state).toBe('failed');
    expect(readdirSync(dir)).toEqual([]);
    t += 11 * 60_000;
    expect((await rp.window('plex:8', 0, 1)).state).toBe('pending');
  });

  it('asks Plex for metadata once per recording within 5 minutes', async () => {
    let t = 1;
    const plex = fakePlex();
    const rp = new PlexRecordingPeaks({ plex, cacheDir: dir, runPcm: async () => pcm(), now: () => t, logger: quiet });
    await rp.window('plex:9', 0, 1); await written();
    await rp.window('plex:9', 0, 0.5); await rp.window('plex:9', 0.5, 1);
    expect(plex.getMetadata).toHaveBeenCalledTimes(1);
    t += 6 * 60_000;
    await rp.window('plex:9', 0, 1);
    expect(plex.getMetadata).toHaveBeenCalledTimes(2);
  });

  it('clamps a wide window to 450 s from the start', async () => {
    const rp = new PlexRecordingPeaks({ plex: fakePlex(), cacheDir: dir, runPcm: async () => Buffer.alloc(16000 * 600), logger: quiet });
    await rp.window('plex:10', 0, 1); await written();
    const r = await rp.window('plex:10', 10, 590);
    expect(r.body.start).toBe(10);
    expect(r.body.end).toBe(460);
    expect(r.body.peaks.length).toBeLessThanOrEqual(120000);
  });
});
