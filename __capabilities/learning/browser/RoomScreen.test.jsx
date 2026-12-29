// @vitest-environment dayside-dom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRoom, decide, project } from '../server/domain/Room.mjs';
import { SessionPicker } from '../../household-identity/browser/public.mjs';
import {
  createSessionRoster,
  applyRosterCommand,
} from '../../household-identity/portable/sessionRoster.mjs';
import { RoomScreen, PhoneHost, BeatView, beatRegistry } from './public.mjs';

afterEach(cleanup);
function setup(options = ['Red', 'Green']) {
  const participants = ['Ari', 'Kim', 'Sam'].map((id) => ({
    key: id,
    participant_id: id,
    display: { name: id, avatar: null },
    identity: { kind: 'user', id },
  }));
  const beats = ['First', 'Second', 'Third', 'Fourth', 'Last'].map((text) => ({
    id: text,
    use: 'text@1',
    with: { text },
  }));
  beats[1] = {
    id: 'vote',
    use: 'choice@1',
    response: 'each',
    with: { options },
    answerKey: 1,
  };
  let room = createRoom({ id: 'abc', lesson: { beats }, roster: createSessionRoster(participants) });
  const read = async () => ({
    ...project(room, 'presenter'),
    roster: room.roster,
    references: [{ id: 'ref', title: 'Notes' }],
    reference: { material: { text: 'The source' } },
  });
  const command = vi.fn(async (id, c) => {
    if (c.type === 'claim') c = { ...c, type: 'roster', roster: applyRosterCommand(room.roster, c) };
    room = decide(room, c);
    return read();
  });
  const stack = [];
  const acquireCapture = (f) => {
    stack.push(f);
    return () => stack.splice(stack.indexOf(f), 1);
  };
  const press = (key, i = 0) =>
    stack.at(-1)(
      { phase: 'press', action: key.includes('.') ? key : 'button.' + key, controller_id: i + ':Twin' },
      'gamepad:' + i + ':Twin',
    );
  const pad = (...args) =>
    act(async () => {
      press(...args);
    });
  const client = { read, command };
  return {
    client,
    press,
    pad,
    stack,
    props: {
      surface: {
        inputs: ['select'],
        audio: true,
        gamepadPresence: () => ({
          fresh: true,
          slots: ['gamepad:0:Twin', 'gamepad:1:Twin', 'gamepad:2:Twin'],
        }),
      },
      client,
      roomId: 'abc',
      SessionPicker,
      acquireCapture,
      acquireHost: () => ({ release: vi.fn() }),
    },
  };
}

it('runs five beats, suspends for a reference, counts three unclaimed pads and releases capture', async () => {
  const { props, press, pad, stack, client } = setup();
  const exit = vi.fn();
  render(<RoomScreen {...props} onExit={exit} />);
  await screen.findByText('First');
  fireEvent.blur(window);
  await pad('rb');
  expect(client.command).not.toHaveBeenCalled();
  await act(async () => fireEvent.focus(window));
  await pad('select');
  screen.getByText('The source');
  await pad('rb');
  screen.getByText('First');
  await pad('rb');
  await pad('rb');
  await act(async () => {
    press('a');
    press('b', 1);
    press('b', 2);
  });
  expect((await client.read()).poll.count).toBe(3);
  await pad('rb');
  await pad('rb');
  expect((await client.read()).poll.answerKey).toBe(1);
  for (const label of ['Third', 'Fourth', 'Last']) {
    await pad('rb');
    screen.getByText(label);
  }
  await pad('rb');
  expect(exit).toHaveBeenCalled();
  expect(stack).toHaveLength(0);
});

it('lets pads claim names and leave the picker without a pointer', async () => {
  const { props, pad, press, client } = setup();
  render(<RoomScreen {...props} />);
  await screen.findByText('First');
  await pad('lb');
  await act(async () => {
    press('select');
    press('dpad.right', 1);
    press('select', 1);
  });
  expect(Object.values((await client.read()).roster.bindings)).toEqual(['Ari', 'Kim']);
  await pad('rb');
  await pad('rb');
  expect((await client.read()).index).toBe(1);
});

