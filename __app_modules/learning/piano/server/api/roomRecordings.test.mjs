// @vitest-environment node
import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FsRoomRecordingStore } from '../adapters/FsRoomRecordingStore.mjs';
import { RoomRecordings } from '../application/RoomRecordings.mjs';
import { createRoomRecordingsRouter } from './roomRecordings.mjs';

const id = '20260102-190000-ab12';
const base = '/room-recordings';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
let hasFfmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }

let dir; let user; let logged; let runs; let run; let recordings;
const logger = Object.fromEntries(['info', 'warn', 'error'].map((level) => [level, (event, data) => logged.push([event, data])]));
/** Stands in for ffmpeg: joins the pieces' bytes, and answers the length the test wants. */
const fakeRun = async (command, args, options) => {
  runs.push([command, args]);
  if (command === 'ffprobe') return { stdout: `${runs.seconds ?? 120}\n` };
  const { writeFileSync } = await import('node:fs');
  const names = args[args.indexOf('-i') + 1].replace('concat:', '').split('|');
  writeFileSync(args.at(-1), Buffer.concat(names.map((name) => readFileSync(path.join(options.cwd, name)))));
  return { stdout: '' };
};
const make = () => { recordings = new RoomRecordings({ store: new FsRoomRecordingStore({ dir, run }), logger }); return recordings; };
const app = () => {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => { req.user = user; req.roles = ['sysadmin']; next(); });
  server.use(base, createRoomRecordingsRouter({ roomRecordings: recordings }));
  return server;
};
const send = (number, bytes, digest = sha(bytes)) => request(app()).post(`${base}/${id}/pieces/${number}`)
  .set('Content-Type', 'audio/aac').set('X-Dayside-Sha256', digest).send(bytes);
const finish = (over = {}) => request(app()).post(`${base}/${id}/finish`)
  .send({ startedAt: 1, endedAt: 2, pieces: 2, durationMs: 120_000, reason: 'stopped', ...over });
const list = async () => (await request(app()).get(base).expect(200)).body.recordings;
const until = async (state) => {
  for (let i = 0; i < 500; i += 1) { const [r] = await list(); if (r?.state === state) return r; await new Promise((r2) => { setTimeout(r2, 10); }); }
  throw new Error(`never ${state}`);
};

beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'room-')); user = null; logged = []; runs = []; run = fakeRun; make(); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('room recordings', () => {
  it('joins pieces in order, however they arrive, into one file to play by range', async () => {
    await send(1, Buffer.from('second')).expect(200);
    await send(0, Buffer.from('first-')).expect(200);
    await send(0, Buffer.from('first-')).expect(200);
    expect((await list())[0]).toMatchObject({ id, state: 'receiving' });
    await finish().expect(200, { ok: true });
    expect(await until('ready')).toMatchObject({ durationMs: 120_000, reason: 'stopped', title: null });
    await expect.poll(() => existsSync(path.join(dir, 'incoming', id))).toBe(false);
    const audio = await request(app()).get(`${base}/${id}/audio`).set('Range', 'bytes=6-11').buffer(true)
      .parse((res, done) => { const parts = []; res.on('data', (d) => parts.push(d)); res.on('end', () => done(null, Buffer.concat(parts))); }).expect(206);
    expect(audio.body.toString()).toBe('second');
    // The tablet may not have heard the answer: sending it all again changes nothing.
    await send(1, Buffer.from('second')).expect(200);
    await finish().expect(200);
    expect(await list()).toHaveLength(1);
  });

  it('refuses a damaged piece, a missing piece and bad input, and stores none of them', async () => {
    await send(0, Buffer.from('torn'), sha(Buffer.from('whole'))).expect(422);
    await send(0, Buffer.alloc(0)).expect(400);
    await send('x', Buffer.from('a')).expect(400);
    await request(app()).get(`${base}/..%2F..%2Fsecret/audio`).expect(400);
    expect(existsSync(path.join(dir, 'incoming'))).toBe(false);
    await send(0, Buffer.from('a')).expect(200);
    await finish().expect(409, { error: 'Pieces are missing', missing: [1] });
    await finish({ reason: 'because' }).expect(400);
    expect((await list())[0].state).toBe('receiving');
  });

  it('keeps the pieces when the joined file is too short, and tries again after a restart', async () => {
    runs.seconds = 60;
    await send(0, Buffer.from('a')); await send(1, Buffer.from('b'));
    await finish().expect(200);
    await until('failed');
    expect(readdirSync(path.join(dir, 'incoming', id)).filter((f) => f.endsWith('.aac'))).toHaveLength(2);
    expect(logged.map(([event]) => event)).toContain('piano.room-recording.make-failed');
    runs.seconds = 120;
    make();
    await recordings.resume();
    expect((await list())[0].state).toBe('ready');
  });

  it('lets anyone name one, and only a signed-in parent delete it', async () => {
    await send(0, Buffer.from('a')); await send(1, Buffer.from('b')); await finish(); await until('ready');
    await request(app()).patch(`${base}/${id}`).send({ title: ' Recital ' }).expect(200);
    await request(app()).patch(`${base}/${id}`).send({ title: ' ' }).expect(400);
    expect((await list())[0]).toMatchObject({ title: 'Recital', durationMs: 120_000 });
    // The home network's own roles are not a person's.
    await request(app()).delete(`${base}/${id}`).expect(401);
    user = { sub: 'kid', roles: ['member'] };
    await request(app()).delete(`${base}/${id}`).expect(403);
    expect(await list()).toHaveLength(1);
    user = { sub: 'pat', roles: ['parent'] };
    await request(app()).delete(`${base}/${id}`).expect(200);
    expect(await list()).toEqual([]);
    await request(app()).get(`${base}/${id}/audio`).expect(404);
  });

  it('answers 503 when there is nowhere to keep recordings', async () => {
    recordings = null;
    await request(app()).get(base).expect(503);
  });

  it.runIf(hasFfmpeg)('makes a real file of the right length from cuts of one stream', async () => {
    run = promisify(execFile);
    make();
    const whole = path.join(dir, 'whole.aac');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6:sample_rate=48000', '-c:a', 'aac', '-f', 'adts', whole]);
    const bytes = readFileSync(whole);
    // Cut on a frame, as the tablet does.
    let at = 0; let frames = 0; let cut = 0;
    while (at < bytes.length) { at += ((bytes[at + 3] & 3) << 11) | (bytes[at + 4] << 3) | (bytes[at + 5] >> 5); frames += 1; if (frames === 100) cut = at; }
    await send(0, bytes.subarray(0, cut)).expect(200);
    await send(1, bytes.subarray(cut)).expect(200);
    await finish({ durationMs: Math.round(frames * 1024 / 48) }).expect(200);
    expect(Math.abs((await until('ready')).durationMs - 6000)).toBeLessThan(100);
  });
});
