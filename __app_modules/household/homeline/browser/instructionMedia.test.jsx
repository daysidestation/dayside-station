// @vitest-environment jsdom
import { act, renderHook, cleanup } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { useInstructionMedia } from './instructionMedia.mjs';

vi.mock('../../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => ({ child: () => ({ info() {}, warn() {}, debug() {} }) }),
}));

function source(kind) {
  const track = { kind, readyState: 'live', stop: vi.fn(() => { track.readyState = 'ended'; }) };
  return { getTracks: () => [track], getVideoTracks: () => kind === 'video' ? [track] : [] };
}
async function call(accepted = {}) {
  const mic = source('audio'), screen = source('video');
  const devices = { getDisplayMedia: vi.fn(async () => screen), getUserMedia: vi.fn(async () => mic) };
  vi.stubGlobal('navigator', { mediaDevices: devices });
  const transceivers = [];
  let pc;
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('RTCPeerConnection', class {
    constructor() { pc = this; }
    addTransceiver(kind) {
      const sender = { replaceTrack: vi.fn(async track => { sender.track = track; }) };
      transceivers.push({ sender, receiver: { track: { kind } } });
    }
    getTransceivers() { return transceivers; }
    createOffer() { return { type: 'offer', sdp: 'example' }; }
    setLocalDescription() {}
    close() {}
  });
  const socket = { readyState: 1, send: vi.fn(), close: vi.fn() };
  const session = { token: 'lesson', open: () => socket };
  const hook = renderHook(options => useInstructionMedia({ session, grants: true, target: 'overlay', ...options }));
  const frame = value => act(async () => socket.onmessage({ data: JSON.stringify(value) }));
  act(() => socket.onopen());
  await frame({ type: 'ready', role: 'instructor' });
  act(() => hook.result.current.invite());
  await frame({ type: 'ringing', callId: 'one' });
  await frame({ type: 'accepted', callId: 'one', overlay: true, directions: ['sendrecv', 'sendrecv', 'sendrecv'], ...accepted });
  act(() => { pc.connectionState = 'connected'; pc.onconnectionstatechange(); });
  return { ...hook, mic, screen, devices, socket, frame, transceivers };
}
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('capture refusal leaves voice intact', async () => {
  const { result, devices, mic, rerender, transceivers } = await call();
  expect(devices.getUserMedia).not.toHaveBeenCalled();
  expect(devices.getDisplayMedia).not.toHaveBeenCalled();
  await act(() => result.current.voice());
  devices.getDisplayMedia.mockRejectedValueOnce(new DOMException('Cancelled', 'NotAllowedError'));
  await act(() => result.current.share());
  expect(result.current.state).toMatchObject({ voice: true, screen: false });
  expect(devices.getDisplayMedia).toHaveBeenCalledTimes(1);
  expect(transceivers[0].sender.track).toBe(mic.getTracks()[0]);
  rerender({ grants: false });
  expect(mic.getTracks()[0].stop).toHaveBeenCalled();
  expect(result.current.state.tracks).toHaveLength(0);
});

