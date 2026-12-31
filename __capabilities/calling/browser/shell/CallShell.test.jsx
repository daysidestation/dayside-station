// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createContext } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

const now = vi.hoisted(() => ({}));
vi.mock('../session/CallSession.jsx', () => ({ Call: createContext(null), Report: createContext(null), CallSession: ({ children, onDone }) => { now.onDone = onDone; return children; }, useCall: () => now.call, useCallReport: () => now.report }));
vi.mock('../session/CallMediaElements.jsx', () => ({ CallMediaElements: () => (now.call.answered ? <audio data-testid="voice" /> : null) }));
vi.mock('../session/useSpeaking.js', () => ({ useSpeaking: () => now.speaking, SpeechSource: createContext(null) }));
vi.mock('../stage/CallStage.jsx', () => ({ CallStage: ({ active, className }) => (active ? <div data-testid="stage" className={className}><button type="button">In the book</button></div> : null), useCallStage: () => now.stage, Stage: createContext(null) }));
vi.mock('./ScreenMedia.jsx', () => ({ ScreenMedia: () => null }));
vi.mock('@/lib/identity/ProfileAvatar.jsx', () => ({ default: ({ name }) => <img alt={'Portrait of ' + name} /> }));
import CallShell, { JoinedCall } from './CallShell.jsx';

const book = { words: { name: 'Book', leading: 'You turn the pages' }, ownsArrows: true };
const providers = new Map([['book', book]]);
const open = more => { Object.assign(now.stage, { item: { provider: 'book', opening: 'o' }, place: { page: 1 } }); Object.assign(now.stage.stage, { item: { opening: 'o' }, ...more }); };
beforeEach(() => {
  sessionStorage.clear();
  now.speaking = false;
  now.call = { session: { callId: 'c', detail: { name: 'Jordan', person: 'jordan' } }, answered: true, live: true, put: vi.fn(), callerMedia: { camera: false, voice: true },
    answer: vi.fn(), refuse: vi.fn(), leave: vi.fn(), remoteStream: null };
  now.report = { sendReport: vi.fn(), listenLevel: () => () => {} };
  now.stage = { stage: { item: null, size: 'beside', layout: 'side-by-side', lead: 'caller' }, item: null, place: null, change: vi.fn(), move: vi.fn() };
});
afterEach(() => vi.useRealTimers());
const show = () => render(<CallShell providers={providers} device="tv" />);
const overPage = () => render(<><input aria-label="Page" /><JoinedCall providers={providers} deviceId="gym" settingsOf="gym" lease={{ callId: 'c' }} /></>);
const press = key => fireEvent.keyDown(document.activeElement, { key });

it('rings with Answer ready for one press, and opens nothing before it', () => {
  now.call.answered = false;
  show();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Answer' }));
  expect(screen.queryByTestId('voice')).toBeNull();
  press('ArrowRight');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Not now' }));
  fireEvent.click(document.activeElement);
  expect(now.call.refuse).toHaveBeenCalled();
});

it('has the two layouts of faces, a portrait without a camera, and a ring round who speaks', () => {
  now.speaking = true;
  const { container, rerender } = show();
  const shell = container.querySelector('.call-shell');
  expect(shell.dataset.view).toBe('side-by-side');
  expect(screen.getByAltText('Portrait of Jordan')).toBeTruthy();
  expect(container.querySelector('.call-shell__them').dataset.speaking).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'One large' }));
  expect(now.stage.change).toHaveBeenCalledWith({ do: 'show', layout: 'focus' });
  // It shows the station's answer, not the press.
  expect(shell.dataset.view).toBe('side-by-side');
  now.stage = { ...now.stage, stage: { ...now.stage.stage, layout: 'focus' } };
  rerender(<CallShell providers={providers} device="tv" />);
  expect(shell.dataset.view).toBe('focus');
});

it('goes round its buttons with the arrows, and leaves with Back twice', () => {
  show();
  press('ArrowDown');
  expect(document.activeElement.textContent).toBe('Side by side');
  press('ArrowLeft');
  expect(document.activeElement.textContent).toBe('Leave');
  press('ArrowUp');
  press('Escape');
  expect(now.call.leave).not.toHaveBeenCalled();
  press('Escape');
  expect(now.call.leave).toHaveBeenCalledTimes(1);
});

