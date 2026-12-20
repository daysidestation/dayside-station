import { it, expect, vi, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import GuidedLesson from './GuidedLesson.jsx';
import { DEFAULT_COPY, SCREEN_SECTIONS } from '../../../server/application/guidedLesson/copy.mjs';

// Every view carries the screen's words from the server's copy map.
const ui = Object.fromEntries(SCREEN_SECTIONS.map((section) => [section, DEFAULT_COPY[section]]));
const voices = { en: 'English', ko: 'Korean' };

const sitting = {
  ui,
  voices,
  stage: 'target',
  topic: 'korean@1',
  prompt: [{ field: 'a' }],
  response: { use: 'typed@1' },
  allowed: ['answer', 'ask', 'hint'],
  restrictions: {},
  generation: 0,
};
afterEach(() => vi.unstubAllGlobals());
it('waits for composition to finish in answer and question fields', () => {
  for (const asking of [false, true]) {
    const dispatch = vi.fn(() => new Promise(() => {}));
    const { unmount } = render(<GuidedLesson sitting={sitting} dispatch={dispatch} />);
    if (asking) fireEvent.click(screen.getByText('Ask by typing'));
    const input = screen.getByLabelText(asking ? 'Your question' : 'Your answer');
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: '나' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(dispatch).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(dispatch.mock.calls[0][0]).toMatchObject({ type: asking ? 'ask' : 'answer', value: '나' });
    unmount();
  }
});
function mockMic() {
  const stop = vi.fn(),
    start = vi.fn();
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal(
    'MediaRecorder',
    class {
      start = start;
      stop() {
        this.ondataavailable({ data: new Blob(['abc']) });
        this.onstop();
      }
    },
  );
  return { getUserMedia, start, stop };
}
it('uses the keyboard for hold to talk and text after denial', async () => {
  const { getUserMedia, start, stop } = mockMic();
  getUserMedia.mockRejectedValueOnce(Error());
  const dispatch = vi.fn(() => new Promise(() => {}));
  render(<GuidedLesson sitting={sitting} dispatch={dispatch} />);
  const mic = screen.getByText('Hold to talk');
  fireEvent.keyDown(mic, { key: ' ' });
  await screen.findByText(/microphone/i);
  expect(screen.getByText('Ask by typing')).toBeEnabled();
  fireEvent.keyDown(mic, { key: ' ' });
  await waitFor(() => expect(start).toHaveBeenCalled());
  fireEvent.keyUp(mic, { key: ' ' });
  await waitFor(() => expect(dispatch.mock.calls[0][0]).toMatchObject({ type: 'ask', audio: 'YWJj' }));
  expect(stop).toHaveBeenCalled();
});
it('silently stops recording on restriction, keeping gated buttons', async () => {
  const { start, stop } = mockMic(),
    dispatch = vi.fn();
  const { rerender } = render(<GuidedLesson sitting={sitting} dispatch={dispatch} />);
  fireEvent.pointerDown(screen.getByText('Hold to talk'));
  await waitFor(() => expect(start).toHaveBeenCalled());
  rerender(
    <GuidedLesson
      sitting={{ ...sitting, allowed: ['hint'], generation: 1, restrictions: { free: true } }}
      dispatch={dispatch}
    />,
  );
  await act(async () => {});
  expect(stop).toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
  expect(screen.queryByText('Hold to talk')).toBeNull();
  expect(screen.getByText('Hint')).toBeEnabled();
});
it('stops capture immediately when another action starts', async () => {
  const { start, stop } = mockMic(),
    dispatch = vi.fn(() => new Promise(() => {}));
  render(<GuidedLesson sitting={sitting} dispatch={dispatch} />);
  fireEvent.pointerDown(screen.getByText('Hold to talk'));
  await waitFor(() => expect(start).toHaveBeenCalled());
  fireEvent.click(screen.getByText('Hint'));
  expect(stop).toHaveBeenCalled();
  expect(dispatch).toHaveBeenCalledTimes(1);
});
it('names each rung of the help ladder on the hint button, then hides it', () => {
  const dispatch = vi.fn(() => new Promise(() => {}));
  let revision = 0;
  const at = (nextHelp, allowed = ['answer', 'hint', 'teach']) => ({
    ...sitting,
    revision: ++revision,
    allowed,
    nextHelp,
  });
  const { rerender } = render(<GuidedLesson sitting={at('why')} dispatch={dispatch} />);
  expect(screen.getByRole('button', { name: 'Why?' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Teach me this' })).toBeEnabled();
  rerender(<GuidedLesson sitting={at('example')} dispatch={dispatch} />);
  expect(screen.getByRole('button', { name: 'Show an example' })).toBeEnabled();
  rerender(<GuidedLesson sitting={at('answer')} dispatch={dispatch} />);
  fireEvent.click(screen.getByRole('button', { name: 'Show the answer' }));
  expect(dispatch.mock.calls[0][0]).toMatchObject({ type: 'hint' });
  rerender(<GuidedLesson sitting={at(undefined, ['answer', 'teach'])} dispatch={dispatch} />);
  expect(screen.queryByRole('button', { name: /Why\?|Show an example|Show the answer|^Hint$/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Teach me this' })).toBeVisible();
});
it('shows the notice when a blank is saved for later', () => {
  render(
    <GuidedLesson
      sitting={{ ...sitting, notice: "Let's come back to this one. Your place is saved." }}
      dispatch={vi.fn()}
    />,
  );
  expect(screen.getByText("Let's come back to this one. Your place is saved.")).toBeVisible();
});
