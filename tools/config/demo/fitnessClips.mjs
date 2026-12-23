/**
 * Short workout videos for the demo, drawn by ffmpeg: a shape that keeps the
 * beat over a plain color, with a bar along the bottom that fills as time runs.
 * No words in the video, so no fonts are needed. The posters come from
 * fitnessPosters.mjs.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { stringify } from 'yaml';
import { drawPoster, isOldStill } from './fitnessPosters.mjs';

/** Inside the media folder. The settings template names the same folder. */
export const CLIP_LIBRARY = 'video/workouts';
const SECONDS = 60;
const [WIDTH, HEIGHT, FPS] = [640, 360, 15];

// folder: title, summary, background, shape color, videos, then the poster's figure and scenery.
// Each video: title, summary, beats a minute, and what differs on its picture
export const SHOWS = {
  'sea-legs-cycling': ['Sea Legs Cycling', 'Pedal with the swell. Spinach optional.', '0x16425b', '0xf4d35e', {
    '01-cast-off': ['Cast Off', 'An easy spin out of the harbor.', 40],
    '02-choppy-water': ['Choppy Water', 'Quicker feet and a loose grip.', 60],
    '03-full-steam': ['Full Steam', 'The big push. Hold on to your hat.', 80],
  }, { figure: 'cyclist', scenery: 'waves' }],
  'greenwood-circuit': ['Greenwood Circuit', 'Dodge, draw and leg it.', '0x1f4d2b', '0xf28f3b', {
    '01-over-the-log': ['Over the Log', 'Step up and over, both sides.', 40, { figure: 'jumper' }],
    '02-outrun-the-sheriff': ['Outrun the Sheriff', 'Quick feet. He is not far behind.', 80],
  }, { figure: 'runner', scenery: 'trees' }],
  'honey-pot-stretches': ['Honey Pot Stretches', 'Slow reaches for a high shelf.', '0x7a4419', '0xffd166', {
    '01-reach-for-the-shelf': ['Reach for the Shelf', 'Up on your toes, then down again.', 20],
  }, { figure: 'reacher', scenery: 'floor' }],
};

const clipCount = Object.values(SHOWS).reduce((total, show) => total + Object.keys(show[4]).length, 0);

function run(ffmpeg, args) {
  const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { encoding: 'utf8' });
  return !result.error && result.status === 0;
}

/** Written beside its final name first, so a stopped run never leaves half a file. */
function make(ffmpeg, file, args) {
  if (fs.existsSync(file)) return true;
  const partial = `${file.slice(0, -path.extname(file).length)}.partial${path.extname(file)}`;
  const made = run(ffmpeg, [...args, partial]);
  if (made) fs.renameSync(partial, file);
  else fs.rmSync(partial, { force: true });
  return made;
}

function drawClip(ffmpeg, file, background, shape, beats) {
  const source = (color, size) => ['-f', 'lavfi', '-i', `color=c=${color}:s=${size}:r=${FPS}:d=${SECONDS}`];
  const beat = 60 / beats;
  return make(ffmpeg, file, [
    ...source(background, `${WIDTH}x${HEIGHT}`), ...source(shape, '90x90'), ...source('white', `${WIDTH}x14`),
    '-f', 'lavfi', '-i', `aevalsrc='0.12*sin(2*PI*330*t)*exp(-12*mod(t,${beat}))':s=22050:d=${SECONDS}`,
    '-filter_complex', [
      `[0][1]overlay=x=(W-w)/2:y='(H-h-40)-170*abs(sin(PI*t/${beat}))'[a]`,
      `[a][2]overlay=x='-w+w*t/${SECONDS}':y=H-h[v]`,
    ].join(';'),
    '-map', '[v]', '-map', '3:a', '-t', String(SECONDS),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-threads', '1',
    '-c:a', 'aac', '-b:a', '32k', '-movflags', '+faststart', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact',
  ]);
}

/** Draw a picture that is missing, or that an earlier version took from the clip. One somebody replaced stays. */
function makePicture(file, poster) {
  if (fs.existsSync(file) && !isOldStill(file)) return true;
  const picture = drawPoster(poster);
  if (picture) {
    fs.writeFileSync(`${file}.partial`, picture);
    fs.renameSync(`${file}.partial`, file);
  }
  return Boolean(picture);
}

/** The picture without the drawing library: one frame of the clip. */
const still = (ffmpeg, clip, file, filter) => make(ffmpeg, file, ['-ss', '20.25', '-i', clip, '-frames:v', '1', '-vf', filter, '-q:v', '5', '-update', '1']);

/**
 * Make whatever clips are missing. Without a media folder or ffmpeg none are
 * made, and `clipsSkipped` says how many the demo is going without.
 */
export function makeClips({ mediaDir, ffmpeg = 'ffmpeg', dryRun = false }) {
  const wanted = Object.entries(SHOWS).flatMap(([folder, show]) => {
    const home = path.join(mediaDir ?? '', CLIP_LIBRARY, folder);
    return ['show.jpg', 'metadata.yml', ...Object.keys(show[4]).flatMap(name => [`${name}.mp4`, `${name}.jpg`])].map(file => path.join(home, file));
  });
  // The usual case once the demo is running: everything is there already.
  if (mediaDir && wanted.every(file => fs.existsSync(file) && !isOldStill(file))) return { clips: clipCount, clipsSkipped: 0 };
  if (!mediaDir || spawnSync(ffmpeg, ['-version']).status !== 0) return { clips: 0, clipsSkipped: clipCount };
  if (dryRun) return { clips: clipCount, clipsSkipped: 0 };
  let clips = 0;
  for (const [folder, [title, summary, background, shape, episodes, look]] of Object.entries(SHOWS)) {
    const home = path.join(mediaDir, CLIP_LIBRARY, folder);
    const poster = { ...look, background: background.replace('0x', '#'), accent: shape.replace('0x', '#') };
    fs.mkdirSync(home, { recursive: true });
    for (const [name, [episode, , beats, own]] of Object.entries(episodes)) {
      const clip = path.join(home, `${name}.mp4`);
      if (!drawClip(ffmpeg, clip, background, shape, beats)) continue;
      clips += 1;
      const [picture, cover] = [`${name}.jpg`, 'show.jpg'].map(file => path.join(home, file));
      if (!makePicture(picture, { ...poster, ...own, title: episode, wide: true })) still(ffmpeg, clip, picture, 'null');
      if (!makePicture(cover, { ...poster, title })) still(ffmpeg, clip, cover, `crop=${HEIGHT * 2 / 3}:${HEIGHT}`);
    }
    const settings = path.join(home, 'metadata.yml');
    if (!fs.existsSync(settings)) fs.writeFileSync(settings, stringify({
      title, summary,
      episodes: Object.fromEntries(Object.entries(episodes).map(([name, [episode, about]]) => [name, { title: episode, summary: about }])),
    }));
  }
  return { clips, clipsSkipped: clipCount - clips };
}
