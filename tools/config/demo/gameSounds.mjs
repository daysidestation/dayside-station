/** The sounds of the party games and the gym, played by the demo's music box from content/{games,fitness}/sounds.yml. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readContent } from './content.mjs';
import { makeRandom } from './random.mjs';
import { parseTune, renderTune, toWav } from './tones.mjs';

const RATE = 22050;
export const SOUNDS = [
  ...Object.entries(readContent('games/sounds')).flatMap(([pack, sounds]) => Object.entries(sounds)
    .map(([cue, sound]) => ({ file: `games/party-games/${pack}/${cue}.mp3`, ...sound }))),
  ...Object.entries(readContent('fitness/sounds')).map(([name, sound]) => ({ file: `${name}.mp3`, ...sound })),
];

/** Dice in a cup: knocks that come further apart as they settle. */
function renderRattle(seconds) {
  const random = makeRandom('dice');
  const knocks = Array.from({ length: 11 }, (_, i) => seconds * (i / 11) ** 1.5);
  const samples = Float32Array.from({ length: Math.round(RATE * (seconds + 0.1)) }, (_, i) => {
    const t = i / RATE;
    return 0.6 * (random() * 2 - 1) * Math.exp(-90 * (t - knocks.findLast((at) => at <= t)));
  });
  return { samples, rate: RATE };
}

const render = ({ rattle, tune, bpm, times = 1 }) => (rattle
  ? renderRattle(rattle)
  : renderTune(Array.from({ length: times }, () => parseTune(tune)).flat(), { bpm, rate: RATE, tail: times > 1 ? 0 : 0.8 }));

/** Make whatever sounds are missing. Without a media folder or ffmpeg the games play without them. */
export function makeGameSounds({ mediaDir, ffmpeg = 'ffmpeg', dryRun = false }) {
  if (!mediaDir || dryRun) return;
  for (const sound of SOUNDS) {
    const file = path.join(mediaDir, sound.file);
    if (fs.existsSync(file)) continue;
    const partial = `${file.slice(0, -4)}.partial.mp3`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'wav', '-i', 'pipe:0',
      '-c:a', 'libmp3lame', '-b:a', '64k', '-fflags', '+bitexact', '-flags:a', '+bitexact', partial], { input: toWav(render(sound)) });
    if (!result.error && result.status === 0) fs.renameSync(partial, file);
    else fs.rmSync(partial, { force: true });
  }
}
