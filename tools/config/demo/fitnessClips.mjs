/**
 * The made-up workout shows of the demo: a cover each, and one shared set of
 * placeholder episodes that say they are samples. Pictures come from
 * fitnessPosters.mjs until somebody puts better ones in the folders.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { stringify } from 'yaml';
import { readContent } from './content.mjs';
import { drawPoster, isOldStill } from './fitnessPosters.mjs';
import { writeWhole } from './wholeFile.mjs';

/** Inside the media folder. The settings template names the same folder. */
export const CLIP_LIBRARY = 'video/workouts';
const SECONDS = 60;
const [WIDTH, HEIGHT, FPS] = [640, 360, 15];

/** One copy of each placeholder episode; the shows' folders hold links to these. */
export const SAMPLE_FOLDER = 'video/workout-samples';
const SEASONS = readContent('fitness/episodes');
const EPISODES = Object.assign({}, ...Object.values(SEASONS));
const SHOWS = readContent('fitness/videos');

/** Every show, with its folder inside the media folder and its videos in order. */
export const WORKOUT_SHOWS = Object.freeze(Object.fromEntries(Object.entries(SHOWS).map(([id, show]) => {
  const folder = `${CLIP_LIBRARY}/${show.category}/${id}`;
  return [id, {
    contentId: `files:${folder}`, folder, title: show.title, labels: show.labels ?? [],
    videos: Object.entries(EPISODES).map(([name, { title, summary, minutes }]) => ({
      name, contentId: `files:${folder}/${name}.mp4`, title, summary, minutes: show.minutes ?? minutes,
    })),
  }];
})));
export const clipCount = Object.keys(SHOWS).length * Object.keys(EPISODES).length;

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

const LOOK = { background: '#2b3440', accent: '#f4d35e', scenery: 'floor', wide: true };

/**
 * A minute of a card that says it is a sample, with a tick and a bar that fills;
 * then the same minute over again until it is as long as a real workout.
 */
function drawClip(ffmpeg, file, minutes) {
  if (fs.existsSync(file)) return true;
  const [card, minute] = [`${file}.card.jpg`, `${file}.minute.mp4`];
  try {
    const picture = drawPoster({ ...LOOK, title: 'This is a sample', figure: 'sitting' });
    if (picture) fs.writeFileSync(card, picture);
    const background = picture ? ['-loop', '1', '-framerate', String(FPS), '-t', String(SECONDS), '-i', card]
      : ['-f', 'lavfi', '-i', `color=c=${LOOK.background.replace('#', '0x')}:s=${WIDTH}x${HEIGHT}:r=${FPS}:d=${SECONDS}`];
    return make(ffmpeg, minute, [
      ...background, '-f', 'lavfi', '-i', `color=c=white:s=${WIDTH}x14:r=${FPS}:d=${SECONDS}`,
      '-f', 'lavfi', '-i', `aevalsrc='0.05*sin(2*PI*330*t)*exp(-12*mod(t,2))':s=22050:d=${SECONDS}`,
      '-filter_complex', `[0]scale=${WIDTH}:${HEIGHT},format=yuv420p[a];[a][1]overlay=x='-w+w*t/${SECONDS}':y=H-h[v]`,
      '-map', '[v]', '-map', '2:a', '-t', String(SECONDS),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-threads', '1',
      '-c:a', 'aac', '-b:a', '32k', '-movflags', '+faststart', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact',
    ]) && make(ffmpeg, file, ['-stream_loop', String(minutes - 1), '-i', minute, '-c', 'copy', '-movflags', '+faststart', '-fflags', '+bitexact']);
  } finally { for (const extra of [card, minute]) fs.rmSync(extra, { force: true }); }
}

/** Another name for a file: the same bytes on disk where that is possible. */
function share(from, file) {
  if (fs.existsSync(file)) return true;
  if (!fs.existsSync(from)) return false;
  try { fs.linkSync(from, file); } catch { fs.copyFileSync(from, file); }
  return true;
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
  const wanted = Object.values(WORKOUT_SHOWS).flatMap(({ folder, videos }) => (
    ['show.jpg', 'metadata.yml', ...videos.flatMap(({ name }) => [`${name}.mp4`, `${name}.jpg`])].map(file => path.join(mediaDir ?? '', folder, file))));
  // The usual case once the demo is running: everything is there already.
  if (mediaDir && wanted.every(file => fs.existsSync(file) && !isOldStill(file))) return { clips: clipCount, clipsSkipped: 0 };
  if (!mediaDir || spawnSync(ffmpeg, ['-version']).status !== 0) return { clips: 0, clipsSkipped: clipCount };
  if (dryRun) return { clips: clipCount, clipsSkipped: 0 };
  const samples = path.join(mediaDir, SAMPLE_FOLDER);
  fs.mkdirSync(samples, { recursive: true });
  let clips = 0;
  for (const [id, { title, summary, labels, minutes: only, ...look }] of Object.entries(SHOWS)) {
    const home = path.join(mediaDir, WORKOUT_SHOWS[id].folder);
    fs.mkdirSync(home, { recursive: true });
    const cover = path.join(home, 'show.jpg');
    for (const { name, minutes } of WORKOUT_SHOWS[id].videos) {
      const [sample, picture] = [`${name}${only ? `-${only}` : ''}.mp4`, `${name}.jpg`].map(file => path.join(samples, file));
      if (!drawClip(ffmpeg, sample, minutes) || !share(sample, path.join(home, `${name}.mp4`))) continue;
      clips += 1;
      if (!makePicture(picture, { ...LOOK, title: EPISODES[name].title, figure: EPISODES[name].figure })) still(ffmpeg, sample, picture, 'null');
      share(picture, path.join(home, `${name}.jpg`));
      if (!makePicture(cover, { ...look, title })) still(ffmpeg, sample, cover, `crop=${HEIGHT * 2 / 3}:${HEIGHT}`);
    }
    const settings = path.join(home, 'metadata.yml');
    if (!fs.existsSync(settings)) writeWhole(settings, stringify({
      title, summary, placeholder: true, ...(labels ? { labels } : {}),
      seasons: Object.entries(SEASONS).map(([season, episodes]) => ({ title: season, episodes: Object.keys(episodes) })),
      episodes: Object.fromEntries(Object.entries(EPISODES).map(([name, episode]) => [name, { title: episode.title, summary: episode.summary }])),
    }));
  }
  return { clips, clipsSkipped: clipCount - clips };
}
