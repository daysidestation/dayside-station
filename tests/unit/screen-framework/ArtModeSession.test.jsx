import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, cleanup } from '@testing-library/react';

vi.mock('../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn(), DaysideMediaPath: (value) => value }));
vi.mock('../../../frontend/src/lib/logging/singleton.js', () => ({ getChildLogger: () => ({ info() {}, warn() {}, debug() {}, error() {} }) }));
vi.mock('../../../frontend/src/hooks/useWebSocket.js', () => ({ useWebSocketSubscription() {} }));
import { DaysideAPI } from '../../../frontend/src/lib/api.mjs';
import ArtMode from '../../../frontend/src/composition/screens/widgets/ArtMode.jsx';
import { getActionBus } from '../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { createRegistrySessionSource, getPlayerSessionRegistry } from '../../../__capabilities/playback/browser/sessions.mjs';
import { moveScreenPlayback } from '../../../__app_modules/media/media-library/browser/cast/screenMove.js';
import { validateSessionSnapshot } from '../../../shared/contracts/media/shapes.mjs';

const songs = [
  { contentId: 'plex:101', title: 'First carol', artist: 'Choir', mediaUrl: 'one.wav', thumbnail: '/one.jpg' },
  { contentId: 'plex:102', title: 'Second carol', artist: 'Choir', mediaUrl: 'two.wav' },
];
const source = () => createRegistrySessionSource({ registry: getPlayerSessionRegistry(), ownerId: 'hall-tv' });
const scene = (props = { music: { queue: 'carols' } }) => <ArtMode placard={false} measureText={() => 50} {...props} />;

describe('ArtMode music on the device session', () => {
  let played;
  beforeEach(() => {
    const paused = new WeakMap();
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(function () { return paused.get(this) ?? true; });
    played = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function () { paused.set(this, false); this.dispatchEvent(new Event('play')); return Promise.resolve(); });
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function () { paused.set(this, true); });
    DaysideAPI.mockImplementation(async (url) => (url.includes('/queue/') ? { items: songs } : { mode: 'neutral', panels: [] }));
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('publishes the song as a valid session, follows the next one, and goes idle with the scene', async () => {
    const session = source();
    const onChange = vi.fn();
    session.subscribe({ onChange });
    const view = render(scene());
    await waitFor(() => expect(session.getSnapshot().currentItem?.contentId).toBe('plex:101'));
    const first = session.getSnapshot();
    expect(validateSessionSnapshot(first)).toEqual(expect.objectContaining({ valid: true }));
    expect(first).toMatchObject({ state: 'playing', currentItem: { title: 'First carol', format: 'audio', thumbnail: '/one.jpg' }, meta: { ownerId: 'hall-tv', background: true } });
    onChange.mockClear();
    fireEvent.ended(screen.getByTestId('artmode-music'));
    await waitFor(() => expect(session.getSnapshot().currentItem?.contentId).toBe('plex:102'));
    expect(onChange).toHaveBeenCalled();
    view.unmount();
    expect(session.getSnapshot()).toMatchObject({ state: 'idle', currentItem: null });
  });

  it('moves to another device with the songs that follow, and stops here only once it plays there', async () => {
    const session = source();
    render(scene());
    await waitFor(() => expect(session.getSnapshot().state).toBe('playing'));
    const off = getActionBus().subscribe('media:playback-applied', () => {});
    const store = { getEntry: () => ({ snapshot: session.getSnapshot(), receivedAt: Date.now() }) };
    const adopt = vi.fn(async () => ({ status: 'uncertain', reason: 'not-playing-here' }));
    const http = vi.fn(async () => {
      await act(async () => { getActionBus().emit('media:playback', { command: 'stop', commandId: 'claim' }); });
      return { ok: true };
    });
    const move = () => moveScreenPlayback({ sourceId: 'hall-tv', destinationId: 'local', fleetStore: store, http, destination: { adopt } });
    expect(await move()).toMatchObject({ ok: false });
    expect([session.getSnapshot().state, http.mock.calls.length]).toEqual(['playing', 0]);
    adopt.mockResolvedValue({ status: 'adopted' });
    expect(await move()).toMatchObject({ ok: true, title: 'First carol' });
    const { snapshot } = adopt.mock.lastCall[0];
    expect(validateSessionSnapshot(snapshot)).toEqual(expect.objectContaining({ valid: true }));
    expect(snapshot.queue.items.map((item) => item.contentId)).toEqual(['plex:101', 'plex:102']);
    expect(session.getSnapshot()).toMatchObject({ state: 'idle', currentItem: null });
    off?.();
  });

  it('is never held as an owned queue: nothing to put back or restore', async () => {
    const session = source();
    render(scene());
    await waitFor(() => expect(session.getSnapshot().state).toBe('playing'));
    expect(session.getBareSnapshot().currentItem).toBeNull();
    expect(session.capture().snapshot.currentItem).toBeNull();
  });

  it('says paused, and answers the remote by what happened', async () => {
    const session = source();
    const answers = [];
    const off = getActionBus().subscribe('media:playback-applied', (answer) => answers.push(answer));
    render(scene());
    await waitFor(() => expect(session.getSnapshot().state).toBe('playing'));
    await act(async () => { getActionBus().emit('media:playback', { command: 'pause', commandId: 'c1' }); });
    expect(session.getSnapshot().state).toBe('paused');
    played.mockImplementationOnce(() => Promise.reject(new Error('blocked')));
    await act(async () => { getActionBus().emit('media:playback', { command: 'play', commandId: 'c2' }); });
    await act(async () => { getActionBus().emit('media:playback', { command: 'skipNext', commandId: 'c3' }); });
    await waitFor(() => expect(session.getSnapshot().currentItem.contentId).toBe('plex:102'));
    expect(answers).toEqual([
      { command: 'pause', commandId: 'c1', ok: true },
      { command: 'play', commandId: 'c2', ok: false, code: 'PLAYBACK_OWNER_ERROR', error: 'blocked' },
      { command: 'skipNext', commandId: 'c3', ok: true },
    ]);
    off?.();
  });

  it('seeks and stops the song on request, and Play starts it again', async () => {
    const session = source(), answers = [];
    const off = getActionBus().subscribe('media:playback-applied', (answer) => answers.push(answer));
    render(scene());
    await waitFor(() => expect(session.getSnapshot().state).toBe('playing'));
    const audio = screen.getByTestId('artmode-music');
    const send = (command, value) => act(async () => { getActionBus().emit('media:playback', { command, value, commandId: command }); });
    await send('seek-abs', 40);
    expect(audio.currentTime).toBe(40);
    await send('seek-rel', -15);
    expect(audio.currentTime).toBe(25);
    await send('stop');
    expect([audio.currentTime, session.getSnapshot().state, session.getSnapshot().currentItem]).toEqual([0, 'idle', null]);
    await send('play');
    expect(session.getSnapshot().state).toBe('playing');
    expect(answers.map(({ command, ok }) => [command, ok])).toEqual([['seek-abs', true], ['seek-rel', true], ['stop', true], ['play', true]]);
    off?.();
  });

  it('under something else it makes no sound, answers nothing and says nothing, and starts again when uncovered', async () => {
    const session = source(), answered = vi.fn();
    const off = getActionBus().subscribe('media:playback-applied', answered);
    const props = { music: { queue: 'carols' } };
    const view = render(scene({ ...props, covered: true }));
    await act(async () => { getActionBus().emit('media:playback', { command: 'pause', commandId: 'c1' }); });
    expect(session.getSnapshot().state).toBe('idle');
    expect([answered.mock.calls.length, played.mock.calls.length]).toEqual([0, 0]);
    view.rerender(scene(props));
    await waitFor(() => expect(session.getSnapshot().state).toBe('playing'));
    view.rerender(scene({ ...props, covered: true }));
    await waitFor(() => expect(session.getSnapshot().state).toBe('idle'));
    off?.();
  });

  it('a picture with no music reports no playback and answers no transport', async () => {
    const answered = vi.fn();
    const off = getActionBus().subscribe('media:playback-applied', answered);
    render(scene({ collection: 'classic' }));
    await act(async () => { getActionBus().emit('media:playback', { command: 'pause', commandId: 'c1' }); });
    expect(source().getSnapshot().state).toBe('idle');
    expect(answered).not.toHaveBeenCalled();
    off?.();
  });
});
