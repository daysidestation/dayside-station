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
import { readContent } from './content.mjs';
import { makeRandom } from './random.mjs';
import { drawPoster, isOldStill } from './fitnessPosters.mjs';
import { writeWhole } from './wholeFile.mjs';

/** Inside the media folder. The settings template names the same folder. */
export const CLIP_LIBRARY = 'video/workouts';
const SECONDS = 60; // drawn once, then repeated to the video's full length
const [WIDTH, HEIGHT, FPS] = [640, 360, 15];

const SHOWS = readContent('fitness/videos');

/** Every show, with its folder inside the media folder and its videos in order. */
export const WORKOUT_SHOWS = Object.freeze(Object.fromEntries(Object.entries(SHOWS).map(([id, show]) => {
  const folder = `${CLIP_LIBRARY}/${show.category}/${id}`;
  return [id, {
    contentId: `files:${folder}`, folder, title: show.title, labels: show.labels ?? [],
    videos: Object.entries(show.videos).map(([name, { title, summary }]) => ({
      contentId: `files:${folder}/${name}.mp4`, title, summary,
      minutes: show.minutes ?? 12 + Math.floor(makeRandom(`length:${id}/${name}`)() * 24),
    })),
  }];
})));
const lengthOf = (id, name) => WORKOUT_SHOWS[id].videos.find(video => video.contentId.endsWith(`/${name}.mp4`)).minutes;
const clipCount = Object.values(SHOWS).reduce((total, show) => total + Object.keys(show.videos).length, 0);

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

function drawMinute(ffmpeg, file, background, shape, beats) {
  const source = (color, size) => ['-f', 'lavfi', '-i', `color=c=${color.replace('#', '0x')}:s=${size}:r=${FPS}:d=${SECONDS}`];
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

/** One drawn minute, played over until the video is as long as a real workout. The bar counts each minute. */
function drawClip(ffmpeg, file, background, shape, beats, minutes) {
  if (fs.existsSync(file)) return true;
  const minute = `${file}.minute.mp4`;
  try {
    return drawMinute(ffmpeg, minute, background, shape, beats)
      && make(ffmpeg, file, ['-stream_loop', String(minutes - 1), '-i', minute, '-c', 'copy', '-movflags', '+faststart', '-fflags', '+bitexact']);
  } finally { fs.rmSync(minute, { force: true }); }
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
  const wanted = Object.entries(SHOWS).flatMap(([id, show]) => {
    const home = path.join(mediaDir ?? '', WORKOUT_SHOWS[id].folder);
    return ['show.jpg', 'metadata.yml', ...Object.keys(show.videos).flatMap(name => [`${name}.mp4`, `${name}.jpg`])].map(file => path.join(home, file));
  });
  // The usual case once the demo is running: everything is there already.
  if (mediaDir && wanted.every(file => fs.existsSync(file) && !isOldStill(file))) return { clips: clipCount, clipsSkipped: 0 };
  if (!mediaDir || spawnSync(ffmpeg, ['-version']).status !== 0) return { clips: 0, clipsSkipped: clipCount };
  if (dryRun) return { clips: clipCount, clipsSkipped: 0 };
  let clips = 0;
  for (const [id, { title, summary, videos, labels, ...look }] of Object.entries(SHOWS)) {
    const home = path.join(mediaDir, WORKOUT_SHOWS[id].folder);
    fs.mkdirSync(home, { recursive: true });
    for (const [name, { title: episode, beats, figure = look.figure }] of Object.entries(videos)) {
      const clip = path.join(home, `${name}.mp4`);
      if (!drawClip(ffmpeg, clip, look.background, look.accent, beats, lengthOf(id, name))) continue;
      clips += 1;
      const [picture, cover] = [`${name}.jpg`, 'show.jpg'].map(file => path.join(home, file));
      if (!makePicture(picture, { ...look, figure, title: episode, wide: true })) still(ffmpeg, clip, picture, 'null');
      if (!makePicture(cover, { ...look, title })) still(ffmpeg, clip, cover, `crop=${HEIGHT * 2 / 3}:${HEIGHT}`);
    }
    const settings = path.join(home, 'metadata.yml');
    if (!fs.existsSync(settings)) writeWhole(settings, stringify({
      title, summary, ...(labels ? { labels } : {}),
      episodes: Object.fromEntries(Object.entries(videos).map(([name, video]) => [name, { title: video.title, summary: video.summary }])),
    }));
  }
  return { clips, clipsSkipped: clipCount - clips };
}