it('pairs into an open poll without host privileges and refreshes after a stale control', async () => {
  const { client } = setup();
  await client.command('abc', { type: 'next', commandId: '1', revision: 0 });
  await client.command('abc', { type: 'open', commandId: '2', revision: 1 });
  client.pair = vi.fn(async () => ({ pairId: '123', token: 'ticket' }));
  const read = client.read;
  client.read = vi.fn(async () => ({ ...(await read()), deviceId: 'phone:123', canTakeOver: false }));
  render(<PhoneHost client={client} roomId="abc" invite="fresh" />);
  fireEvent.click(screen.getByText('Request controls'));
  await screen.findByText('Close poll');
  expect(screen.queryByText(/take over/i)).toBeNull();
  expect(client.read).toHaveBeenCalledWith('abc', 'ticket');
  await client.command('abc', { type: 'end', commandId: '3', revision: 2 });
  client.command.mockRejectedValueOnce({ status: 409 });
  fireEvent.click(screen.getByText('Close poll'));
  await screen.findByText('Lesson ended');
  expect(client.command.mock.calls.at(-1)[2]).toBe('ticket');
});
it('rejects expired codes', async () => {
  render(
    <PhoneHost
      client={{ pair: vi.fn().mockRejectedValue({ status: 403 }) }}
      roomId="old"
      invite="expired"
    />,
  );
  fireEvent.click(screen.getByText('Request controls'));
  await screen.findByText(/scan again/i);
});

it('keeps help independent of takeover and retries the same dated operation after a lost acknowledgement', async () => {
  const { client } = setup();
  const read = client.read;
  client.read = async () => ({ ...(await read()), canTakeOver: true, canHelp: true, agenda: true });
  client.command.mockRejectedValueOnce({ status: 503 }).mockRejectedValueOnce({ status: 403 });
  render(<PhoneHost client={client} roomId="signed" />);
  fireEvent.click(screen.getByText('Use signed-in host account'));
  fireEvent.click(await screen.findByText('Change assignments'));
  fireEvent.change(screen.getByLabelText('Participant'), { target: { value: 'Kim' } });
  screen.getByText('Help with slides');
  fireEvent.click(screen.getByText(/Take over this meeting/));
  await screen.findByRole('alert');
  const [first, second] = client.command.mock.calls;
  expect(first).toEqual(second);
  expect(first[1]).toMatchObject({ type: 'takeover', participantId: 'Kim', revision: 0 });
});

it('approves a companion for a named ballot using only TV pad buttons', async () => {
  const { client, props, pad } = setup();
  const read = client.read;
  client.read = async () => ({ ...(await read()), requests: ['code'] });
  render(<RoomScreen {...props} />);
  await screen.findByText('First');
  await pad('dpad.right');
  await pad('select');
  expect(client.command.mock.calls[0][1]).toMatchObject({
    type: 'approve',
    pairId: 'code',
    participantId: 'Ari',
  });
});

it('selects additional options with D-pad and Select', async () => {
  const { props, pad, client } = setup(['A', 'B', 'C', 'D', 'E', 'F']);
  render(<RoomScreen {...props} />);
  await screen.findByText('First');
  await pad('rb');
  await pad('rb');
  await pad('dpad.left');
  screen.getByText(/Vote 6 · F/);
  await pad('select');
  await pad('rb');
  expect((await client.read()).poll.totals).toEqual([0, 0, 0, 0, 0, 1]);
});

it('extends the preview and room component registry with one descriptor', () => {
  const registry = {
    ...beatRegistry,
    'card@1': { validate: ({ title }) => !!title, Component: ({ inputs }) => <p>{inputs.title}</p> },
  };
  render(<BeatView registry={registry} beat={{ id: 'a', use: 'card@1', with: { title: 'Card one' } }} />);
  screen.getByText('Card one');
});

