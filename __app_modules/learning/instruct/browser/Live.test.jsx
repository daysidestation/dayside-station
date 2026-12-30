import { useEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { Live } from './Live.jsx';

function fixture() {
  const sockets = [];
  const provider = { open: vi.fn(() => ({})), close: vi.fn(), Lesson: () => <p>Private exercise</p> };
  // Stands in for the call: the microphone track lives as long as the hook stays mounted.
  const track = { stop: vi.fn() };
  const calls = { opened: [], track };
  const idle = { phase: 'connected', role: 'instructor', pending: {}, remote: {}, voice: true, microphone: true };
  const api = {
    useInstructionMedia({ session: { token } }) {
      useEffect(() => { calls.opened.push(token); return () => track.stop(); }, [token]);
      return { state: idle };
    },
    activities: new Map([['piano.exercise', provider]]),
    lessonSocket() {
      const socket = { readyState: 1, frames: [],
        close() { this.readyState = 3; },
        send(message) { this.frames.push(JSON.parse(message)); },
        receive(frame) { act(() => this.onmessage({ data: JSON.stringify(frame) })); },
        disconnect(code) { act(() => this.onclose({ code })); },
      };
      sockets.push(socket);
      return socket;
    },
  };
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={['/instruct?view=live&lesson=session']}><Live api={api} /></MemoryRouter>);
  sockets[0].onopen();
  return { sockets, provider, calls };
}

const snapshot = { type: 'snapshot', sessionId: 'session', title: 'Class', state: 'active', revision: 3,
  participantId: 'sam', mode: 'supervised', name: 'Sam', provider: 'piano.exercise', slotId: 'scale',
  activity: {}, started: true, canDirect: true, control: 'available' };
const click = label => fireEvent.click(screen.getByRole('button', { name: label }));
const advance = ms => act(() => vi.advanceTimersByTime(ms));

it.each([
  ['Finish', 'direct', false],
  ['Check receipt', 'refresh', true],
])('does not renew released direction while %s completion is in transit', (label, type, pending) => {
  vi.useFakeTimers();
  try {
    const { sockets: [socket] } = fixture();
    socket.receive(snapshot);
    click('Take control');
    socket.receive({ ...snapshot, control: 'mine', pending });
    socket.receive({ type: 'acquire', status: 'accepted', generation: 'lease' });
    advance(9955);
    click(label);
    expect(socket.frames.at(-1)).toMatchObject({ type, generation: 'lease', ...(pending ? {} : { action: 'finish' }) });
    const sent = socket.frames.length;
    advance(120);
    expect(socket.frames).toHaveLength(sent);
    socket.receive({ ...snapshot, revision: 4, state: 'completed' });
    socket.receive({ type, status: 'accepted' });
    advance(10000);
    expect(socket.frames.at(-1)).toEqual({ type: 'refresh', sessionId: 'session' });
    expect(screen.getByText(/Lesson finished/)).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it('resumes renewal after a nonfinal receipt check and times out a lost Finish reply', ({ onTestFinished }) => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const { sockets } = fixture();
  const [socket] = sockets;
  socket.receive(snapshot);
  click('Take control');
  socket.receive({ ...snapshot, control: 'mine', pending: true });
  socket.receive({ type: 'acquire', status: 'accepted', generation: 'lease' });
  click('Check receipt');
  socket.receive({ ...snapshot, control: 'mine', revision: 4 });
  socket.receive({ type: 'refresh', status: 'accepted' });
  advance(10000);
  expect(socket.frames.at(-1)).toMatchObject({ type: 'renew', generation: 'lease' });
  socket.receive({ type: 'renew', status: 'accepted' });
  click('Finish');
  expect(socket.frames.at(-1)).toMatchObject({ type: 'direct', action: 'finish' });
  // The connection stays lively: a frame lands every five seconds, so the
  // idle limit never trips. Only the unanswered Finish can retire the socket.
  for (let elapsed = 0; elapsed < 20000; elapsed += 5000) {
    advance(5000);
    socket.receive({ ...snapshot, control: 'mine', revision: 4 });
    expect(socket.readyState).toBe(1);
  }
  advance(5000);
  socket.receive({ ...snapshot, control: 'mine', revision: 4 });
  advance(5000);
  expect(socket.frames.at(-1)).toMatchObject({ type: 'direct', action: 'finish' });
  expect(socket.readyState).toBe(3);
  advance(1200);
  sockets[1].onopen();
  expect(sockets[1].frames).toEqual([{ type: 'observe', sessionId: 'session' }]);
});

it('keeps a call going and resyncs the lesson when a command meets a conflict', ({ onTestFinished }) => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const { sockets, calls } = fixture();
  const [socket] = sockets;
  const live = { ...snapshot, control: 'mine', media: 'ticket' };
  socket.receive({ ...snapshot, media: 'ticket' });
  click('Take control');
  socket.receive(live);
  socket.receive({ type: 'acquire', status: 'accepted', generation: 'lease' });
  expect(screen.getByText('Call connected')).toBeTruthy();
  click('Hold');
  expect(socket.frames.at(-1)).toMatchObject({ type: 'direct', action: 'hold', sequence: 1, revision: 3 });
  socket.receive({ type: 'direct', status: 'conflict' });
  expect(socket.readyState).toBe(1);
  expect(sockets).toHaveLength(1);
  expect(socket.frames.at(-1)).toEqual({ type: 'refresh', sessionId: 'session' });
  expect(screen.getByRole('alert').textContent).toMatch(/nothing happened/);
  expect(screen.getByText('Call connected')).toBeTruthy();
  socket.receive({ ...live, revision: 4 });
  click('Hold');
  expect(socket.frames.at(-1)).toMatchObject({ type: 'direct', action: 'hold', sequence: 1, revision: 4 });
  socket.receive({ type: 'direct', status: 'accepted' });
  expect(sockets).toHaveLength(1);
  expect(calls.opened).toEqual(['ticket']);
  expect(calls.track.stop).not.toHaveBeenCalled();
});

it('keeps the call mounted while the lesson reconnects and ends it when the lesson finishes', ({ onTestFinished }) => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const { sockets, calls } = fixture();
  sockets[0].receive({ ...snapshot, media: 'ticket' });
  sockets[0].disconnect(1011);
  expect(screen.getByText('Reconnecting…')).toBeTruthy();
  expect(screen.getByText('Call connected')).toBeTruthy();
  advance(1200);
  sockets[1].onopen();
  sockets[1].receive({ ...snapshot, media: 'ticket' });
  expect(calls.track.stop).not.toHaveBeenCalled();
  expect(calls.opened).toEqual(['ticket']);
  sockets[1].receive({ ...snapshot, revision: 4, state: 'completed' });
  expect(calls.track.stop).toHaveBeenCalledOnce();
});

