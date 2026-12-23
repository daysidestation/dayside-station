import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileAdapter } from '../../../../../__backend/src/1_adapters/content/media/files/FileAdapter.mjs';
import { filterMenuItems, isShowInScope } from '../application/contentScope.mjs';
import { FolderWorkoutContentAdapter } from './FolderWorkoutContentAdapter.mjs';

let media;
let adapter;
const allowed = new Set(['video/workouts']);
beforeAll(() => {
  media = fs.mkdtempSync(path.join(os.tmpdir(), 'workout-folder-'));
  const put = (file, body = '') => {
    fs.mkdirSync(path.dirname(path.join(media, file)), { recursive: true });
    fs.writeFileSync(path.join(media, file), body);
  };
  put('video/workouts/rope-skills/10-last.mp4');
  put('video/workouts/rope-skills/2-first steps.mp4');
  put('video/workouts/rope-skills/2-first steps.jpg');
  put('video/workouts/rope-skills/notes.pdf');
  put('video/workouts/rope-skills/metadata.yml', 'title: Rope Skills\nsummary: Skip.\nlabels: [NoMusic]\nepisodes: { 10-last: { title: The Last One } }\n');
  put('video/home-movies/birthday.mp4');
  adapter = new FolderWorkoutContentAdapter({ files: new FileAdapter({ mediaBasePath: media }), library: 'video/workouts/' });
});
afterAll(() => fs.rmSync(media, { recursive: true, force: true }));

describe('workout videos in a folder', () => {
  it('lists folders as shows', async () => {
    const [show, ...rest] = await adapter.getList('video/workouts');
    expect(rest).toEqual([]);
    expect(show).toMatchObject({ id: 'files:video/workouts/rope-skills', title: 'Rope Skills', metadata: { type: 'show', summary: 'Skip.' } });
    expect(await adapter.getContainerInfo(show.id)).toMatchObject({ type: 'show', title: 'Rope Skills', labels: ['NoMusic'] });
  });

  it('takes a folder of folders for a category, and lists its shows with the rest', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'workout-categories-'));
    try {
      for (const file of ['strength/iron/1.mp4', 'strength/steel/1.mp4', 'loose/1.mp4']) {
        fs.mkdirSync(path.dirname(path.join(other, 'video/workouts', file)), { recursive: true });
        fs.writeFileSync(path.join(other, 'video/workouts', file), '');
      }
      const sorted = new FolderWorkoutContentAdapter({ files: new FileAdapter({ mediaBasePath: other }), library: 'video/workouts' });
      expect((await sorted.listShows()).map((show) => show.localId.replace('video/workouts/', '')).sort()).toEqual(['loose', 'strength/iron', 'strength/steel']);
      expect((await sorted.getList('video/workouts/strength')).length).toBe(2);
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
  });

  it('lists the videos of a show in number order, with their titles and pictures', async () => {
    const episodes = await adapter.resolvePlayables('files:video/workouts/rope-skills');
    expect(episodes.map(({ title, metadata }) => [title, metadata.itemIndex])).toEqual([['First Steps', 1], ['The Last One', 2]]);
    expect(decodeURIComponent(episodes[0].thumbnail)).toContain('rope-skills/2-first steps.jpg');
    expect(episodes[0].metadata.grandparentId).toBe('files:video/workouts/rope-skills');
    expect(await adapter.resolvePlayables(episodes[1].id)).toMatchObject([{ title: 'The Last One' }]);
  });

  it('puts nothing outside the library folder in scope, however it is spelled', async () => {
    expect(isShowInScope(await adapter.getItem('video/workouts/rope-skills'), allowed)).toBe(true);
    for (const id of ['video/home-movies', 'video/workouts/../home-movies', 'home-movies', 'video/home-movies/birthday.mp4', 'video/workouts']) {
      expect(isShowInScope(await adapter.getItem(id), allowed), id).toBe(false);
    }
    expect(filterMenuItems(await adapter.getList('video'), allowed).kept).toEqual([]);
  });
});