it('stops screen sharing independently of microphone and camera, then releases all devices on leave', async () => {
  const { result, mic, devices, screen, transceivers } = await call();
  const camera = source('video');
  await act(() => result.current.voice());
  devices.getUserMedia.mockResolvedValueOnce(camera);
  await act(() => result.current.camera());
  await act(() => result.current.share());
  expect(result.current.state.tracks).toHaveLength(3);
  expect(devices.getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
  expect(transceivers.map(item => item.sender.track)).toEqual([mic, camera, screen].map(item => item.getTracks()[0]));
  act(() => screen.getTracks()[0].onended());
  expect(result.current.state).toMatchObject({ camera: true, voice: true, screen: false });
  expect(transceivers[2].sender.track).toBeNull();
  act(() => result.current.leave());
  expect(result.current.state.tracks).toEqual([]);
  for (const stream of [mic, camera, screen]) expect(stream.getTracks()[0].readyState).toBe('ended');
});

it.each(['revoke', 'leave', 'cancel', 'pagehide', 'unmount', 'disconnect'])('releases a late screen choice after %s', async reason => {
  const { result, screen, devices, rerender, unmount, socket, transceivers } = await call();
  const choice = Promise.withResolvers();
  devices.getDisplayMedia.mockReturnValueOnce(choice.promise);
  let capture;
  act(() => { capture = result.current.share(); });
  expect(result.current.state.pending.screen).toBe(true);
  if (reason === 'revoke') rerender({ grants: false });
  if (reason === 'leave') act(() => result.current.leave());
  if (reason === 'cancel') act(() => result.current.stopShare());
  if (reason === 'pagehide') act(() => window.dispatchEvent(new Event('pagehide')));
  if (reason === 'unmount') unmount();
  if (reason === 'disconnect') act(() => socket.onclose());
  await act(async () => { choice.resolve(screen); await capture; });
  expect(screen.getTracks()[0].stop).toHaveBeenCalledTimes(1);
  expect(transceivers[2].sender.replaceTrack).not.toHaveBeenCalled();
});

it.each([{ overlay: false, directions: ['sendrecv'] }, { directions: ['sendrecv', 'recvonly', 'recvonly'] }])('retains narration when overlay or local video is unavailable %j', async acceptance => {
  const { result, devices } = await call(acceptance);
  await act(() => result.current.voice());
  await act(() => result.current.camera());
  await act(() => result.current.share());
  expect(result.current.state).toMatchObject({ voice: true, screen: false, camera: false });
  expect(devices.getDisplayMedia).not.toHaveBeenCalled();
  expect(devices.getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: true, video: false });
});

it('stops established tracks and ignores late media permission after a signaling timeout', async () => {
  vi.useFakeTimers();
  const { result, devices, mic, socket } = await call();
  const choice = Promise.withResolvers();
  const camera = source('video');
  await act(() => result.current.voice());
  devices.getUserMedia.mockReturnValueOnce(choice.promise);
  let capture;
  act(() => { capture = result.current.camera(); });
  act(() => vi.advanceTimersByTime(8000));
  expect(mic.getTracks()[0].readyState).toBe('ended');
  expect(socket.close).toHaveBeenCalled();
  await act(async () => { choice.resolve(camera); await capture; });
  expect(camera.getTracks()[0].readyState).toBe('ended');
  expect(result.current.state.tracks).toHaveLength(0);
});

it('withdraws only the affected devices when a protected clip or incompatible display appears', async () => {
  const { result, devices, rerender, screen, mic } = await call();
  const camera = source('video');
  await act(() => result.current.voice());
  devices.getUserMedia.mockResolvedValueOnce(camera);
  await act(() => result.current.camera());
  await act(() => result.current.share());
  rerender({ canShare: false });
  expect(result.current.state).toMatchObject({ voice: true, camera: true, screen: false });
  expect(screen.getTracks()[0].readyState).toBe('ended');
  await act(() => result.current.share());
  expect(devices.getDisplayMedia).toHaveBeenCalledTimes(1);
  rerender({ target: 'voice' });
  expect(result.current.state).toMatchObject({ phase: 'connected', voice: true, camera: false, screen: false });
  expect(camera.getTracks()[0].readyState).toBe('ended');
  expect(mic.getTracks()[0].readyState).toBe('live');
});

it('offers only the authorized audio channel and never requests a forbidden source', async () => {
  const { result, transceivers, devices } = await call({ directions: ['sendrecv'] });
  expect(transceivers).toHaveLength(1);
  await act(() => result.current.camera());
  await act(() => result.current.share());
  expect(devices.getUserMedia).not.toHaveBeenCalled();
  expect(devices.getDisplayMedia).not.toHaveBeenCalled();
  await act(() => result.current.voice());
  expect(result.current.state.voice).toBe(true);
});

it('cannot enable a microphone when only receiving voice is authorized', async () => {
  const { devices, result } = await call({ directions: ['recvonly'] });
  expect(result.current.state.microphone).toBe(false);
  await act(() => result.current.voice());
  expect(devices.getUserMedia).not.toHaveBeenCalled();
});
