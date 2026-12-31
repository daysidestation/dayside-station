// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import bus from '../../../../frontend/src/services/WebSocketService.js';
import { emptyStage } from '../../portable/stageLedger.mjs';
import { useCallMessages } from './useCallMessages.js';

vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({
  default: { subscribe: vi.fn(), onStatusChange: vi.fn(), sendEphemeral: vi.fn(() => true) },
}));

const session = {
  topic: 'call', callId: 'c', attemptId: 'a', peerId: 'p',
  stage: { ...emptyStage, number: 4, item: { opening: 'one' } },
  report: { number: 7 },
};
let receive, status;

beforeEach(() => {
  vi.clearAllMocks();
  bus.subscribe.mockImplementation((topic, callback) => {
    expect(topic).toBe(session.topic);
    receive = callback;
    return vi.fn();
  });
  bus.onStatusChange.mockImplementation(callback => {
    status = connected => callback({ connected });
    status(true);
    return vi.fn();
  });
});

it('shows a leading move immediately and rolls back an equal refusal without accepting older copies', () => {
  const { result } = renderHook(() => useCallMessages({ session, end: 'caller' }));
  const move = { do: 'place', opening: 'one', place: { page: 3 } };
  const answer = (payload, id = moveId) => act(() => receive({ ...session, type: 'stage.now', payload, moveId: id }));
  act(() => result.current.change(move));
  const { moveId } = bus.sendEphemeral.mock.calls[0][0];
  expect(result.current.stage.place).toEqual(move.place);
  expect(bus.sendEphemeral).toHaveBeenCalledWith(expect.objectContaining({
    role: 'phone', type: 'stage.change', payload: move,
  }));
  answer({ ...session.stage, number: 3 }, 'previous');
  expect(result.current.stage.place).toEqual(move.place);
  answer(session.stage);
  expect(result.current.stage).toBe(session.stage);
  const newer = { ...session.stage, number: 5, lead: 'called' };
  answer(newer);
  answer(session.stage);
  expect(result.current.stage).toBe(newer);
  act(() => result.current.change(move));
  expect(result.current.stage).toBe(newer);
});

it('reads once on initial authorization and each reauthorization and accepts only newer reports for this attempt', () => {
  const { result } = renderHook(() => useCallMessages({ session, end: 'caller' }));
  const ack = () => receive({ topic: session.topic, type: 'homeline-authorize-ack', ok: true });
  act(() => {
    receive({ topic: session.topic, type: 'homeline-authorize-ack', ok: false });
    expect(bus.sendEphemeral).not.toHaveBeenCalled();
    ack();
    ack();
    expect(bus.sendEphemeral).toHaveBeenCalledTimes(1);
    status(false);
    status(true);
    ack();
    ack();
  });
  expect(bus.sendEphemeral.mock.calls.map(([message]) => message.type)).toEqual(['stage.read', 'stage.read']);
  act(() => {
    receive({ ...session, type: 'report', payload: { number: 9 } });
    receive({ ...session, type: 'report', payload: { number: 8 } });
    receive({ ...session, attemptId: 'old', type: 'report', payload: { number: 10 } });
  });
  expect(result.current.report.number).toBe(9);
  result.current.setLevel('music', 20);
  expect(bus.sendEphemeral).toHaveBeenLastCalledWith(expect.objectContaining({
    type: 'level.set', payload: { id: 'music', value: 20 },
  }));
});

it('continues report numbering after resume even for consecutive sends', () => {
  const { result } = renderHook(() => useCallMessages({ session, end: 'called' }));
  result.current.sendReport({ app: null });
  result.current.sendReport({ app: null });
  expect(bus.sendEphemeral).toHaveBeenLastCalledWith(expect.objectContaining({
    role: 'tv', type: 'report', payload: { app: null, number: 9 },
  }));
});