it('waits for the mode acknowledgement before claiming the first name', async () => {
  const { props, pad, client } = setup();
  let finish;
  const command = client.command.getMockImplementation();
  client.command.mockImplementationOnce(
    (id, c) =>
      new Promise((resolve) => {
        finish = () => resolve(command(id, c));
      }),
  );
  render(<RoomScreen {...props} />);
  await screen.findByText('First');
  await pad('dpad.right');
  await pad('select');
  expect(screen.queryByLabelText('Choose a player')).toBeNull();
  await act(async () => finish());
  screen.getByLabelText('Choose a player');
  await pad('select');
  expect(client.command.mock.calls.at(-1)[1]).toMatchObject({
    type: 'claim',
    revision: 1,
    participantId: 'Ari',
  });
});

it('offers a deliberate transfer to a pad from a phone-bound name', async () => {
  const { client, props, pad } = setup();
  const read = client.read;
  client.read = async () => {
    const view = await read();
    return { ...view, roster: { ...view.roster, bindings: { 'phone:123': 'Ari' } } };
  };
  render(<RoomScreen {...props} />);
  await screen.findByText('First');
  await pad('lb');
  await pad('select');
  screen.getByText(/Y transfers/);
  await pad('y');
  expect(client.command.mock.calls.at(-1)[1]).toMatchObject({
    type: 'transfer',
    participantId: 'Ari',
    deviceId: 'gamepad:0:Twin',
  });
});

it('waits for approval, votes by name and revokes the bearer when disconnecting', async () => {
  const { client } = setup();
  await client.command('abc', { type: 'mode', mode: 'named', revision: 0, commandId: 'm' });
  await client.command('abc', { type: 'next', revision: 1, commandId: 'n' });
  await client.command('abc', { type: 'open', revision: 2, commandId: 'o' });
  client.pair = async () => ({ pairId: '456', token: 'ticket' });
  client.disconnect = vi.fn(async () => ({ disconnected: true })).mockRejectedValueOnce(Error());
  const read = client.read;
  client.read = vi
    .fn(async () => {
      const view = await read();
      return {
        ...view,
        deviceId: 'phone:456',
        roster: { ...view.roster, bindings: { 'phone:456': 'Ari' } },
      };
    })
    .mockRejectedValueOnce({ status: 403 });
  render(<PhoneHost client={client} roomId="newroom" invite="fresh" />);
  fireEvent.click(screen.getByText('Request controls'));
  await screen.findByText('456');
  fireEvent(window, new Event('online'));
  fireEvent.click(await screen.findByText(/Green/));
  await act(async () => {});
  expect(client.command.mock.calls.at(-1)[1]).toMatchObject({
    type: 'vote',
    deviceId: 'phone:456',
    choice: 1,
  });
  fireEvent.click(screen.getByText('Disconnect'));
  fireEvent.click(await screen.findByText(/Retry disconnect/));
  await screen.findByText('Request controls');
  expect(client.disconnect).toHaveBeenCalledTimes(2);
  expect(client.disconnect).toHaveBeenCalledWith('newroom', 'ticket');
});

it('RT resumes the manually selected video on a narrated slide', async () => {
  const { props, client, pad } = setup();
  const view = await client.read();
  view.beat = { id: 'clip', use: 'video@1', with: { src: '/clip' }, narration: '/voice' };
  client.read = async () => view;
  const { container } = render(<RoomScreen {...props} />);
  await screen.findByText(/Play \/ pause/);
  const video = container.querySelector('video');
  const audio = container.querySelector('audio');
  audio.play = vi.fn(async () => {});
  video.play = vi.fn(async () => {});
  let paused = false;
  Object.defineProperty(video, 'paused', { get: () => paused });
  video.pause = () => {
    paused = true;
  };
  fireEvent.play(video);
  await pad('rt');
  expect(paused).toBe(true);
  await pad('rt');
  expect(video.play).toHaveBeenCalledOnce();
  expect(audio.play).not.toHaveBeenCalled();
});

it('removes the previous narrated slide on advance', () => {
  const beat = { id: 'a', use: 'text@1', with: { text: 'Old' }, narration: '/voice' };
  const { rerender, container } = render(<BeatView beat={beat} />);
  rerender(<BeatView beat={{ id: 'b', use: 'text@1', with: { text: 'New' } }} />);
  expect(container.textContent).toBe('New');
  expect(container.querySelector('audio')).toBeNull();
});

