import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.fn();
const emit = vi.fn();
const overlay = { hasOverlay: false };
const fitness = vi.fn();
vi.mock('../../../lib/api.mjs', async (original) => ({ ...await original(), DaysideAPI: (...args) => api(...args) }));
vi.mock('../../../../../__capabilities/screen-host/browser/input.mjs', async (original) => ({ ...await original(), getActionBus: () => ({ emit }) }));
vi.mock('../../../../../__capabilities/screen-host/browser/overlays.mjs', async (original) => ({ ...await original(), useScreenOverlay: () => overlay }));
vi.mock('../../../../../__app_modules/wellness/fitness/browser/ways.mjs', () => ({ readFitnessPage: (...args) => fitness(...args) }));
vi.mock('../../../../../__app_modules/learning/piano/browser/score-window.mjs', () => ({ ScoreWindow: ({ contentId }) => <p>score {contentId}</p> }));
vi.mock('../../../../../__app_modules/games/emulator/browser/standalone.mjs', () => ({ default: ({ target, onLeave }) => <button onClick={onLeave}>{target.system}/{target.game}</button> }));
vi.mock('./ArtMode.jsx', () => ({ default: ({ picture, onExit }) => <button onClick={onExit}>art {picture.panels[0].image}</button> }));
import TitleWindow, { artOf } from './TitleWindow.jsx';

const go = vi.fn();
const close = vi.fn();
const show = (item) => render(<TitleWindow item={item} go={go} close={close} />);
const settle = () => act(async () => { await Promise.resolve(); });

describe('one title in a window of its own', () => {
  beforeEach(() => { vi.clearAllMocks(); overlay.hasOverlay = false; fitness.mockResolvedValue(null); });

  it('plays a film, and closes when it is over, not between two items of a list', async () => {
    vi.useFakeTimers();
    try {
      api.mockResolvedValue({ id: 'plex:1', type: 'movie', title: 'Sample Film' });
      const view = show('plex:1');
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(emit.mock.calls).toEqual([['media:play', { contentId: 'plex:1' }]]);
      expect(document.title).toContain('Sample Film');
      expect(close).not.toHaveBeenCalled();
      const set = (hasOverlay) => { overlay.hasOverlay = hasOverlay; view.rerender(<TitleWindow item="plex:1" go={go} close={close} />); };
      set(true); set(false);
      await act(() => vi.advanceTimersByTimeAsync(500));
      set(true);
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(close).not.toHaveBeenCalled();
      set(false);
      await act(() => vi.advanceTimersByTimeAsync(2000));
      expect(close).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('plays an album as a list and opens a magazine in the reader', async () => {
    api.mockResolvedValue({ type: 'album' });
    show('plex:2'); await settle();
    api.mockResolvedValue({ format: 'readable_paged' });
    show('komga:b'); await settle();
    expect(emit.mock.calls).toEqual([['media:queue', { contentId: 'plex:2' }], ['display:content', { id: 'komga:b' }]]);
  });

  it('hangs a picture in art mode, and leaving it closes the window', async () => {
    api.mockResolvedValue({ type: 'photo', title: 'Wave', imageUrl: '/full.jpg', thumbnail: '/small.jpg' });
    show('immich:a');
    fireEvent.click(await screen.findByText('art /full.jpg'));
    expect(close).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalled();
  });

  it('opens a score in sheet music', async () => {
    api.mockResolvedValue({ type: 'notation' });
    show('files:docs/a.mxl');
    expect(await screen.findByText('score files:docs/a.mxl')).toBeTruthy();
  });

  it('opens a console list without requesting a game record', async () => {
    show('retroarch:snes'); await settle();
    expect(go).toHaveBeenCalledWith('/library/catalog/games/snes');
    expect(api).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('keeps a game in its window and sends a workout to Fitness', async () => {
    api.mockResolvedValue({ type: 'game', metadata: { runtimes: {}, library: { system: 'gb', gameId: 'a', saves: true } } });
    show('retroarch:gb/a'); await settle();
    fireEvent.click(await screen.findByText('gb/a'));
    expect(close).toHaveBeenCalledOnce();
    fitness.mockResolvedValue('/fitness/play/9');
    api.mockResolvedValue({ type: 'episode' });
    show('plex:9'); await settle();
    expect(go.mock.calls).toEqual([['/fitness/play/9']]);
    expect(emit).not.toHaveBeenCalled();
  });

  it('plays a video when Fitness does not answer', async () => {
    fitness.mockRejectedValue(new Error('down'));
    api.mockResolvedValue({ type: 'episode' });
    show('plex:9'); await settle();
    expect(emit).toHaveBeenCalledWith('media:play', { contentId: 'plex:9' });
  });

  it('says when it could not open, and tries again', async () => {
    api.mockRejectedValueOnce(new Error('down'));
    api.mockResolvedValue({ type: 'movie' });
    show('plex:1');
    fireEvent.click(await screen.findByText('Try again'));
    await settle();
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('keeps the credits of an installed artwork', () => {
    expect(artOf({ id: 'starter:art/wave', title: 'Wave', imageUrl: '/w.jpg', metadata: { credits: [{ name: 'A' }] } }).starter.credits).toEqual([{ name: 'A' }]);
    expect(artOf({ id: 'immich:a', title: 'x' }).starter).toBeUndefined();
  });
});
