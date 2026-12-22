// A paused TV episode on a screen: Down opens its season, Up its show, in the
// screen's browse menu (player/lib/episodePlace.js).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { useMediaKeyboardHandler } from './useMediaKeyboardHandler.js';
import { getActionBus } from '../../../../frontend/src/lib/input/ActionBus.js';

function Harness(props) { useMediaKeyboardHandler(props); return null; }
const press = (key) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
const base = { mediaRef: { current: null }, getMediaEl: () => null, queuePosition: 0 };
const episode = { id: 'plex:266151', showId: 'plex:59493', seasonId: 'plex:59494', showTitle: 'Bluey (2018)', seasonTitle: 'Season 1' };

describe('useMediaKeyboardHandler: a paused episode', () => {
  let unsubscribe = null;
  afterEach(() => { unsubscribe?.(); unsubscribe = null; cleanup(); });

  it('Down opens the season and Up the show on a screen', () => {
    const opened = vi.fn();
    unsubscribe = getActionBus().subscribe('menu:open', opened);
    render(<Harness {...base} meta={episode} isPaused />);
    press('ArrowDown');
    expect(opened).toHaveBeenLastCalledWith({ menuId: 'plex:59494', returnToPaused: true });
    press('ArrowUp');
    expect(opened).toHaveBeenLastCalledWith({ menuId: 'plex:59493', returnToPaused: true });
  });

  it('playing, the arrows keep their own bindings', () => {
    const opened = vi.fn();
    unsubscribe = getActionBus().subscribe('menu:open', opened);
    render(<Harness {...base} meta={episode} isPaused={false} cycleThroughClasses={vi.fn()} />);
    press('ArrowDown');
    expect(opened).not.toHaveBeenCalled();
  });
});
