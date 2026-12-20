// @vitest-environment dayside-dom
import React, { useReducer } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GamepadAdapter, acquireGamepadCapture } from '../../screen-host/browser/input.mjs';
import { createSessionRoster, applyRosterCommand } from '../portable/sessionRoster.mjs';
import { SessionPicker } from './public.mjs';

const people = ['Alex', 'Bailey', 'Casey'].map(id => ({
  key: id, participant_id: id, identity: { kind: 'user', id },
  display: { name: id, avatar: { kind: 'user-avatar', userId: id } },
}));
const pad = i => 'gamepad:' + i + ':Twin';
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function setup(props) {
  let roster;
  function Room() {
    const [state, dispatch] = useReducer(applyRosterCommand, people, createSessionRoster);
    roster = state;
    return <SessionPicker roster={state} onCommand={dispatch} acquireCapture={acquireGamepadCapture}
      avatarUrl={avatar => "/portraits/" + avatar.userId} {...props} />;
  }
  let time = 100;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  const emit = vi.fn();
  const adapter = new GamepadAdapter({ emit });
  const pads = [0, 1, 2].map(index => ({ index, id: 'Twin', axes: [0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false })) }));
  const original = navigator.getGamepads;
  navigator.getGamepads = () => pads;
  const view = render(<Room />);
  adapter._pollGamepad();
  function press(...buttons) {
    act(() => {
      for (const pressed of [true, false]) {
        time += 80;
        buttons.forEach((button, i) => { if (button != null) pads[i].buttons[button].pressed = pressed; });
        adapter._pollGamepad();
      }
    });
  }
  return { press, emit, read: () => roster, unmount: view.unmount, dispose() {
    navigator.getGamepads = original;
    adapter.destroy();
  } };
}

it('moves identical pads independently, accepts simultaneous Select and suppresses a mirrored third slot', ({ onTestFinished }) => {
  const room = setup();
  onTestFinished(room.dispose);
  expect(screen.getByText(/D-pad moves/)).toHaveTextContent(/Select confirms/);
  expect(screen.getAllByRole('img')).toHaveLength(3);
  room.press(15, 13, 15);
  room.press(null, 15);
  room.press(8, 8, 8);
  expect(room.read().bindings).toEqual({ [pad(0)]: 'Bailey', [pad(1)]: 'Casey' });
  expect(screen.getByText(/✓ P1/)).toBeVisible();
  expect(screen.getByText(/✓ P2/)).toBeVisible();
  expect(screen.queryByText(/P3/)).toBeNull();
  expect(room.emit).not.toHaveBeenCalled();
  room.unmount();
  room.press(0);
  expect(room.emit).toHaveBeenCalledWith('select', {});
});

it('admits the first claimant, permits retry, Back, disconnect and reclaim', ({ onTestFinished }) => {
  const room = setup();
  onTestFinished(room.dispose);
  room.press(15, 13);
  room.press(0, 0);
  expect(room.read().bindings).toEqual({ [pad(0)]: 'Bailey' });
  expect(screen.getByText(/choose again/i)).toBeVisible();
  room.press(null, 15);
  room.press(null, 0);
  room.press(1);
  expect(room.read().bindings).toEqual({ [pad(1)]: 'Casey' });
  act(() => window.dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: { index: 1, id: 'Twin' } })));
  room.press(15);
  room.press(0);
  expect(room.read().bindings).toEqual({ [pad(0)]: 'Casey' });
});

it('enters a temporary nickname with just the pad', ({ onTestFinished }) => {
  const room = setup();
  onTestFinished(room.dispose);
  room.press(14);
  room.press(0);
  room.press(0); // A
  room.press(15);
  room.press(0); // B
  room.press(9); // Start
  const guest = room.read().participants.at(-1);
  expect(guest).toMatchObject({ identity: { kind: 'guest' }, display: { name: 'AB' } });
  expect(room.read().bindings[pad(0)]).toBe(guest.participant_id);
});

it('skips anonymous selection and leaves input uncaptured', ({ onTestFinished }) => {
  const room = setup({ anonymous: true });
  onTestFinished(room.dispose);
  room.press(0);
  expect(screen.queryByText(/D-pad/)).toBeNull();
  expect(room.emit).toHaveBeenCalled();
  expect(room.read().bindings).toEqual({});
});

it('keeps roles across paired devices and deliberate transfers without reassigning a held device by accident', () => {
  const initial = createSessionRoster(people);
  const assigned = ['presenter', 'respondent', 'presenter'].reduce((r, role) =>
    applyRosterCommand(r, { type: 'assign', participantId: 'Alex', role }), initial);
  const claim = { type: 'claim', participantId: 'Alex', deviceId: pad(0) };
  const held = applyRosterCommand(assigned, claim);
  expect(applyRosterCommand(held, { ...claim, participantId: 'Casey' })).toBe(held);
  const paired = applyRosterCommand(held, { ...claim, type: 'pair', deviceId: 'phone' });
  expect(paired.bindings).toEqual({ [pad(0)]: 'Alex', phone: 'Alex' });
  const moved = applyRosterCommand(paired, { ...claim, type: 'transfer', deviceId: pad(1) });
  expect(moved.bindings).toEqual({ [pad(1)]: 'Alex' });
  expect(moved.roles.Alex).toEqual(['presenter', 'respondent']);
  expect(initial.roles).toEqual({});
  expect(() => createSessionRoster([...people, people[0]])).toThrow();
  expect(() => applyRosterCommand(held, { ...claim, participantId: 'unknown' })).toThrow();
});

it('keeps a stationary twin’s first Select after only the other pad moves', ({ onTestFinished }) => {
  const room = setup();
  onTestFinished(room.dispose);
  room.press(15, null, 15);
  room.press(8, 8, 8);
  expect(room.read().bindings).toEqual({ [pad(0)]: 'Bailey', [pad(1)]: 'Alex' });
  expect(screen.queryByText(/P3/)).toBeNull();
});

it('rejects untyped changes and lets the host unassign a role', () => {
  const roster = createSessionRoster(people);
  const request = { deviceId: pad(0), participantId: 'Alex' };
  expect(() => applyRosterCommand(roster, request)).toThrow();
  const assigned = applyRosterCommand(roster, { ...request, type: 'assign', role: 'helper' });
  expect(applyRosterCommand(assigned, { ...request, type: 'unassign', role: 'helper' }).roles.Alex).toEqual([]);
});

it('uses the injected capture and portrait resolver and releases on unmount', ({ onTestFinished }) => {
  const release = vi.fn();
  const acquireCapture = vi.fn(() => release);
  const room = setup({ acquireCapture });
  onTestFinished(room.dispose);
  expect(acquireCapture).toHaveBeenCalledOnce();
  expect(screen.getByAltText('Alex')).toHaveAttribute('src', '/portraits/Alex');
  room.unmount();
  expect(release).toHaveBeenCalledOnce();
});
