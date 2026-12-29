// A picture that stays under whatever opens (`display` with `stay`): during a show, nothing
// that closes on the TV may uncover the screen's own menu.
import React, { useEffect } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getActionBus, resetActionBus } from '../../../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenOverlayProvider, useScreenOverlay } from '../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { ScreenSceneProvider, useScreenScene } from '../../../../../__capabilities/screen-host/browser/providers.mjs';
import { deliverPress } from '../../../../../__capabilities/screen-host/browser/input.mjs';
import { getWidgetRegistry } from '../../../../../__capabilities/screen-host/browser/public.mjs';
import { getPlayerQueueOpRegistry } from '../../../../../__capabilities/playback/browser/contracts.mjs';
import { ScreenActionHandler } from './ScreenActionHandler.jsx';
import { getMoveState } from '../move/moveProgress.js';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', async (original) => ({ ...await original(), DaysideAPI: api }));
vi.mock('../../../../../__app_modules/media/media-library/browser/menu.mjs', () => ({ default: () => null }));
let film;
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({
  default: React.forwardRef(function MockPlayer(props, ref) { film = props; return <div ref={ref} data-testid="film" />; }),
}));

let scene, overlay, drawn;
/** Art Mode's place: it says it is up once the test has "drawn" it. */
function Picture({ sceneRef, commandId, covered, onExit }) {
  const { setArtScene } = useScreenScene();
  const [ready, setReady] = React.useState(false);
  useEffect(() => { drawn[sceneRef] = () => setReady(true); }, [sceneRef]);
  useEffect(() => { setArtScene({ kind: 'active', ref: sceneRef, ready }); return () => setArtScene(null); }, [setArtScene, sceneRef, ready]);
  useEffect(() => { if (commandId) getActionBus().emit('display:applied', { commandId }); }, [commandId]);
  return <button type="button" data-testid={sceneRef} data-covered={covered} onClick={() => onExit()}>{sceneRef}</button>;
}
function Probe() { scene = useScreenScene().artScene; overlay = useScreenOverlay(); return <div data-testid="menu">Menu</div>; }
const tv = () => render(<ScreenSceneProvider><ScreenOverlayProvider><Probe /><ScreenActionHandler inputType="remote" /></ScreenOverlayProvider></ScreenSceneProvider>);
const emit = async (event, payload) => { await act(async () => { getActionBus().emit(event, payload); }); };
const show = (id, stay = 'show', commandId) => emit('display:content', { id, stay, commandId });
const draw = async (id) => { await act(async () => { drawn[id](); }); };
const playFilm = () => emit('media:queue', { contentId: `plex:${Math.random()}` });
/** What a viewer sees, top down: nothing but the menu is a failure during a show. */
const seen = () => (screen.queryByTestId('film') ? 'film' : document.querySelector('[data-on-show] button')?.textContent ?? 'menu');

