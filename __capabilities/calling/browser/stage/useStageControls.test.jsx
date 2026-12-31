// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { CallSession } from '../session.mjs';
import { useStageControls } from './useStageControls.js';

const session = vi.hoisted(() => ({ change: vi.fn(), stage: null }));
vi.mock('../session/useCallMessages.js', () => ({ useCallMessages: () => session }));
vi.mock('../useCallLine.js', () => ({ useCallLine: () => ({}) }));

const timer = {
  words: { name: 'Timer' }, View: () => null, start: ({ data }) => ({ left: data.seconds, endsAt: null }),
  readData: raw => (Number.isInteger(raw?.seconds) ? { seconds: raw.seconds } : null),
  readPlace: (raw, { data }) => (Number.isInteger(raw?.left) && raw.left <= data.seconds ? { left: raw.left, endsAt: null } : null),
};

it('keeps a hidden item, recovers invalid incoming places and drops invalid moves', () => {
  const providers = new Map([['timer', timer]]);
  const item = { provider: 'timer', opening: 'new', id: 't', title: 'Timer', data: { seconds: 60 } };
  session.stage = { item, lead: 'called', size: 'away', place: { left: 61, endsAt: null } };
  const wrapper = ({ children }) => <CallSession lease={{ callId: 'one' }} providers={providers}>{children}</CallSession>;
  const { result, rerender } = renderHook(() => useStageControls(providers), { wrapper });
  expect(result.current).toMatchObject({ item, place: { left: 60, endsAt: null }, size: 'away', lead: 'called' });
  result.current.move(session.stage.place);
  result.current.move(null);
  expect(session.change).not.toHaveBeenCalled();
  result.current.move({ left: 59, endsAt: null, extra: true });
  expect(session.change).toHaveBeenCalledWith({ do: 'place', opening: 'new', place: { left: 59, endsAt: null } });
  for (const bad of [null, { ...item, provider: 'gone' }, { ...item, data: {} }, { ...item, opening: undefined }]) {
    session.stage = { ...session.stage, item: bad };
    rerender();
    expect(result.current).toMatchObject({ item: null, place: null, size: 'away' });
  }
});
