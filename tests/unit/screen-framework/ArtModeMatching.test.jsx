import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup, fireEvent } from '@testing-library/react';

let currentTrack = null;
vi.mock('../../../__app_modules/media/art/browser/music/useBackgroundMusic.js', () => ({
  useBackgroundMusic: () => ({ track: currentTrack, next() {}, prev() {}, toggle() {}, seek() {} }),
}));
vi.mock('../../../frontend/src/lib/api.mjs', () => ({ DaylightAPI: vi.fn(), DaylightMediaPath: (p) => p }));
vi.mock('../../../frontend/src/lib/logging/singleton.js', () => ({ getChildLogger: () => ({ info() {}, warn() {}, debug() {}, error() {} }) }));
vi.mock('../../../frontend/src/hooks/useWebSocket.js', () => ({ useWebSocketSubscription() {} }));
import { DaylightAPI } from '../../../frontend/src/lib/api.mjs';
import ArtMode from '../../../frontend/src/composition/screens/widgets/ArtMode.jsx';
import { ScreenSceneProvider, useScreenScene } from '../../../__capabilities/screen-host/browser/providers.mjs';

const music = { queue: 'fixture', eligibilityProfile: 'quiet' };
const matching = { profile: 'quiet' };
const measure = () => 50;
const scene = () => <ArtMode music={music} matching={matching} advance="timer" intervalSec={0.02} placard={false}
  curtainCloseMs={0} curtainMinMs={0} curtainMaxMs={50} measureText={measure} />;
const artwork = (id) => ({ mode: 'single', panels: [{ image: `${id}.jpg`, meta: { title: `Picture ${id}`, width: 600, height: 900 } }], match: { artId: id, kind: 'matched' } });
const track = (id, occurrence = 1) => ({ id, occurrence, title: 'Same hymn', artist: 'Same artist' });
const shown = (title) => waitFor(() => expect(screen.getByAltText(title)).toBeInTheDocument(), { timeout: 800 });
function SceneProbe({ onScene }) {
  const { artScene } = useScreenScene();
  React.useEffect(() => { onScene(artScene); }, [artScene, onScene]);
  return null;
}

