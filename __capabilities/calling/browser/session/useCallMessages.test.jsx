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
  const answer = payload => act(() => receive({ ...session, type: 'stage.now', payload }));
  act(() => result.current.change(move));
  expect(result.current.stage.place).toEqual(move.place);
  expect(bus.sendEphemeral).toHaveBeenCalledWith(expect.objectContaining({
    role: 'phone', type: 'stage.change', payload: move,
  }));
  answer({ ...session.stage, number: 3 });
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

it('reads once after reauthorization and accepts only newer reports for this attempt', () => {
  const { result } = renderHook(() => useCallMessages({ session, end: 'caller' }));
  const ack = () => receive({ topic: session.topic, type: 'homeline-authorize-ack', ok: true });
  act(() => {
    ack();
    status(false);
    status(true);
    ack();
    ack();
  });
  expect(bus.sendEphemeral).toHaveBeenCalledTimes(1);
  expect(bus.sendEphemeral).toHaveBeenCalledWith(expect.objectContaining({ type: 'stage.read' }));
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
