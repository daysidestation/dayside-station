// @vitest-environment dayside-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { useMidiSubscription } from './useMidiSubscription.js';
import { useSoloKeyTap } from './game-platform/input/useSoloKeyTap.js';
import InviteLayer from '../../../games/together/browser/InviteLayer.jsx';
import { isMasked } from '../../../games/together/browser/together.mjs';

const midi = vi.hoisted(() => ({ receive: null }));
vi.mock('../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (_topic, receive) => { midi.receive = receive; },
}));

afterEach(cleanup);

const invitation = { id: 'i1', title: 'chess', from: { screenId: 'office', screenName: 'Office', player: { id: 'kid', name: 'Kid' } } };
const key = (note, event) => ({ topic: 'midi', type: 'note', data: { event, note, velocity: event === 'note_on' ? 80 : 0 } });

/** A screen: a game reading the station's notes, and the invitation over it answered from the unmasked feed. */
function Screen({ shown, onAnswer, seen }) {
  const { activeNotes, noteHistory, answerKeys, subscribe } = useMidiSubscription();
  seen.games = { activeNotes, noteHistory };
  seen.subscribe = subscribe;
  return shown ? <InviteLayer invitation={invitation} activeNotes={answerKeys} soloKeyTap={useSoloKeyTap} onAnswer={onAnswer} /> : null;
}

it('a C7 tap while the invitation shows answers it and reaches nothing in the game; afterwards it reaches the game', async () => {
  const seen = {};
  const onAnswer = vi.fn(async () => true);
  const heard = [];
  const view = render(<Screen shown onAnswer={onAnswer} seen={seen} />);
  seen.subscribe((event) => heard.push(event.note));
  expect(isMasked(96)).toBe(true);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)); });
  await act(async () => { midi.receive(key(96, 'note_on')); });
  await act(async () => { midi.receive(key(96, 'note_off')); });
  expect(onAnswer).toHaveBeenCalledTimes(1);
  expect(onAnswer.mock.calls[0][1]).toBe(true);
  expect(seen.games.activeNotes.size).toBe(0);
  expect(seen.games.noteHistory).toEqual([]);
  expect(heard).toEqual([]);

  view.rerender(<Screen shown={false} onAnswer={onAnswer} seen={seen} />);
  expect(isMasked(96)).toBe(false);
  await act(async () => { midi.receive(key(96, 'note_on')); });
  expect(seen.games.activeNotes.has(96)).toBe(true);
});
