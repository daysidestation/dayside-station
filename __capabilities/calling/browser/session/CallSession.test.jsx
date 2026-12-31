// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import bus from '../../../../frontend/src/services/WebSocketService.js';
import { CallMediaElements, CallSession, OpenPageCalls, useCall, useCallStage, useCallReport, useSpeaking } from '../session.mjs';

const line = vi.hoisted(() => ({ hangUp: vi.fn(), live: true, pcRef: { current: null } }));
vi.mock('../useCallLine.js', () => ({ useCallLine: options => { line.options = options; return line; } }));
const opened = vi.hoisted(() => vi.fn(() => ({ voice: 'voice', camera: 'camera', problem: null })));
vi.mock('./useScreenCapture.jsx', () => ({ useScreenCapture: opened }));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({
  default: { sendEphemeral: vi.fn(() => true), subscribe: vi.fn(() => vi.fn()), onStatusChange: vi.fn(() => vi.fn()) },
}));

const lease = { callId: 'one', topic: 'call', tvPeerId: 'tv', tvCredential: 'key', detail: { answer: 'ring' } };
let call;
function Reader() {
  call = useCall();
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  sessionStorage.clear();
  line.pcRef.current = null;
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('enters a drop-in immediately and hangs up exactly once across leave and unmount', () => {
  const done = vi.fn();
  const view = render(<CallSession lease={{ ...lease, detail: { answer: 'drop-in' } }} onDone={done}><Reader /></CallSession>);
  expect(call.answered).toBe(true);
  expect(line.options.session).toMatchObject({ peerId: 'tv', credential: 'key' });
  act(() => { call.leave(); call.leave(); });
  view.unmount();
  expect(line.hangUp).toHaveBeenCalledOnce();
  expect(done).toHaveBeenCalledOnce();
});

it('waits for an answer, remembers it only for that lease, and refuses without opening media', () => {
  const visit = given => render(<CallSession lease={given}><Reader /></CallSession>);
  const view = visit(lease);
  expect(call.answered).toBe(false);
  act(() => call.answer());
  expect(call.answered).toBe(true);
  view.unmount();
  const back = visit(lease);
  expect(call.answered).toBe(true);
  back.unmount();
  visit({ ...lease, callId: 'other' });
  expect(call.answered).toBe(false);
  act(() => call.refuse());
  expect(line.hangUp).toHaveBeenLastCalledWith('declined');
});

it('keeps stage and report readers still during speech and holds for a second', () => {
  let level = 0.3;
  const receiver = { track: { kind: 'audio' }, getSynchronizationSources: vi.fn(() => [{ audioLevel: level }]) };
  line.pcRef.current = { getReceivers: () => [receiver] };
  const stage = vi.fn(), report = vi.fn();
  function Stage() { stage(useCallStage()); return null; }
  function Report() { report(useCallReport()); return null; }
  function Speech() { return useSpeaking() ? 'speaking' : 'quiet'; }
  const view = render(<CallSession lease={lease}><Stage /><Report /><Speech /></CallSession>);
  act(() => vi.advanceTimersByTime(200));
  expect(receiver.getSynchronizationSources).toHaveBeenCalledOnce();
  expect(view.container.textContent).toBe('speaking');
  level = 0;
  act(() => vi.advanceTimersByTime(999));
  expect(view.container.textContent).toBe('speaking');
  act(() => vi.advanceTimersByTime(1));
  expect(view.container.textContent).toBe('quiet');
  expect(stage).toHaveBeenCalledOnce();
  expect(report).toHaveBeenCalledOnce();
});

it('rejoins on load, waits for a lesson answer before joining, and ignores late rings', async () => {
  DaysideAPI.mockResolvedValueOnce(null).mockResolvedValueOnce(lease);
  let ring, joined;
  await act(async () => {
    render(<OpenPageCalls kind="lesson" deviceId="room" renderRing={props => { ring = props; }}
      renderCall={props => { joined = props; }}>page</OpenPageCalls>);
  });
  expect(DaysideAPI.mock.calls[0][1]).toEqual({ kind: 'lesson', rejoin: true });
  const receive = bus.subscribe.mock.calls[0][1];
  const message = { type: 'lesson-call', callId: 'one', answer: 'ring' };
  act(() => receive(message));
  expect(DaysideAPI).toHaveBeenCalledOnce();
  await act(async () => ring.answer());
  expect(joined.lease).toBe(lease);
  act(() => joined.clear());
  act(() => receive(message));
  expect(DaysideAPI).toHaveBeenCalledTimes(2);
});

it('resumes a caller without a second call and preserves the departure credential on reload', async () => {
  const calls = { resumed: { ...lease, credential: 'caller-key' }, start: vi.fn(), ring: vi.fn(),
    leaving: vi.fn(async () => {}), end: vi.fn() };
  const done = vi.fn();
  render(<CallSession end="caller" place={{ id: 'screen' }} calls={calls} onDone={done}><Reader /></CallSession>);
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(call.answered).toBe(true);
  expect(line.options.role).toBe('phone');
  expect(calls.start).not.toHaveBeenCalled();
  expect(calls.ring).not.toHaveBeenCalled();
  act(() => { window.dispatchEvent(new Event('pagehide')); });
  expect(calls.leaving).toHaveBeenCalledWith({ callId: lease.callId, credential: 'caller-key' });
  expect(calls.end).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
});

it('starts a resumed caller without acquiring or sending tracks even when new calls start with video', async () => {
  const track = { kind: 'audio', stop: vi.fn() };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  const getUserMedia = vi.fn(async ({ audio }) => audio ? stream : { getVideoTracks: () => [], getTracks: () => [] });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  const calls = { resumed: lease, end: vi.fn(async () => {}) };
  render(<CallSession end="caller" place={{ id: 'screen' }} calls={calls} camera onDone={vi.fn()}><Reader /></CallSession>);
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(call.muted).toBe(true);
  expect(line.options).toMatchObject({ audio: null, video: null });
  await act(async () => call.switchMicrophone());
  expect(line.options).toMatchObject({ audio: track, video: null });
  expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: true });
  act(() => call.switchMicrophone());
  expect(line.options.audio).toBeNull();
});