it('ends the call when the lesson is closed for lost access', () => {
  const { sockets, calls } = fixture();
  sockets[0].receive({ ...snapshot, media: 'ticket' });
  sockets[0].disconnect(1008);
  expect(calls.track.stop).toHaveBeenCalledOnce();
  expect(screen.queryByText('Call connected')).toBeNull();
});

it('drops an unanswered command despite renewals and waits for fresh direction without replay', ({ onTestFinished }) => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const { sockets, provider } = fixture();
  const [first] = sockets;
  first.receive(snapshot);
  click('Take control');
  first.receive({ ...snapshot, control: 'mine' });
  first.receive({ type: 'acquire', status: 'accepted', generation: 'old' });
  click('Hold');
  expect(first.frames.at(-1)).toMatchObject({ type: 'direct', generation: 'old', action: 'hold' });
  for (let i = 0; i < 2; ++i) {
    advance(10000);
    expect(first.frames.at(-1)).toMatchObject({ type: 'renew', generation: 'old' });
    first.receive({ type: 'renew', status: 'accepted' });
  }
  advance(10000);
  expect(provider.close).toHaveBeenCalledOnce();
  expect(screen.queryByText('Private exercise')).toBeNull();
  advance(1200);
  const second = sockets[1];
  second.onopen();
  expect(second.frames).toEqual([{ type: 'observe', sessionId: 'session' }]);
  second.receive({ ...snapshot, revision: 4, state: 'paused' });
  first.receive({ ...snapshot, revision: 5, control: 'mine' });
  expect(screen.queryByText('Resume')).toBeNull();
  click('Take control');
  second.receive({ ...snapshot, revision: 4, state: 'paused', control: 'mine' });
  second.receive({ type: 'acquire', status: 'accepted', generation: 'new' });
  click('Resume');
  expect(second.frames.filter(f => f.type === 'direct')).toEqual([
    expect.objectContaining({ action: 'resume', revision: 4, sequence: 1, generation: 'new' }),
  ]);
});

it('bounds failed reconnects, allows a manual retry and offers a way back after the server closes the lesson', ({ onTestFinished }) => {
  vi.useFakeTimers();
  onTestFinished(() => vi.useRealTimers());
  const { sockets } = fixture();
  for (let n = 0; n < 4; ++n) {
    sockets.at(-1).disconnect(1011);
    advance(8000);
  }
  expect(sockets).toHaveLength(4);
  click('Reconnect');
  expect(sockets).toHaveLength(5);
  sockets.at(-1).disconnect(1008);
  advance(60000);
  expect(sockets).toHaveLength(5);
  expect(screen.getByRole('alert').textContent).toMatch(/Another screen may have taken over, or your access ended/);
  click('Reconnect');
  expect(sockets).toHaveLength(6);
  sockets.at(-1).onopen();
  sockets.at(-1).receive(snapshot);
  expect(screen.getByRole('button', { name: 'Take control' })).toBeTruthy();
});

it('shows only supported teaching moves and uses the current direction lease', () => {
  const { sockets: [socket] } = fixture();
  const teaching = { moves: ['demonstrate', 'clear'], turn: 'learner' };
  socket.receive({ ...snapshot, teaching });
  click('Take control');
  socket.receive({ ...snapshot, teaching, control: 'mine' });
  socket.receive({ type: 'acquire', status: 'accepted', generation: 'lease' });
  expect(screen.queryByRole('button', { name: 'Watch' })).toBeNull();
  click('Demonstrate');
  expect(socket.frames.at(-1)).toMatchObject({ type: 'direct', action: 'activity', generation: 'lease',
    input: { type: 'teaching', move: 'demonstrate' } });
});
