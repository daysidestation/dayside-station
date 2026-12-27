// A session handed over paused, whose first load stalls: recovery reloads the same element in place. The handover
// must still end where it was, paused. It used to play, from 0:00.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VideoPlayer } from './VideoPlayer.jsx';

vi.mock('../lib/crtShaderSource.js', () => ({ loadCrtGeomSource: vi.fn().mockResolvedValue('shader') }));
vi.mock('../lib/crtRenderer.js', () => ({ createCrtRenderer: vi.fn(() => ({ supported: false, start: vi.fn(), destroy: vi.fn() })), CRT_GEOM_PRESET: {}, DEFAULT_PRE_FILTER: {} }));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); disconnect = vi.fn(); });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const media = { id: 'files:film', assetId: 'files:film', contentId: 'files:film', title: 'Film', mediaType: 'video', mediaUrl: '/film.mp4', queueLength: 1 };

function mount(autoplay) {
  const operation = { operationId: 'handover', expectedContentId: 'files:film', targetSeconds: 312, autoplay };
  let access; let token;
  const metrics = vi.fn();
  // One object for the whole mount, as the Player gives it.
  const diagnostics = { remountClass: 'owner-operation', rendererOperation: operation, wasPaused: !autoplay };
  const bridge = { onRegisterMediaAccess: value => { if (value.getMediaEl) access = value; }, onPlaybackMetrics: metrics, remountDiagnostics: diagnostics };
  const { container } = render(<VideoPlayer media={media} advance={() => {}} clear={() => {}} resilienceBridge={bridge}
    onMediaRef={(_node, ownership) => { if (ownership?.rendererToken) token = ownership.rendererToken; }} />);
  const video = container.querySelector('video');
  const native = { currentTime: 0, readyState: 1, duration: 5400 };
  for (const key of Object.keys(native)) {
    Object.defineProperty(video, key, { configurable: true, get: () => native[key], set: value => { native[key] = value; } });
  }
  video.play = vi.fn().mockResolvedValue();
  // Loading again forgets the position, as a browser does once it has the first load's metadata.
  video.load = vi.fn(() => { native.currentTime = 0; native.readyState = 0; });
  const fire = type => act(() => { video.dispatchEvent(new Event(type)); });
  return { video, native, fire, metrics, get access() { return access; }, get token() { return token; } };
}

it.each([[false, 0], [true, 1]])('a handover that stalls before it is placed is placed after the reload (autoplay %s)', (autoplay, reloadPlays) => {
  const player = mount(autoplay);
  act(() => { player.access.beginMountedPlaybackOperation(player.token); });
  expect(player.native.currentTime).toBe(312);
  // The seek never finishes, and recovery reloads in place.
  act(() => { player.access.hardReset({ seekToSeconds: 0 }); });
  expect(player.video.load).toHaveBeenCalledTimes(1);
  expect(player.video.play).toHaveBeenCalledTimes(reloadPlays);
  player.native.readyState = 1;
  player.fire('loadedmetadata');
  expect(player.native.currentTime).toBe(312);
  player.fire('seeking');
  player.fire('seeked');
  expect(player.video.play.mock.calls.length > reloadPlays).toBe(autoplay);
});

it('a reload after the handover ended is an ordinary reload', () => {
  const player = mount(false);
  act(() => { player.access.beginMountedPlaybackOperation(player.token); });
  player.fire('seeking');
  player.fire('seeked');
  expect(player.video.play).not.toHaveBeenCalled();
  act(() => { player.access.hardReset({ seekToSeconds: 400 }); });
  expect(player.video.play).toHaveBeenCalledTimes(1);
});
