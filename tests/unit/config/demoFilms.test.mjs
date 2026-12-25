// @vitest-environment node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { makeFilms } from '../../../tools/config/demo/filmClips.mjs';
import { filmPicture } from '../../../tools/config/demo/filmScenes.mjs';
import { EPISODES, FILMS } from '../../../tools/config/demo/mediaTexts.mjs';

const withFfmpeg = it.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0);
const folders = [];
const folder = () => { const made = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-films-test-')); folders.push(made); return made; };
afterEach(() => { for (const each of folders.splice(0)) fs.rmSync(each, { recursive: true, force: true }); });

const size = { width: 64, height: 36, seconds: 330 };
/** How far apart two pictures are, 0 to 255. */
const apart = (one, other) => one.reduce((sum, value, i) => sum + Math.abs(value - other[i]), 0) / one.length;

it('draws a scene of its own for every film, which changes from start to end and is the same each time', () => {
  const starts = [...FILMS, ...EPISODES].map(({ picture }) => {
    const [once, again] = [filmPicture(picture, size), filmPicture(picture, size)];
    const [start, middle, end] = [0, 165, 329].map((t) => Buffer.from(once(t).data()));
    expect(apart(start, middle), picture).toBeGreaterThan(3);
    expect(apart(middle, end), picture).toBeGreaterThan(3);
    expect(Buffer.from(again(329).data()).equals(end), picture).toBe(true);
    return start;
  });
  expect(starts).toHaveLength(6);
  starts.forEach((one, i) => starts.slice(i + 1).forEach((other) => expect(apart(one, other)).toBeGreaterThan(12)));
});

withFfmpeg('draws a film of an earlier version again, and leaves alone what somebody put there', async () => {
  const mediaDir = folder();
  const films = ['One', 'Two', 'Three'].map((title) => ({ title, file: `video/${title}.mp4`, seconds: 2, picture: 'tide' }));
  const file = ({ file: name }) => path.join(mediaDir, name);
  fs.mkdirSync(path.join(mediaDir, 'video'));
  fs.writeFileSync(file(films[0]), 'title One, drifting colors');
  fs.writeFileSync(file(films[1]), 'a film of our own');
  expect(await makeFilms({ films, mediaDir })).toEqual({ made: 3, skipped: 0 });
  const drawn = films.map((film) => fs.readFileSync(file(film)));
  expect(drawn[0].includes('ftyp')).toBe(true);
  expect(drawn[1].toString()).toBe('a film of our own');
  expect(drawn[2].includes('ftyp')).toBe(true);
  const { mtimeMs } = fs.statSync(file(films[0]));
  await makeFilms({ films, mediaDir });
  expect(fs.statSync(file(films[0])).mtimeMs).toBe(mtimeMs);
  expect(fs.readdirSync(path.join(mediaDir, 'video')).sort()).toEqual(['One.mp4', 'Three.mp4', 'Two.mp4']);
}, 60_000);

withFfmpeg('leaves nothing half made when ffmpeg fails on a film', async () => {
  const mediaDir = folder();
  const broken = path.join(folder(), 'ffmpeg');
  // It can say its version and make the sound, but gives up on the picture.
  fs.writeFileSync(broken, '#!/bin/sh\ncase "$*" in *rawvideo*) exit 1;; -version) exit 0;; esac\nexec ffmpeg "$@"\n', { mode: 0o755 });
  const films = [{ title: 'One', file: 'video/One.mp4', seconds: 2, picture: 'moonrise' }];
  expect(await makeFilms({ films, mediaDir, ffmpeg: broken })).toEqual({ made: 0, skipped: 1 });
  expect(fs.readdirSync(path.join(mediaDir, 'video'))).toEqual([]);
}, 60_000);

it('needs no more memory for a long film than for a short one', () => {
  const picture = filmPicture('spring', { width: 640, height: 360, seconds: 330 });
  const draw = (from, to) => { for (let frame = from; frame < to; frame += 1) picture(frame / 5).data(); return process.memoryUsage().rss; };
  const early = draw(0, 60);
  // A canvas that remembered its earlier frames grew by about 700 MB here.
  expect((draw(60, 310) - early) / 1e6).toBeLessThan(300);
});
