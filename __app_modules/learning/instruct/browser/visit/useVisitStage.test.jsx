// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { CallSession } from '../../../../../__capabilities/calling/browser/session.mjs';
import { useVisitStage } from './useVisitStage.js';
import { countDown } from './timer/timer.mjs';

const session = vi.hoisted(() => ({ change: vi.fn(), stage: null }));
vi.mock('../../../../../__capabilities/calling/browser/session/useCallMessages.js', () => ({ useCallMessages: () => session }));
vi.mock('../../../../../__capabilities/calling/browser/useCallLine.js', () => ({ useCallLine: () => ({}) }));

it('keeps a hidden item, recovers invalid incoming places and drops invalid moves', () => {
  const providers = new Map([['timer', { ...countDown, View: () => null }]]);
  const item = { provider: 'timer', opening: 'new', id: 't', title: 'Timer', data: { seconds: 60 } };
  session.stage = { item, lead: 'called', size: 'away', place: { left: 61, endsAt: null } };
  const wrapper = ({ children }) => <CallSession lease={{ callId: 'one' }} providers={providers}>{children}</CallSession>;
  const { result, rerender } = renderHook(() => useVisitStage(providers), { wrapper });
  expect(result.current).toMatchObject({ activity: item, at: { left: 60, endsAt: null }, layout: 'faces', lead: 'called' });
  result.current.go(session.stage.place);
  result.current.go(null);
  expect(session.change).not.toHaveBeenCalled();
  result.current.go({ left: 59, endsAt: null, extra: true });
  expect(session.change).toHaveBeenCalledWith({ do: 'place', opening: 'new', place: { left: 59, endsAt: null } });
  for (const bad of [null, { ...item, provider: 'gone' }, { ...item, data: {} }, { ...item, opening: undefined }]) {
    session.stage = { ...session.stage, item: bad };
    rerender();
    expect(result.current).toMatchObject({ activity: null, at: null, layout: 'faces' });
  }
});
