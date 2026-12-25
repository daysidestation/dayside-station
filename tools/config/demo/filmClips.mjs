/**
 * The demo's slow films and show: landscapes of cut paper (filmScenes.mjs) that move a
 * little, over soft noise like far-off surf. The frames are drawn here one by one and
 * handed to ffmpeg. No words in the picture, so no fonts are needed.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { filmPicture } from './filmScenes.mjs';

const [WIDTH, HEIGHT, FPS] = [640, 360, 5];
/** Written into every film. A film of the same title without it is one an earlier version drew. Change it when the drawings change. */
const DRAWING = 'Dayside Station demo, cut paper 1';
const EXACT = ['-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact'];
const QUICKLY = ['-hide_banner', '-loglevel', 'error', '-y'];

/** The surf under every film, long enough for the longest one. */
function drawSurf(ffmpeg, file, seconds) {
  return spawnSync(ffmpeg, [...QUICKLY, '-nostdin',
    '-f', 'lavfi', '-i', `anoisesrc=color=brown:amplitude=0.12:sample_rate=22050:duration=${seconds}:seed=1,tremolo=f=0.1:d=0.7`,
    '-c:a', 'aac', '-b:a', '24k', ...EXACT, file]).status === 0;
}

/** Written beside its final name first, so a stopped run never leaves half a film. */
async function drawFilm(ffmpeg, file, film, surf) {
  const partial = `${file.slice(0, -4)}.partial.mp4`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const encoder = spawn(ffmpeg, [...QUICKLY,
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${WIDTH}x${HEIGHT}`, '-r', String(FPS), '-i', 'pipe:0', '-i', surf,
    '-map', '0:v', '-map', '1:a', '-t', String(film.seconds), '-metadata', `title=${film.title}`, '-metadata', `comment=${DRAWING}`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'animation', '-crf', '31', '-pix_fmt', 'yuv420p', '-threads', '1',
    '-c:a', 'copy', '-movflags', '+faststart', ...EXACT, partial,
  ], { stdio: ['pipe', 'ignore', 'ignore'] });
  const ended = new Promise((done) => { encoder.once('error', () => done(false)); encoder.once('close', (status) => done(status === 0)); });
  // ffmpeg stopping early shows in how it ended; the pipe it leaves behind is no news.
  encoder.stdin.on('error', () => {});
  const picture = filmPicture(film.picture, { width: WIDTH, height: HEIGHT, seconds: film.seconds });
  for (let frame = 0; frame < film.seconds * FPS; frame += 1) {
    const failed = await new Promise((done) => { encoder.stdin.write(picture(frame / FPS).data(), done); });
    if (failed) break;
  }
  encoder.stdin.end();
  if (await ended) fs.renameSync(partial, file);
  else fs.rmSync(partial, { force: true });
}

/** Whether an earlier version of this program drew the film. One that somebody put there does not carry our title. */
function isOutdated(file, { title }) {
  const body = fs.readFileSync(file);
  return body.includes(title) && !body.includes(DRAWING);
}

/**
 * Make whatever of these films are missing or were drawn by an earlier version. Without a media folder or ffmpeg none are
 * made, and `skipped` says how many the demo is going without.
 */
export async function makeFilms({ films, mediaDir, ffmpeg = 'ffmpeg', dryRun = false }) {
  const missing = () => (mediaDir ? films.filter((film) => !fs.existsSync(path.join(mediaDir, film.file))) : films);
  let left = missing();
  const old = mediaDir ? films.filter((film) => !left.includes(film) && isOutdated(path.join(mediaDir, film.file), film)) : [];
  const wanted = [...left, ...old];
  if (wanted.length && mediaDir && spawnSync(ffmpeg, ['-version']).status === 0) {
    if (dryRun) return { made: films.length, skipped: 0 };
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-films-'));
    try {
      const surf = path.join(scratch, 'surf.m4a');
      if (drawSurf(ffmpeg, surf, Math.max(...wanted.map((film) => film.seconds)))) {
        for (const film of wanted) await drawFilm(ffmpeg, path.join(mediaDir, film.file), film, surf);
      }
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
    left = missing();
  }
  return { made: films.length - left.length, skipped: left.length };
}

/** The sound the bank, School and Piano play when somebody earns or spends a coin. */
export function makeCoinSound({ mediaDir, ffmpeg = 'ffmpeg', dryRun = false }) {
  const file = mediaDir && path.join(mediaDir, 'school/_ux/coin.mp3');
  if (!file || dryRun || fs.existsSync(file)) return;
  const partial = `${file.slice(0, -4)}.partial.mp3`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Two short bell notes, B5 then E6.
  const bell = "0.4*sin(2*PI*t*if(lt(t,0.08),988,1319))*exp(-6*max(t-0.08,0))";
  const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-f', 'lavfi', '-i', `aevalsrc='${bell}':s=44100:d=0.7`,
    '-c:a', 'libmp3lame', '-b:a', '96k', '-fflags', '+bitexact', '-flags:a', '+bitexact', partial], { encoding: 'utf8' });
  if (!result.error && result.status === 0) fs.renameSync(partial, file);
  else fs.rmSync(partial, { force: true });
}
