import { useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { CueEditor } from './CueEditor.jsx';
import { Live } from './Live.jsx';
import { MemoryRouter } from 'react-router-dom';

const resource = { id: 'files:video/clips/boats.webm', revision: 'sample-1' };
const findClips = async () => ({ clips: [{ ...resource, title: 'Boats', duration: 40 }] });
const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const click = name => fireEvent.click(screen.getByRole('button', { name }));

it('preview never dispatches', async () => {
  const dispatch = vi.fn();
  let saved;
  function Editor() {
    const [activity, save] = useState({ slotId: 'study' });
    return <CueEditor activity={activity} findClips={findClips}
      onSave={next => { save(next); saved = next.cues.at(-1); }} />;
  }
  const editor = render(<MantineProvider><Editor /></MantineProvider>);
  click('Add clip');
  change('Clip filename', 'boats');
  click('Find clips');
  await screen.findByRole('option', { name: /Boats/ });
  change('Clip', resource.id);
  change('In (seconds)', '15');
  change('Out (seconds)', '32');
  change('Speed', '0.75');
  fireEvent.click(screen.getByLabelText('Repeat clip'));
  change('Private notes', 'Pause to explain');
  expect(saved.args).toMatchObject({ resource, start: 15, end: 32, speed: 0.75, loop: true, mix: 'muted' });
  editor.unmount();

  const opened = vi.fn(() => ({}));
  const closed = vi.fn();
  const { receive, snapshot } = liveFixture({
    Lesson: () => <input aria-label="Answer" />, clip: saved, dispatch, opened, closed,
  });
  change('Answer', 'stays here');
  const answer = screen.getByLabelText('Answer');
  click('Preview privately');
  const url = '/api/v1/instruct/library/clip?' + new URLSearchParams(resource);
  expect((await screen.findByLabelText('Private preview')).getAttribute('src')).toBe(url);
  expect(dispatch).not.toHaveBeenCalled();
  click('Present clip');
  const command = JSON.parse(dispatch.mock.calls[0][0]);
  expect(command).toMatchObject({ type: 'direct', action: 'present', input: { index: 1, target: 'overlay' } });
  expect(command.input).not.toHaveProperty('privateNotes');
  expect(command.input).not.toHaveProperty('resource');
  const learnerView = { args: saved.args, index: 1, target: 'overlay', status: 'sent' };
  receive({ ...snapshot, presentation: learnerView });
  receive({ type: 'direct', status: 'accepted' });
  const video = screen.getByLabelText('Presented clip');
  expect(video.getAttribute('src')).toBe(url);
  video.play = vi.fn(async () => {});
  video.pause = vi.fn();
  Object.defineProperty(video, 'duration', { value: 40 });
  fireEvent.loadedMetadata(video);
  expect(video.currentTime).toBe(15);
  expect(video.muted).toBe(true);
  expect(video.playbackRate).toBe(0.75);
  video.currentTime = 32;
  fireEvent.timeUpdate(video);
  expect(video.currentTime).toBe(15);
  click('Dismiss clip');
  expect(JSON.parse(dispatch.mock.lastCall[0]).action).toBe('dismiss');
  receive(snapshot);
  expect(screen.queryByLabelText('Presented clip')).toBeNull();
  expect(screen.getByLabelText('Answer')).toBe(answer);
  expect(answer.value).toBe('stays here');
  expect(opened).toHaveBeenCalledOnce();
  expect(closed).not.toHaveBeenCalled();
});

function liveFixture({ Lesson, clip, targets, dispatch = vi.fn(), opened = vi.fn(), closed = vi.fn() }) {
  const socket = { send: dispatch, readyState: 1, close: vi.fn() };
  const api = { lessonSocket: () => socket, findClips, activities: new Map([['sample', {
    Lesson, open: opened, close: closed,
  }]]) };
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={['/instruct?lesson=one']}>
    <MantineProvider><Live api={api} /></MantineProvider>
  </MemoryRouter>);
  const receive = frame => act(() => socket.onmessage({ data: JSON.stringify(frame) }));
  const snapshot = { type: 'snapshot', sessionId: 'one', slotId: 'study', revision: 2, provider: 'sample',
    activity: {}, started: true, mode: 'instructor-led', state: 'active', control: 'mine', canDirect: true,
    cursor: { activity: 0, cue: 0 }, cue: 'Question', next: 'Boats', targets,
    cues: [{ operation: 'prompt', args: { text: 'Question' } }, clip] };
  receive(snapshot);
  receive({ type: 'acquire', status: 'accepted', generation: 'first' });
  change('Inspect cue', '1');
  return { socket, receive, snapshot };
}

const whole = { operation: 'clip', args: { text: 'Boats', resource, start: 0, speed: 1, loop: false, mix: 'original' } };