it('keeps the latest preview until its own reply or a change of authority', () => {
  const { result } = renderHook(() => useCallMessages({ session, end: 'caller' }));
  const move = page => act(() => result.current.change({ do: 'place', opening: 'one', place: { page } }));
  const answer = (payload, moveId) => act(() => receive({ ...session, type: 'stage.now', payload, moveId }));
  move(1);
  move(2);
  const [first, second] = bus.sendEphemeral.mock.calls.map(([message]) => message.moveId);
  expect(first).toEqual(expect.any(String));
  expect(second).not.toBe(first);
  const accepted = { ...session.stage, number: 5, place: { page: 1 } };
  answer(accepted, first);
  answer({ ...accepted, number: 6, size: 'full' });
  expect(result.current.stage.place).toEqual({ page: 2 });
  const resized = { ...accepted, number: 6, size: 'full' };
  answer(resized, second);
  expect(result.current.stage).toEqual(resized);
  move(3);
  answer({ ...accepted, number: 7, lead: 'called' });
  expect(result.current.stage.place).toEqual({ page: 1 });
});

it('retries a rejected reconnect read only until it sends successfully', () => {
  const { result } = renderHook(() => useCallMessages({ session, end: 'caller' }));
  act(() => result.current.change({ do: 'place', opening: 'one', place: { page: 1 } }));
  bus.sendEphemeral.mockReturnValueOnce(false);
  act(() => {
    status(false);
    status(true);
    const ack = { topic: session.topic, type: 'homeline-authorize-ack', ok: true };
    receive(ack);
    receive(ack);
    receive(ack);
  });
  expect(bus.sendEphemeral).toHaveBeenCalledTimes(3);
  act(() => receive({ ...session, type: 'stage.now', payload: session.stage }));
  expect(result.current.stage).toBe(session.stage);
});

it('drops a lost move on disconnect and preserves a fresh move across the read reply', () => {
  const { result } = renderHook(() => useCallMessages({ session, end: 'caller' }));
  const move = page => act(() => result.current.change({ do: 'place', opening: 'one', place: { page } }));
  move(1);
  act(() => status(false));
  expect(result.current.stage).toBe(session.stage);
  act(() => {
    status(true);
    receive({ topic: session.topic, type: 'homeline-authorize-ack', ok: true });
  });
  move(2);
  act(() => receive({ ...session, type: 'stage.now', payload: session.stage }));
  expect(result.current.stage.place).toEqual({ page: 2 });
});

it('settles a matching late reply while keeping the newer authoritative stage', () => {
  const { result } = renderHook(() => useCallMessages({ session, end: 'caller' }));
  act(() => result.current.change({ do: 'place', opening: 'one', place: { page: 2 } }));
  const { moveId } = bus.sendEphemeral.mock.calls[0][0];
  const newer = { ...session.stage, number: 6, size: 'full', place: { page: 1 } };
  act(() => receive({ ...session, type: 'stage.now', payload: newer }));
  expect(result.current.stage.place).toEqual({ page: 2 });
  act(() => receive({ ...session, type: 'stage.now', payload: session.stage, moveId }));
  expect(result.current.stage).toBe(newer);
});

it('delivers station level requests only to a listening called page for this attempt', () => {
  const { result } = renderHook(() => useCallMessages({ session, end: 'called' }));
  const adjust = vi.fn();
  const stop = result.current.listenLevel(adjust);
  const message = { ...session, type: 'level.set', payload: { id: 'voice', value: 40 } };
  act(() => {
    receive({ ...message, attemptId: 'stale' });
    receive(message);
    stop();
    receive(message);
  });
  expect(adjust).toHaveBeenCalledExactlyOnceWith('voice', 40);
});

it('repeats the latest called report after authorization even when media does not reconnect', () => {
  const { result } = renderHook(() => useCallMessages({ session, end: 'called' }));
  result.current.sendReport({ answered: true });
  act(() => {
    status(false);
    status(true);
    receive({ topic: session.topic, type: 'homeline-authorize-ack', ok: true });
  });
  expect(bus.sendEphemeral).toHaveBeenCalledWith(expect.objectContaining({
    type: 'report', payload: { answered: true, number: 9 },
  }));
});

it('refreshes the answer when a caller missed the report while its own socket was down', () => {
  const { result } = renderHook(() => useCallMessages({ session, end: 'called' }));
  result.current.sendReport({ answered: true });
  bus.sendEphemeral.mockClear();
  act(() => receive({ ...session, role: 'phone', type: 'ready' }));
  expect(bus.sendEphemeral).toHaveBeenCalledWith(expect.objectContaining({
    type: 'report', payload: { answered: true, number: 9 },
  }));
});