it('keeps an optimistic stage stable across report changes', () => {
  const stage = vi.fn();
  let change;
  function Stage() { const value = useCallStage(); change = value.change; stage(value); return null; }
  const given = { ...lease, stage: { lead: 'called', item: { opening: 'book' } } };
  render(<CallSession lease={given}><Stage /></CallSession>);
  act(() => { change({ do: 'place', opening: 'book', place: { page: 4 } }); });
  expect(stage).toHaveBeenCalledTimes(2);
  const receive = bus.subscribe.mock.calls[0][1];
  act(() => receive({ ...lease, type: 'report', payload: { number: 1 } }));
  expect(stage).toHaveBeenCalledTimes(2);
});

it('closes silently after the remote end has hung up', () => {
  const done = vi.fn();
  const view = render(<CallSession lease={lease} onDone={done}><Reader /></CallSession>);
  act(() => line.options.onEnd('closed'));
  view.unmount();
  expect(done).toHaveBeenCalledOnce();
  expect(line.hangUp).not.toHaveBeenCalled();
});

it('does not start screen capture or send a track before answering', () => {
  const start = vi.fn();
  function Capture() { React.useEffect(() => { start(); }, []); return null; }
  const view = render(<CallSession lease={lease}>
    <Reader /><CallMediaElements><Capture /></CallMediaElements>
  </CallSession>);
  expect(start).not.toHaveBeenCalled();
  expect(view.container.querySelector('audio')).toBeNull();
  expect(opened).not.toHaveBeenCalled();
  expect(line.options.video).toBeNull();
  act(() => call.answer());
  expect(start).toHaveBeenCalledOnce();
  expect(line.options.video).toBe('camera');
  expect(view.container.querySelector('audio')).not.toBeNull();
});

it('keeps a supplied lease through Strict Mode setup and hangs up once on actual unmount', () => {
  const view = render(<React.StrictMode><CallSession lease={lease}><Reader /></CallSession></React.StrictMode>);
  expect(line.hangUp).not.toHaveBeenCalled();
  expect(call.session.callId).toBe('one');
  view.unmount();
  expect(line.hangUp).toHaveBeenCalledOnce();
});

