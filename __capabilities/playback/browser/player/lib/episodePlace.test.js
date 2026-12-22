import { describe, it, expect, vi } from 'vitest';
import { ActionBus } from '../../../../../frontend/src/lib/input/ActionBus.js';
import { episodePlaceToOpen, openEpisodePlace } from './episodePlace.js';

const episode = { id: 'plex:266151', showId: 'plex:59493', seasonId: 'plex:59494', showTitle: 'Bluey (2018)', seasonTitle: 'Season 1' };

function screenBus() {
  const bus = new ActionBus();
  const opened = vi.fn();
  bus.subscribe('menu:open', opened);
  return { bus, opened };
}

describe('episodePlace', () => {
  it('a screen offers the season and the show of a paused episode', () => {
    const { bus } = screenBus();
    expect(episodePlaceToOpen(episode, bus)).toEqual({
      season: { id: 'plex:59494', title: 'Season 1' }, show: { id: 'plex:59493', title: 'Bluey (2018)' },
    });
  });

  it('opening one asks the screen menu for that content id', () => {
    const { bus, opened } = screenBus();
    const place = episodePlaceToOpen(episode, bus);
    expect(openEpisodePlace(place, 'season', bus)).toBe(true);
    expect(opened).toHaveBeenCalledWith({ menuId: 'plex:59494', returnToPaused: true });
    openEpisodePlace(place, 'show', bus);
    expect(opened).toHaveBeenLastCalledWith({ menuId: 'plex:59493', returnToPaused: true });
  });

  it('nothing for a film, or where no screen menu listens (the Media app)', () => {
    const { bus } = screenBus();
    expect(episodePlaceToOpen({ id: 'plex:5', title: 'A film' }, bus)).toBeNull();
    expect(episodePlaceToOpen(episode, new ActionBus())).toBeNull();
  });
});