describe('matched ArtMode', () => {
  beforeEach(() => { currentTrack = null; DaylightAPI.mockReset(); DaylightAPI.mockImplementation(async (_url, data) => artwork(data.trackId)); });
  afterEach(cleanup);

  it('waits for the actual first recording instead of loading random art', async () => {
    const view = render(scene());
    expect(DaylightAPI).not.toHaveBeenCalled();
    currentTrack = track('plex:101'); view.rerender(scene());
    await shown('Picture plex:101');
    expect(screen.getAllByTestId('artmode-image')).toHaveLength(1);
  });

  it('keeps a ready match when response processing outlasts the curtain safety timer', async () => {
    DaylightAPI.mockImplementation(async (_url, data) => {
      await Promise.resolve();
      const until = performance.now() + 90;
      while (performance.now() < until) { /* Simulate a busy display thread. */ }
      return artwork(data.trackId);
    });
    currentTrack = track('plex:101');
    render(scene());
    await shown('Picture plex:101');
    expect(DaylightAPI).toHaveBeenCalledTimes(1);
  });

  it('matches distinct recordings even when titles and artists are identical', async () => {
    currentTrack = track('plex:101'); const view = render(scene()); await shown('Picture plex:101');
    currentTrack = track('plex:102', 2); view.rerender(scene()); await shown('Picture plex:102');
    expect(screen.queryByAltText('Picture plex:101')).not.toBeInTheDocument();
  });

  it('rejects late responses from a skipped recording', async () => {
    let resolveOld;
    DaylightAPI.mockImplementation((_url, data) => data.trackId === 'plex:101'
      ? new Promise((resolve) => { resolveOld = resolve; }) : Promise.resolve(artwork('plex:102')));
    currentTrack = track('plex:101'); const view = render(scene());
    currentTrack = track('plex:102', 2); view.rerender(scene()); await shown('Picture plex:102');
    await act(async () => { resolveOld(artwork('plex:101')); await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(screen.getByAltText('Picture plex:102')).toBeInTheDocument();
    expect(screen.queryByAltText('Picture plex:101')).not.toBeInTheDocument();
  });

  it('clears the old image when the new track has only neutral output', async () => {
    currentTrack = track('plex:101'); const view = render(scene()); await shown('Picture plex:101');
    DaylightAPI.mockResolvedValue({ mode: 'neutral', panels: [], match: { kind: 'neutral' } });
    currentTrack = track('plex:102', 2); view.rerender(scene());
    await waitFor(() => expect(screen.queryByTestId('artmode-image')).not.toBeInTheDocument(), { timeout: 800 });
  });

  it('holds the selected piece through time and brightness changes', async () => {
    let count = 0; DaylightAPI.mockImplementation(async () => artwork(`selection-${++count}`));
    currentTrack = track('plex:101'); render(scene()); await shown('Picture selection-1');
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 90)); });
    expect(screen.getByAltText('Picture selection-1')).toBeInTheDocument();
    expect(count).toBe(1);
  });

  it('returns to neutral if the current matched image fails in the browser', async () => {
    currentTrack = track('plex:101'); render(scene()); await shown('Picture plex:101');
    fireEvent.error(screen.getByAltText('Picture plex:101'));
    await waitFor(() => expect(screen.queryByTestId('artmode-image')).not.toBeInTheDocument());
    expect(DaylightAPI).toHaveBeenCalledTimes(1);
  });

  it('silent review mode uses the reviewed featured endpoint and has no audio element', async () => {
    DaylightAPI.mockResolvedValue(artwork('safe'));
    render(<ArtMode reviewProfile="quiet" advance="timer" intervalSec={60} />);
    await waitFor(() => expect(DaylightAPI).toHaveBeenCalledWith('api/v1/art/ambiance/quiet/featured'));
    const apiCalls = DaylightAPI.mock.calls.map(([url]) => url);
    expect(apiCalls).not.toContain('api/v1/art/featured');
    expect(document.querySelector('audio')).toBeNull();
  });

  it('reviewed crossfade uses the profile endpoint and drops a broken layer', async () => {
    DaylightAPI.mockResolvedValue(artwork('reviewed'));
    render(<ArtMode reviewProfile="quiet" advance="timer" intervalSec={60} transition="crossfade" />);
    await shown('Picture reviewed');
    expect(DaylightAPI).toHaveBeenCalledWith('api/v1/art/ambiance/quiet/featured');
    fireEvent.error(screen.getByAltText('Picture reviewed'));
    await waitFor(() => expect(screen.queryByTestId('artmode-layer')).not.toBeInTheDocument());
    expect(DaylightAPI.mock.calls.map(([url]) => url)).not.toContain('api/v1/art/featured');
  });

  it('a broken initial reviewed image falls back to neutral without counting as ready art', async () => {
    DaylightAPI.mockResolvedValue(artwork('broken'));
    render(<ArtMode reviewProfile="quiet" advance="timer" intervalSec={60} />);
    await shown('Picture broken');
    fireEvent.error(screen.getByAltText('Picture broken'));
    await waitFor(() => expect(screen.queryByTestId('artmode-image')).not.toBeInTheDocument());
  });

  it('crossfade matching uses the matched endpoint', async () => {
    currentTrack = track('plex:101');
    DaylightAPI.mockResolvedValue(artwork('plex:101'));
    render(<ArtMode music={music} matching={matching} transition="crossfade" />);
    await shown('Picture plex:101');
    expect(DaylightAPI).toHaveBeenCalledWith('api/v1/art/ambiance/quiet/match', { trackId: 'plex:101' }, 'POST');
  });

  it.each(['neutral', 'error'])('matching crossfade clears prior art on a %s replacement', async (failure) => {
    currentTrack = track('plex:101');
    DaylightAPI.mockImplementationOnce(async () => artwork('plex:101'))
      [failure === 'error' ? 'mockRejectedValueOnce' : 'mockResolvedValueOnce'](
        failure === 'error' ? new Error('unavailable') : { mode: 'neutral', panels: [], match: { kind: 'neutral' } },
      );
    const view = render(<ArtMode music={music} matching={matching} transition="crossfade" />);
    await shown('Picture plex:101');
    currentTrack = track('plex:102', 2);
    view.rerender(<ArtMode music={music} matching={matching} transition="crossfade" />);
    await waitFor(() => expect(screen.queryByTestId('artmode-image')).not.toBeInTheDocument());
  });

  it('matching crossfade covers the prior track while the next response is pending', async () => {
    let resolveSecond;
    currentTrack = track('plex:101');
    DaylightAPI.mockImplementationOnce(async () => artwork('plex:101'))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
    const view = render(<ArtMode music={music} matching={matching} transition="crossfade" />);
    await shown('Picture plex:101');
    currentTrack = track('plex:102', 2);
    view.rerender(<ArtMode music={music} matching={matching} transition="crossfade" />);
    await waitFor(() => expect(DaylightAPI).toHaveBeenCalledTimes(2));
    expect(screen.queryByAltText('Picture plex:101')).not.toBeInTheDocument();
    await act(async () => { resolveSecond(artwork('plex:102')); });
    await shown('Picture plex:102');
  });

  it('Active scene is ready only after the current track actually plays and keeps one visit ID', async () => {
    currentTrack = track('plex:101');
    DaylightAPI.mockResolvedValue(artwork('plex:101'));
    const snapshots = [];
    const onScene = (value) => snapshots.push(value);
    const view = render(<ScreenSceneProvider><SceneProbe onScene={onScene} /><ArtMode music={music} matching={matching} /></ScreenSceneProvider>);
    await shown('Picture plex:101');
    fireEvent.load(screen.getByAltText('Picture plex:101'));
    const audio = document.querySelector('audio');
    fireEvent.canPlay(audio);
    expect(snapshots.at(-1)).toMatchObject({ kind: 'active', ready: false });
    fireEvent.play(audio);
    await waitFor(() => expect(snapshots.at(-1)).toMatchObject({ kind: 'active', ready: true }));
    const visitId = snapshots.at(-1).visitId;
    fireEvent.pause(audio);
    await waitFor(() => expect(snapshots.at(-1)).toMatchObject({ kind: 'active', ready: true, paused: true, visitId }));
    view.unmount();
    currentTrack = track('plex:101');
    render(<ScreenSceneProvider><SceneProbe onScene={onScene} /><ArtMode music={music} matching={matching} /></ScreenSceneProvider>);
    await waitFor(() => expect(snapshots.at(-1)).toMatchObject({ kind: 'active', visitId: expect.any(String) }));
    expect(snapshots.at(-1).visitId).not.toBe(visitId);
  });

  it('revalidates a silent fallback before reporting it ready', async () => {
    DaylightAPI.mockImplementationOnce(async () => artwork('first')).mockImplementationOnce(async () => artwork('changed'));
    const snapshots = [];
    const onScene = (value) => snapshots.push(value);
    render(<ScreenSceneProvider><SceneProbe onScene={onScene} /><ArtMode reviewProfile="quiet" advance="hold" /></ScreenSceneProvider>);
    await shown('Picture first');
    fireEvent.load(screen.getByAltText('Picture first'));
    const visitId = snapshots.at(-1)?.visitId;
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await shown('Picture changed');
    fireEvent.error(screen.getByAltText('Picture changed'));
    await shown('Picture first');
    expect(snapshots.at(-1)).toMatchObject({ ready: false, visitId });
    fireEvent.load(screen.getByAltText('Picture first'));
    await waitFor(() => expect(snapshots.at(-1)).toMatchObject({ ready: true, visitId }));
  });

  it('uses neutral if the verified silent fallback also fails to load', async () => {
    DaylightAPI.mockImplementationOnce(async () => artwork('first')).mockImplementationOnce(async () => artwork('changed'));
    render(<ArtMode reviewProfile="quiet" advance="hold" />);
    await shown('Picture first');
    fireEvent.load(screen.getByAltText('Picture first'));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await shown('Picture changed');
    fireEvent.error(screen.getByAltText('Picture changed'));
    await shown('Picture first');
    fireEvent.error(screen.getByAltText('Picture first'));
    await waitFor(() => expect(screen.queryByTestId('artmode-image')).not.toBeInTheDocument());
  });
});