beforeEach(() => {
  drawn = {}; film = null; sessionStorage.clear(); resetActionBus();
  api.mockReset(); api.mockResolvedValue({ music: { queue: 'x' } });
  getWidgetRegistry().register('art', Picture, { requires: [], optional: [] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('a picture that stays', () => {
  it('is there the moment a film ends, with the network gone, and says so', async () => {
    tv();
    await show('art:village'); await draw('art:village');
    expect(scene).toMatchObject({ ref: 'art:village', ready: true });
    await playFilm();
    expect(seen()).toBe('film');
    expect(scene).toBeNull();
    expect(screen.getByTestId('art:village').dataset.covered).toBe('true');
    api.mockRejectedValue(new Error('offline'));
    await act(async () => { film.clear(); });
    expect(seen()).toBe('art:village');
    expect(screen.getByTestId('art:village').dataset.covered).toBe('false');
    expect(scene).toMatchObject({ ref: 'art:village', ready: true });
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('is there again when a document opened over it closes', async () => {
    tv();
    await show('art:village'); await draw('art:village');
    await emit('display:content', { id: 'komga:book', page: 5, commandId: 'd1' });
    expect(film.play).toMatchObject({ contentId: 'komga:book', page: 5 });
    expect(screen.getByTestId('art:village').dataset.covered).toBe('true');
    await act(async () => { film.clear(); });
    expect(seen()).toBe('art:village');
    expect(screen.getByTestId('art:village').dataset.covered).toBe('false');
  });

  it('is uncovered by Stop from another device, once the player says it stopped', async () => {
    tv();
    await show('art:village'); await draw('art:village');
    await playFilm();
    let answer = { ok: false, code: 'PLAYBACK_OWNER_ERROR', error: 'no' };
    const off = getPlayerQueueOpRegistry().register(({ op }) => (op === 'stop' ? answer : undefined));
    const answers = [];
    getActionBus().subscribe('media:playback-applied', (result) => answers.push(result.ok));
    await emit('media:playback', { command: 'stop', commandId: 's1' });
    expect(seen()).toBe('film');
    answer = { ok: true };
    await emit('media:playback', { command: 'stop', commandId: 's2' });
    expect(seen()).toBe('art:village');
    expect(answers).toEqual([false, true]);
    off();
  });

  it('leaves a stopped player up when there is no picture under it', async () => {
    tv();
    await playFilm();
    const off = getPlayerQueueOpRegistry().register(() => ({ ok: true }));
    await emit('media:playback', { command: 'stop', commandId: 's1' });
    expect(seen()).toBe('film');
    off();
  });

  it('leaves nothing of a film that went on on another screen', async () => {
    tv();
    await playFilm();
    const off = getPlayerQueueOpRegistry().register(() => ({ ok: true }));
    const move = { moveId: 'm1', moveTo: 'den-tv', moveToName: 'Den TV' };
    await emit('media:playback', { command: 'pause', commandId: 'p1', ...move });
    expect(getMoveState()).toMatchObject({ role: 'sending', targetName: 'Den TV' });
    await emit('media:playback', { command: 'stop', commandId: 's1', ...move });
    await waitFor(() => expect(seen()).toBe('menu'));
    expect(getMoveState()).toBeNull();
    off();
  });

  it('can be changed underneath a film, which plays on', async () => {
    tv();
    await show('art:village'); await draw('art:village');
    await playFilm();
    await show('art:late', 'under'); await draw('art:late');
    expect(seen()).toBe('film');
    await act(async () => { film.clear(); });
    expect(seen()).toBe('art:late');
  });

  it('goes from one picture to the next only once the next is drawn', async () => {
    vi.useFakeTimers();
    tv();
    await show('art:village'); await draw('art:village');
    await show('art:title');
    expect(seen()).toBe('art:village');
    await draw('art:title');
    expect(seen()).toBe('art:title');
    expect(scene.ref).toBe('art:title');
    expect(screen.queryByTestId('art:village')).not.toBeNull(); // still under the fade
    await act(async () => { vi.advanceTimersByTime(700); });
    expect(screen.queryByTestId('art:village')).toBeNull();
    expect(scene.ref).toBe('art:title');
  });

  it('closes a film only when the picture that replaces it is drawn', async () => {
    tv();
    await playFilm();
    await show('art:title', 'show', 'c1');
    expect(seen()).toBe('film');
    await draw('art:title');
    expect(seen()).toBe('art:title');
  });

  it('leaves a film alone that was opened while the picture was loading', async () => {
    tv();
    await show('art:title');
    await playFilm();
    await draw('art:title');
    expect(seen()).toBe('film');
  });

  it('answers at once when it is up already, and closes what covers it', async () => {
    const applied = vi.fn();
    tv();
    getActionBus().subscribe('display:applied', applied);
    await show('art:village', 'show', 'c1'); await draw('art:village');
    await playFilm();
    await show('art:village', 'show', 'c2');
    expect(applied.mock.calls.map(([p]) => p.commandId)).toEqual(['c1', 'c2']);
    expect(seen()).toBe('art:village');
  });

  it('has no music when another room has the sound, a reload included', async () => {
    tv();
    await emit('display:content', { id: 'art:village', stay: 'show', silent: true });
    const props = () => JSON.parse(sessionStorage.getItem('screen.backdrop')).preset;
    expect(props()).toEqual({ music: null, silent: true });
    await emit('display:content', { id: 'art:village', stay: 'show' }); // now this room has it
    expect(props()).toEqual({ music: { queue: 'x' } });
  });

  it('comes back after a reload of the page, without the server', async () => {
    tv();
    await show('art:village');
    cleanup();
    api.mockRejectedValue(new Error('offline'));
    tv();
    expect(seen()).toBe('art:village');
  });

  it('stays for a Back from the phone, and goes for Home and for Back at the TV', async () => {
    tv();
    await show('art:village'); await draw('art:village');
    act(() => { deliverPress(getActionBus(), { action: 'escape', payload: { remote: true } }, { __remoteSynthetic: true }); });
    expect(seen()).toBe('art:village');
    await emit('escape', {});
    expect(seen()).toBe('menu');
    await show('art:village'); await draw('art:village');
    await playFilm();
    await emit('home', {});
    await vi.waitFor(() => expect(seen()).toBe('menu'));
    expect(overlay.hasBackdrop).toBe(false);
    cleanup();
    tv();
    expect(seen()).toBe('menu');
  });

  it('says it could not when the picture is not there, and keeps the last one', async () => {
    const refused = vi.fn();
    tv();
    getActionBus().subscribe('command-handler-error', refused);
    await show('art:village'); await draw('art:village');
    api.mockRejectedValue(new Error('gone'));
    await show('art:nothing', 'show', 'c9');
    expect(refused).toHaveBeenCalledWith(expect.objectContaining({ commandId: 'c9', code: 'DISPLAY_FAILED' }));
    expect(seen()).toBe('art:village');
  });
});
