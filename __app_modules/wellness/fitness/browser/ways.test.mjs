import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.fn();
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));
import { fitnessPageOf, readFitnessPage } from './ways.mjs';

const config = { plex: { library_id: 14 } };
const item = (type, librarySectionID = 14, id = 'plex:9') => ({ id, type, metadata: { librarySectionID } });

describe('where Fitness opens its own content', () => {
  beforeEach(() => api.mockReset());

  it('an episode plays and a show opens', () => {
    expect(fitnessPageOf(item('episode'), config)).toBe('/fitness/play/9');
    expect(fitnessPageOf(item('show'), config)).toBe('/fitness/show/9');
    expect(fitnessPageOf(item('season'), config)).toBe('/fitness/show/9');
    expect(fitnessPageOf({ id: 'files:video/a b.mp4', type: 'video', metadata: { contentLibraryId: 'video' } },
      { content_source: 'files', content: { library: 'video' } })).toBe('/fitness/play/video%2Fa%20b.mp4');
    expect(fitnessPageOf({ id: 'starter:fitness/a/1', type: 'episode' }, config)).toBe('/fitness/play/starter%3Afitness%2Fa%2F1');
  });

  it('another library’s is not its own', () => {
    expect(fitnessPageOf(item('episode', 8), config)).toBeNull();
    expect(fitnessPageOf(item('episode'), null)).toBeNull();
    expect(fitnessPageOf(item('movie'), config)).toBeNull();
  });

  it('asks for the settings only when it could be', async () => {
    api.mockResolvedValue(config);
    expect(await readFitnessPage(item('movie'))).toBeNull();
    expect(await readFitnessPage({ id: 'x:1', type: 'episode' })).toBeNull();
    expect(api).not.toHaveBeenCalled();
    expect(await readFitnessPage(item('episode'))).toBe('/fitness/play/9');
  });
});