async function ringLesson() {
  const renderCall = vi.fn(() => null);
  let shown;
  await act(async () => {
    render(<OpenPageCalls kind="lesson" deviceId="room" renderCall={renderCall}
      renderRing={props => { shown = props; return null; }} />);
  });
  const receive = bus.subscribe.mock.calls[0][1];
  act(() => receive({ type: 'lesson-call', callId: 'one', answer: 'ring' }));
  return { shown, renderCall };
}

it('answers only the displayed ring, even if a different lease is returned', async () => {
  DaysideAPI.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...lease, callId: 'two' });
  const { shown, renderCall } = await ringLesson();
  await act(async () => shown.answer());
  expect(DaysideAPI.mock.calls[1][1]).toEqual({ kind: 'lesson', callId: 'one' });
  expect(renderCall).not.toHaveBeenCalled();
});

it('declines only the displayed ring', async () => {
  DaysideAPI.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
  const { shown } = await ringLesson();
  await act(async () => shown.refuse());
  expect(DaysideAPI.mock.calls[1][1]).toEqual({ kind: 'lesson', callId: 'one', decline: true });
});

it('honors a single answer while the initial rejoin is still pending', async () => {
  let finish;
  DaysideAPI.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(lease);
  const { shown, renderCall } = await ringLesson();
  act(() => { shown.answer(); });
  expect(DaysideAPI).toHaveBeenCalledOnce();
  await act(async () => finish(null));
  expect(DaysideAPI.mock.calls[1]?.[1]).toEqual({ kind: 'lesson', callId: 'one' });
  expect(renderCall).toHaveBeenCalledOnce();
});

it.each(['visit', 'lesson'])('does not rotate %s credentials twice during Strict Mode setup', async kind => {
  DaysideAPI.mockResolvedValue(lease);
  await act(async () => {
    render(<React.StrictMode>
      {kind === 'visit' ? <CallSession deviceId="screen"><Reader /></CallSession>
        : <OpenPageCalls kind="lesson" deviceId="room" renderCall={() => null} />}
    </React.StrictMode>);
  });
  expect(DaysideAPI).toHaveBeenCalledOnce();
});

it('keeps a lesson page mounted as it learns that a ring became a call and the call ended', async () => {
  DaysideAPI.mockResolvedValueOnce(null).mockResolvedValueOnce(lease);
  let joined, view;
  await act(async () => {
    view = render(<OpenPageCalls kind="lesson" deviceId="room" renderCall={props => { joined = props; return null; }}
      renderRing={({ answer }) => <button onClick={answer}>Answer</button>}>
      {({ active, ringing }) => <main>{active ? 'active' : ringing ? 'ringing' : 'idle'}</main>}
    </OpenPageCalls>);
  });
  const page = view.container.querySelector('main');
  expect(page?.textContent).toBe('idle');
  const receive = bus.subscribe.mock.calls[0][1];
  act(() => receive({ type: 'lesson-call', callId: 'one', answer: 'ring' }));
  expect(page.textContent).toBe('ringing');
  await act(async () => view.getByRole('button').click());
  expect(page.textContent).toBe('active');
  act(() => joined.clear());
  expect(page.textContent).toBe('idle');
  expect(view.container.querySelector('main')).toBe(page);
});

it('opens what the page captures only once someone answered, and mutes it for this call across a reload', () => {
  const capture = vi.fn(() => ({ voice: 'room', problem: null }));
  const visit = () => render(<CallSession lease={lease} useCapture={capture}><Reader /></CallSession>);
  const view = visit();
  expect(capture).not.toHaveBeenCalled();
  expect(line.options).toMatchObject({ audio: null, video: null });
  act(() => call.answer());
  expect(line.options).toMatchObject({ audio: 'room', video: null });
  act(() => call.setMicOn(false));
  expect(line.options.audio).toBeNull();
  view.unmount();
  visit();
  expect(call.micOn).toBe(false);
  expect(line.options.audio).toBeNull();
  expect(opened).not.toHaveBeenCalled();
});
