/**
 * The demo's slow films and show, drawn by ffmpeg: drifting color and a moon crossing the
 * sky, over soft noise like far-off surf. No words in the picture, so no fonts
 * are needed.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [WIDTH, HEIGHT, FPS] = [640, 360, 5];
const drift = (colors, extra) => ({ seconds }) => `gradients=s=${WIDTH}x${HEIGHT}:r=${FPS}:d=${seconds}:speed=0.005:nb_colors=3:${colors.map((color, index) => `c${index}=${color}`).join(':')}:${extra}`;

// The drawings a film can name as its picture.
const PICTURES = {
  tide: drift(['0x0b2545', '0x3a7ca5', '0xf2c57c'], 'seed=7'),
  meadow: drift(['0x10331f', '0x6a994e', '0xf2e8cf'], 'seed=21:type=radial'),
  spring: drift(['0x7fb069', '0xe8b4bc', '0xfff4d6'], 'seed=33'),
  summer: drift(['0x2a9d8f', '0xf4d35e', '0xf78154'], 'seed=45'),
  autumn: drift(['0x5f0f40', '0xe36414', '0xf2c57c'], 'seed=57'),
  moonrise: ({ seconds }) => `color=c=0x10162f:s=${WIDTH}x${HEIGHT}:r=${FPS}:d=${seconds}[sky];color=c=0xf6e7b4:s=58x58:r=${FPS}:d=${seconds},format=yuva420p,geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='255*lte(hypot(X-28.5,Y-28.5),28)'[moon];[sky][moon]overlay=x='-w+(W+w)*t/${seconds}':y=80`,
};

/** Written beside its final name first, so a stopped run never leaves half a film. */
function drawFilm(ffmpeg, file, film, index) {
  const partial = `${file.slice(0, -4)}.partial.mp4`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const result = spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-f', 'lavfi', '-i', PICTURES[film.picture](film),
    '-f', 'lavfi', '-i', `anoisesrc=color=brown:amplitude=0.12:sample_rate=22050:duration=${film.seconds}:seed=${index + 1},tremolo=f=0.1:d=0.7`,
    '-t', String(film.seconds), '-metadata', `title=${film.title}`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-threads', '1',
    '-c:a', 'aac', '-b:a', '32k', '-movflags', '+faststart', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact', partial,
  ], { encoding: 'utf8' });
  if (!result.error && result.status === 0) fs.renameSync(partial, file);
  else fs.rmSync(partial, { force: true });
}

/**
 * Make whatever of these films are missing. Without a media folder or ffmpeg none are
 * made, and `skipped` says how many the demo is going without.
 */
export function makeFilms({ films, mediaDir, ffmpeg = 'ffmpeg', dryRun = false }) {
  const missing = () => (mediaDir ? films.filter((film) => !fs.existsSync(path.join(mediaDir, film.file))) : films);
  let left = missing();
  if (left.length && mediaDir && spawnSync(ffmpeg, ['-version']).status === 0) {
    if (dryRun) return { made: films.length, skipped: 0 };
    for (const film of left) drawFilm(ffmpeg, path.join(mediaDir, film.file), film, films.indexOf(film));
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
