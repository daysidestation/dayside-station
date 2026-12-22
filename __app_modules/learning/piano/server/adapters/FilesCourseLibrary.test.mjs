import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileAdapter } from '#adapters/content/media/files/FileAdapter.mjs';
import { PianoContainer } from '../application/PianoContainer.mjs';
import { createCourseSources } from '../application/courseSources.mjs';
import { FilesCourseLibrary } from './FilesCourseLibrary.mjs';

let root;
let library;
const put = (file, body = 'x') => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), body); };
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-courses-'));
  put('courses/theory/metadata.yml', 'title: Music Theory\nlabels: [sequential]\nlessons: { 2-rests: Rests and rhythm }\n');
  put('courses/theory/10-keys.mp4');
  put('courses/theory/2-rests.mp4');
  put('courses/theory/2-rests.jpg');
  put('courses/hymns/2-verse/01-alto.mp4');
  put('courses/hymns/1-tune/01-lead_line.mp4');
  put('courses/hymns/notes/readme.txt');
  library = new FilesCourseLibrary({ files: new FileAdapter({ mediaBasePath: root }) });
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('FilesCourseLibrary', () => {
  it('lists the folders of a collection as courses', async () => {
    expect((await library.children('files:courses')).map((row) => [row.ratingKey, row.title])).toEqual([['files:courses/hymns', 'Hymns'], ['files:courses/theory', 'Music Theory']]);
  });
  it('orders lessons by number, names them, and leaves pictures out', async () => {
    const course = await library.getPlayableEpisodes('files:courses/theory');
    expect(course.info).toMatchObject({ title: 'Music Theory', labels: ['sequential'] });
    expect(course.items.map((item) => [item.contentId, item.title, item.itemIndex])).toEqual([
      ['files:courses/theory/2-rests.mp4', 'Rests and rhythm', 1], ['files:courses/theory/10-keys.mp4', 'Keys', 2]]);
    expect(decodeURIComponent(course.items[0].thumbnail)).toContain('2-rests.jpg');
  });
  it('makes a unit of each folder that holds lessons', async () => {
    const course = await library.getPlayableEpisodes('files:courses/hymns');
    expect(Object.keys(course.parents)).toEqual(['files:courses/hymns/1-tune', 'files:courses/hymns/2-verse']);
    expect(course.items.map((item) => [item.title, item.parentIndex])).toEqual([['Lead line', 1], ['Alto', 2]]);
  });
  it('answers an unknown course with no lessons', async () => {
    expect((await library.getPlayableEpisodes('files:courses/nope')).items).toEqual([]);
  });
});

describe('courses from two libraries', () => {
  it('hands Plex ids to Plex untouched and never to the folders', async () => {
    const playables = { getPlayableEpisodes: vi.fn(async () => 'plex') };
    const directory = { children: vi.fn(async () => ['show']) };
    const local = { getPlayableEpisodes: vi.fn(async () => 'local'), children: vi.fn() };
    const sources = createCourseSources({ playables, directory, local });
    expect(await sources.playables.getPlayableEpisodes('675689')).toBe('plex');
    expect(await sources.directory.children('440630')).toEqual(['show']);
    expect(playables.getPlayableEpisodes).toHaveBeenCalledWith('675689');
    expect(local.getPlayableEpisodes).not.toHaveBeenCalled();
    expect(await sources.playables.getPlayableEpisodes('files:a')).toBe('local');
  });
  it('still reports a missing Plex library for a Plex course', () => {
    const container = new PianoContainer({ studioDatastore: {}, configProjection: {}, localCourses: library });
    expect(container.isCourseServiceConfigured('675689')).toBe(false);
    expect(container.isCourseServiceConfigured('files:courses/theory')).toBe(true);
    expect(new PianoContainer({ studioDatastore: {}, configProjection: {} }).isActivityConfigured()).toBe(false);
  });
});
