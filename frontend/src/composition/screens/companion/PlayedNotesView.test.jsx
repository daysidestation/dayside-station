import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

const heard = vi.hoisted(() => ({ on: null, rolls: [] }));
vi.mock('../../../hooks/useWebSocket.js', () => ({ useWebSocketSubscription: (_topic, on) => { heard.on = on; } }));
vi.mock('../../../../../__app_modules/learning/piano/browser/components/NoteRoll.jsx', () => ({
  NoteRoll: props => { heard.rolls.push(props); return null; },
}));
const { PlayedNotesView, historyMs } = await import('./PlayedNotesView.jsx');

const say = (type, data) => act(() => heard.on({ topic: 'midi', type, data }));
const roll = () => heard.rolls.at(-1);
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('takes the cap from the household, five minutes without one, an hour at most', () => {
  expect([{ history_minutes: 2 }, null, { history_minutes: 'x' }, { history_minutes: 0 }, { history_minutes: 900 }].map(historyMs))
    .toEqual([120_000, 300_000, 300_000, 300_000, 3_600_000]);
});

it('keeps notes until the cap, through a new session and through closing', () => {
  vi.useFakeTimers({ now: 1_000_000 });
  const view = render(<PlayedNotesView options={{ history_minutes: 1 }} />);
  say('note', { event: 'note_on', note: 60, velocity: 80 });
  say('note', { event: 'note_off', note: 60, velocity: 0 });
  act(() => vi.advanceTimersByTime(30_000));
  say('session', { event: 'session_start' });
  expect(roll().noteHistory.map(({ note }) => note)).toEqual([60]);
  view.unmount();
  render(<PlayedNotesView options={{ history_minutes: 1 }} />);
  expect(roll()).toMatchObject({ capMs: 60_000, noteHistory: [{ note: 60 }] });
  act(() => vi.advanceTimersByTime(34_000));
  expect(roll().noteHistory).toEqual([]);
});