it('confirms external changes and holds a sent-only screen for explicit dismissal', async () => {
  const { socket, receive, snapshot } = liveFixture({ Lesson: () => null, clip: whole, targets: [{ id: 'hall', name: 'Hall' }] });
  change('Present on', 'hall');
  click('Present clip');
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  expect(socket.send).not.toHaveBeenCalled();
  click('Present clip');
  fireEvent.click(await screen.findByRole('button', { name: 'Present on screen' }));
  expect(JSON.parse(socket.send.mock.lastCall[0]).input).toEqual({ index: 1, target: 'hall' });
  receive({ ...snapshot, presentation: { index: 1, target: 'hall', status: 'sent' } });
  receive({ type: 'direct', status: 'accepted' });
  expect(screen.getByText(/Playback unconfirmed/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true);
  click('Dismiss clip');
  expect(JSON.parse(socket.send.mock.lastCall[0]).action).toBe('dismiss');
});

it('keeps a zoomed reference open and its viewport intact after a clip error', async () => {
  function Lesson({ presentationHost }) {
    const [open, setOpen] = useState(false);
    return open ? <div role="dialog" aria-label="Reference">
      <div data-testid="page" style={{ transform: 'scale(1.5)' }} />
      <div ref={presentationHost} />
    </div> : <button onClick={() => setOpen(true)}>Reference</button>;
  }
  const { receive, snapshot } = liveFixture({ Lesson, clip: whole });
  click('Reference');
  const page = screen.getByTestId('page');
  const viewer = screen.getByRole('dialog', { name: 'Reference' });
  viewer.scrollTop = 221;
  expect(viewer.contains(screen.getByLabelText('Inspect cue'))).toBe(true);
  click('Present clip');
  receive({ ...snapshot, presentation: { args: whole.args, index: 1, target: 'overlay', status: 'sent' } });
  receive({ type: 'direct', status: 'accepted' });
  fireEvent.error(screen.getByLabelText('Presented clip'));
  expect(screen.getByText(/Clip unavailable/)).toBeTruthy();
  click('Dismiss clip');
  receive(snapshot);
  expect(screen.getByTestId('page')).toBe(page);
  expect(viewer.scrollTop).toBe(221);
  expect(page.style.transform).toBe('scale(1.5)');
});

it.each([
  ['busy', 'Take over here', 'takeover'],
  ['available', 'Take control', 'acquire'],
])('lets a local observer dismiss an overlay and request direction when control is %s', (control, label, type) => {
  const { receive, socket, snapshot } = liveFixture({ Lesson: () => null, clip: whole });
  const observer = { ...snapshot, control, local: true, cues: undefined,
    presentation: { args: whole.args, index: 1, target: 'overlay', status: 'sent' } };
  receive(observer);
  click('Dismiss clip');
  receive(observer);
  expect(screen.queryByLabelText('Presented clip')).toBeNull();
  expect(socket.send).not.toHaveBeenCalled();
  click(label);
  expect(socket.send).toHaveBeenCalledOnce();
  expect(JSON.parse(socket.send.mock.lastCall[0])).toEqual({ sessionId: 'one', type });
  receive(snapshot);
  receive({ type, status: 'accepted', generation: 'new' });
  click('Hold');
  expect(JSON.parse(socket.send.mock.lastCall[0])).toMatchObject({ type: 'direct', generation: 'new', sequence: 1 });
});

it('allows Stop while a confirmed display is waking', async () => {
  const { socket, receive, snapshot } = liveFixture({ Lesson: () => null, clip: whole, targets: [{ id: 'hall', name: 'Hall' }] });
  change('Present on', 'hall');
  click('Present clip');
  fireEvent.click(await screen.findByRole('button', { name: 'Present on screen' }));
  receive({ ...snapshot, presentation: { index: 1, target: 'hall', status: 'pending' } });
  click('Stop');
  expect(JSON.parse(socket.send.mock.lastCall[0])).toMatchObject({ action: 'dismiss', sequence: 2 });
  receive(snapshot);
  receive({ type: 'direct', status: 'accepted' });
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true);
  receive({ type: 'direct', status: 'accepted' });
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(false);
});

it('sends withdrawal while the original contribution is awaiting its acknowledgement', () => {
  const Lesson = ({ contribute }) => <>
    <button onClick={() => contribute({ consent: true, pulse: 111 })}>Share</button>
    <button onClick={() => contribute({ consent: false }, { withdraw: true })}>Withdraw</button>
  </>;
  const { receive, socket, snapshot } = liveFixture({ Lesson, clip: whole });
  receive({ ...snapshot, control: 'busy', cues: undefined, activity: { contributionToken: 'epoch' } });
  click('Share');
  click('Withdraw');
  expect(socket.send.mock.calls.map(([text]) => JSON.parse(text))).toEqual([
    { type: 'contribute', sessionId: 'one', slotId: 'study', contributionToken: 'epoch', input: { consent: true, pulse: 111 } },
    { type: 'contribute', sessionId: 'one', slotId: 'study', contributionToken: 'epoch', input: { consent: false } },
  ]);
});
