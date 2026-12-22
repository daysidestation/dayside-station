import { describe, it, expect, vi } from 'vitest';
import { PlexGenreSearch } from './PlexGenreSearch.mjs';

const SECTIONS = [
  { key: '1', title: 'Films', type: 'movie' }, { key: '2', title: 'Music', type: 'artist' }, { key: '3', title: 'Pictures', type: 'photo' },
];
const GENRES = { 1: [{ key: '10', title: 'Christmas' }], 2: [{ key: '20', title: 'Christmas' }, { key: '21', title: 'Jazz' }] };
const SIZES = { 10: 4, 20: 90, 21: 0 };

function search(sections = async () => SECTIONS) {
  const getContainer = vi.fn(async (path) => {
    const list = /sections\/(\d+)\/genre$/.exec(path);
    if (list) return { MediaContainer: { Directory: GENRES[list[1]] } };
    return { MediaContainer: { totalSize: SIZES[/genre=(\d+)/.exec(path)[1]] } };
  });
  return { genres: new PlexGenreSearch({ client: { getContainer }, sections }), getContainer };
}

describe('PlexGenreSearch', () => {
  it('answers one genre per name, from the library with most of it', async () => {
    const { genres } = search();
    expect(await genres.find('christmas')).toEqual([]); // never waited for
    await genres.prepare();
    expect(await genres.find('christmas')).toEqual([
      { localId: 'library/sections/2/all?type=9&genre=20', title: 'Christmas', size: 90, section: { id: '2', title: 'Music', type: 'artist' } },
    ]);
  });

  it('keeps to the libraries asked for, and leaves out an empty genre', async () => {
    const { genres } = search();
    await genres.prepare();
    expect((await genres.find('christmas', { libraryIds: ['1'] }))[0].section.id).toBe('1');
    expect(await genres.find('jazz')).toEqual([]);
  });

  it('reads the lists once, and answers nothing when the library is unavailable', async () => {
    const { genres, getContainer } = search();
    await genres.prepare();
    await genres.find('christmas');
    const reads = getContainer.mock.calls.length;
    await genres.find('christmas');
    expect(getContainer.mock.calls.length).toBe(reads);
    expect(await search(async () => []).genres.find('christmas')).toEqual([]);
  });
});