it('leaves left and right to a stage that turns with them, and only while this end leads', () => {
  open({ lead: 'called' });
  const { rerender } = show();
  expect(screen.getByText('You turn the pages')).toBeTruthy();
  press('ArrowRight');
  expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Call with Jordan' }));
  press('ArrowDown');
  expect(document.activeElement.textContent).toBe('Faces');
  now.stage = { ...now.stage, stage: { ...now.stage.stage, lead: 'caller' } };
  rerender(<CallShell providers={providers} device="tv" />);
  press('ArrowRight');
  expect(document.activeElement.textContent).toBe('Book and faces');
});

it('puts the buttons away with the stage alone, keeps the voice, and says when it reconnects', () => {
  vi.useFakeTimers();
  open({ size: 'full' });
  const { container, rerender } = show();
  const shell = container.querySelector('.call-shell');
  act(() => { vi.advanceTimersByTime(5_000); });
  expect(shell.dataset.awake).toBeUndefined();
  expect(screen.getByTestId('voice')).toBeTruthy();
  now.call = { ...now.call, reconnecting: true };
  rerender(<CallShell providers={providers} device="tv" />);
  expect(screen.getByText('Reconnecting')).toBeTruthy();
  expect(screen.getByTestId('stage')).toBeTruthy();
  // Turning a page leaves the buttons away. The key that brings them back presses none of them.
  now.stage = { ...now.stage, stage: { ...now.stage.stage, lead: 'called' } };
  rerender(<CallShell providers={providers} device="tv" />);
  act(() => { press('ArrowRight'); });
  expect(shell.dataset.awake).toBeUndefined();
  act(() => { screen.getByRole('button', { name: 'Leave' }).focus(); press('Escape'); });
  expect(shell.dataset.awake).toBe('true');
  expect(now.call.leave).not.toHaveBeenCalled();
  // They stay for as long as someone moves through them.
  act(() => { vi.advanceTimersByTime(4_000); });
  act(() => { press('ArrowUp'); });
  act(() => { vi.advanceTimersByTime(4_000); });
  expect(shell.dataset.awake).toBe('true');
});

it('presses for a gamepad, whose made-up key no browser turns into a click', () => {
  now.call.answered = false;
  show();
  const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
  event.__gamepadSynthetic = true;
  window.dispatchEvent(event);
  expect(now.call.answer).toHaveBeenCalledTimes(1);
});

it('does not take the keys from someone who is using the page when it rings', () => {
  vi.useFakeTimers();
  now.call.answered = false;
  overPage();
  const answer = screen.getByRole('button', { name: 'Answer' });
  act(() => { vi.advanceTimersByTime(1_000); press('ArrowDown'); });
  act(() => { vi.advanceTimersByTime(1_000); });
  expect(document.activeElement).not.toBe(answer);
  screen.getByLabelText('Page').focus();
  act(() => { vi.advanceTimersByTime(5_000); });
  expect(document.activeElement).not.toBe(answer);
  screen.getByLabelText('Page').blur();
  act(() => { vi.advanceTimersByTime(1_500); });
  expect(document.activeElement).toBe(answer);
});

it('stays muted after a reload, for this call only', () => {
  const { unmount } = show();
  fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
  unmount();
  const again = show();
  expect(screen.getByRole('button', { name: 'Unmute' })).toBeTruthy();
  again.unmount();
  now.call = { ...now.call, session: { ...now.call.session, callId: 'next' } };
  show();
  expect(screen.getByRole('button', { name: 'Mute' })).toBeTruthy();
});

it('says why a call ended, unless someone here ended it', () => {
  vi.useFakeTimers();
  const clear = vi.fn();
  const { unmount } = render(<CallShell providers={providers} device="tv" clear={clear} />);
  act(() => now.onDone('lost'));
  expect(screen.getByText('The connection was lost.')).toBeTruthy();
  expect(clear).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(4_000); });
  expect(clear).toHaveBeenCalledTimes(1);
  unmount();
  render(<CallShell providers={providers} device="tv" clear={clear} />);
  act(() => now.onDone('closed'));
  expect(clear).toHaveBeenCalledTimes(2);
});