it('checks future polls before presentation and recovers when a pad joins', async () => {
  const { props, client, pad } = setup();
  let slots = [];
  const surface = { gamepadPresence: () => ({ fresh: true, slots }), inputs: ['select'], audio: true };
  render(<RoomScreen {...props} surface={surface} />);
  await screen.findByText(/Slide 2 .*Connect a controller/);
  expect(screen.queryByText('First')).toBeNull();
  await pad('rb');
  expect(client.command).not.toHaveBeenCalled();
  slots = ['gamepad:0:Twin'];
  fireEvent.focus(window);
  await screen.findByText('First');
});

it('checks the full assignment against bound connected learners only', async () => {
  const { props, client } = setup();
  const view = await client.read();
  view.fixedRoster = true;
  view.roster.bindings = { 'gamepad:0:Twin': 'Ari', 'gamepad:1:Twin': 'Kim', 'gamepad:2:Twin': 'Sam' };
  client.read = async () => view;
  const surface = {
    inputs: ['select'],
    gamepadPresence: () => ({ fresh: true, slots: ['gamepad:0:Twin', 'gamepad:1:Twin', 'gamepad:3:Twin'] }),
  };
  render(<RoomScreen {...props} surface={surface} />);
  await screen.findByText(/Slide 2 .*2 of 3/);
  expect(screen.queryByText('First')).toBeNull();
});

it('uses transcript alone when audio is unavailable and blocks missing fallback', async () => {
  const { props, client } = setup();
  const beats = [{ id: 'clip', use: 'audio@1', with: { src: '/story', transcript: 'Story' } }];
  const view = await client.read();
  client.read = async () => ({
    ...view,
    ...project(createRoom({ id: 'abc', lesson: { beats }, roster: view.roster }), 'presenter'),
  });
  const { container } = render(<RoomScreen {...props} surface={{ audio: false }} />);
  await screen.findByText('Story');
  expect(container.querySelector('audio')).toBeNull();
  beats.push({ id: 'clip2', use: 'video@1', with: { src: '/movie' } });
  fireEvent.focus(window);
  await screen.findByText(/Slide 2 .*Audio unavailable/);
});

it('blocks a future slide that lacks a renderer or needs more width', async () => {
  const { props } = setup();
  const registry = { ...beatRegistry, 'choice@1': { ...beatRegistry['choice@1'], minWidth: 4000 } };
  const { rerender } = render(<RoomScreen {...props} registry={registry} />);
  await screen.findByText(/Slide 2 .*Screen too narrow/, {}, { timeout: 1000 });
  rerender(
    <RoomScreen
      {...props}
      registry={{ ...beatRegistry, 'choice@1': { ...beatRegistry['choice@1'], Component: undefined } }}
    />,
  );
  screen.getByText(/Slide 2 .*Unsupported slide/);
});

it.each([
  ['a restarting server', { status: 503 }, 'Reconnecting…', true],
  ['no network', new TypeError('Failed to fetch'), 'Reconnecting…', true],
  ['a room that is gone', { status: 404 }, 'This lesson is no longer open', false],
  ['lost access', { status: 403 }, 'Room access denied', false],
])('after a read that meets %s, says so and keeps only a lesson it may still show', async (_, failure, words, kept) => {
  const { props, client, pad } = setup();
  const read = client.read;
  client.read = vi.fn(read);
  render(<RoomScreen {...props} />);
  await screen.findByText('First');
  client.read.mockRejectedValue(failure);
  await act(async () => fireEvent.focus(window));
  expect(screen.getByText(words)).toBeTruthy();
  expect(Boolean(screen.queryByText('First'))).toBe(kept);
  await pad('rb');
  expect(client.command).not.toHaveBeenCalled();
  client.read.mockImplementation(read);
  await act(async () => fireEvent.focus(window));
  screen.getByText('First');
  expect(screen.queryByText(words)).toBeNull();
});
