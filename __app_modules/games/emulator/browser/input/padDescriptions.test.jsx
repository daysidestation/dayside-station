import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describePads, standardPad, standardPads } from '../../../../../frontend/src/lib/input/standardPads.js';
import { gamepadKeyEdges } from '../../../../wellness/fitness/browser/lib/useGamepadKeys.js';
import { padPressed } from '../../../../../__capabilities/audio-mix/browser/ux/mixGamepad.js';
import { getActiveGamepads } from '../../../../../__capabilities/screen-host/browser/input/gamepadFiltering.js';
import { describePress, readPads } from '../controllers/liveInput.js';
import { useArcadeInput } from '../ui/useArcadeInput.js';
import { buildEjsControls, GAMEPAD_DEFAULT, SEMANTIC_INDEX } from './buildEjsControls.js';
import { describedPads, padBinder } from './padDescriptions.js';

// One invented pad as two browsers give it, and a pad of the same maker that is not it.
const GAPS = { a: 0, b: 1, x: 3, y: 4, l: 6, r: 7, select: 10, start: 11 };
const CLOSED = { a: 0, b: 1, x: 2, y: 3, l: 4, r: 5, select: 8, start: 9 };
const CONTROLLERS = [
  { id: 'example', match: 'Example Pad|abcd.*0001', gamepad: { up: 'LEFT_STICK_Y:-1', down: 'LEFT_STICK_Y:+1', left: 'LEFT_STICK_X:-1', right: 'LEFT_STICK_X:+1',
    x: 'BUTTON_4', y: 'LEFT_TOP_SHOULDER', l: 'LEFT_BOTTOM_SHOULDER', r: 'RIGHT_BOTTOM_SHOULDER', select: 'LEFT_STICK', start: 'RIGHT_STICK' } },
  { id: 'other', match: 'Other', label: 'Other pad' },
  { id: 'remote', kind: 'remote', match: 'Example', gamepad: { start: 'SELECT' } },
];
const AXES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const pad = (id, mapping, size, numbers) => control => ({ id, mapping, index: 0, connected: true, timestamp: 1, axes: AXES[control] ?? [0, 0],
  buttons: Array.from({ length: size }, (_, n) => ({ pressed: numbers[control] === n, touched: false, value: Number(numbers[control] === n) })) });
const withGaps = pad('Example Pad (Vendor: abcd Product: 0001)', '', 16, GAPS);
const closed = pad('abcd-0001-Example Pad', 'standard', 20, CLOSED);
const sameMaker = pad('Example Other (Vendor: abcd Product: 0002)', 'standard', 17, { ...CLOSED, up: 12, down: 13, left: 14, right: 15 });

// How EmulatorJS 4.2.3 reads a pad: the browser's own number or axis becomes a label, and a control whose value2 is that label is pressed.
const LABELS = ['BUTTON_1', 'BUTTON_2', 'BUTTON_3', 'BUTTON_4', 'LEFT_TOP_SHOULDER', 'RIGHT_TOP_SHOULDER', 'LEFT_BOTTOM_SHOULDER', 'RIGHT_BOTTOM_SHOULDER',
  'SELECT', 'START', 'LEFT_STICK', 'RIGHT_STICK', 'DPAD_UP', 'DPAD_DOWN', 'DPAD_LEFT', 'DPAD_RIGHT'];
const gameHears = (raw, port) => {
  const labels = [...raw.buttons.flatMap((button, n) => (button.pressed ? [LABELS[n]] : [])),
    ...raw.axes.flatMap((value, axis) => (value ? [`LEFT_STICK_${'XY'[axis]}:${value > 0 ? '+1' : '-1'}`] : []))];
  return Object.keys(SEMANTIC_INDEX).filter(control => labels.includes(port[SEMANTIC_INDEX[control]]?.value2));
};
const screenHears = raw => standardPad(raw).buttons.flatMap((button, place) => (button.pressed ? [LABELS[place]] : []))
  .map(label => Object.keys(SEMANTIC_INDEX).find(control => GAMEPAD_DEFAULT[SEMANTIC_INDEX[control]] === label));
const portFor = raw => { const port = buildEjsControls({ start: 'Enter' })[0]; padBinder(CONTROLLERS)(raw, port); return port; };

afterEach(() => { cleanup(); describePads([]); vi.unstubAllGlobals(); });

describe.each([['numbers with gaps', withGaps], ['the standard mapping', closed]])('a described pad with %s', (_name, press) => {
  it.each(Object.keys(GAPS))('has %s in a game and on our screens', control => {
    describePads(describedPads(CONTROLLERS));
    const raw = press(control);
    expect(gameHears(raw, portFor(raw))).toEqual([control]);
    expect(screenHears(raw)).toEqual([control]);
  });
  it.each(Object.keys(AXES))('has the D-pad %s in a game, and as the same stick on our screens', control => {
    describePads(describedPads(CONTROLLERS));
    const raw = press(control);
    expect(gameHears(raw, portFor(raw))).toEqual([control]);
    expect(standardPad(raw).axes).toEqual(AXES[control]);
    expect(screenHears(raw)).toEqual([]);
  });
  it.each([['a', 'select'], ['b', 'back'], ['start', 'select'], ['up', 'up'], ['right', 'right']])('gives the arcade menu %s as %s', (control, intent) => {
    describePads(describedPads(CONTROLLERS));
    let frame;
    vi.stubGlobal('requestAnimationFrame', callback => { frame = callback; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const onIntent = vi.fn();
    renderHook(() => useArcadeInput({ onIntent, getGamepads: () => [null, press(control)] }));
    frame();
    expect(onIntent.mock.calls).toEqual([[intent]]);
  });
  it('is named right by the controller check and reaches the screen host at the standard places', () => {
    describePads(describedPads(CONTROLLERS));
    expect(describePress(readPads([press('start')].map(standardPad))[0])).toBe('Start');
    vi.stubGlobal('navigator', { getGamepads: () => [press('start'), null] });
    expect(getActiveGamepads()[0].buttons.findIndex(button => button.pressed)).toBe(9);
  });
  it('was never misread by the readers that use only A, B and the stick', () => {
    expect([...gamepadKeyEdges(new Set(), [press('a')]).pressed]).toEqual(['Enter']);
    expect([...gamepadKeyEdges(new Set(), [press('b')]).pressed]).toEqual(['Escape']);
    expect([...padPressed([press('a')])]).toEqual([0]);
    for (const control of ['x', 'y', 'l', 'r', 'select', 'start']) expect([...gamepadKeyEdges(new Set(), [press(control)]).pressed, ...padPressed([press(control)])]).toEqual([]);
  });
});

it('leaves the browser’s own answer alone, which EmulatorJS reads', () => {
  describePads(describedPads(CONTROLLERS));
  const raw = withGaps('start');
  const getGamepads = () => [raw];
  vi.stubGlobal('navigator', { getGamepads });
  standardPads();
  expect(navigator.getGamepads).toBe(getGamepads);
  expect(raw.buttons.findIndex(button => button.pressed)).toBe(11);
  expect(raw.mapping).toBe('');
});

it('guesses nothing: a pad no entry matches, and an entry without button names, stay as they are', () => {
  const stranger = { ...withGaps('start'), id: 'Stranger' };
  describePads(describedPads(CONTROLLERS));
  expect(standardPad(stranger)).toBe(stranger);
  expect(portFor(stranger)[SEMANTIC_INDEX.start].value2).toBe('START');
  const onlyStick = [{ ...CONTROLLERS[0], gamepad: { up: 'LEFT_STICK_Y:-1' } }];
  expect(describedPads(onlyStick)).toEqual([]);
  expect(describedPads([{ match: '(', gamepad: { start: 'SELECT' } }, { gamepad: { start: 'SELECT' } }])).toEqual([]);
  expect(describedPads(undefined)).toEqual([]);
});

it('binds each port for its own pad: another pad beside the described one keeps the usual bindings', () => {
  const ports = buildEjsControls({});
  const bind = padBinder(CONTROLLERS);
  bind(withGaps('start'), ports[0]);
  bind(sameMaker('start'), ports[1]);
  expect(gameHears(withGaps('start'), ports[0])).toEqual(['start']);
  for (const control of Object.keys(SEMANTIC_INDEX)) expect(gameHears(sameMaker(control), ports[1])).toEqual([control]);
  // The described pad leaves and the other one takes its port.
  bind(sameMaker('start'), ports[0]);
  expect(ports[0]).toEqual(buildEjsControls({})[0]);
});

it('keeps what somebody chose or cleared in EmulatorJS’s menu, the keys, and the controls a console does not have', () => {
  const port = { 3: { value: 13, value2: 'GAMEPAD_19' }, 2: { value: 32, value2: '' }, 8: { value: 88, value2: 'BUTTON_1' } };
  padBinder(CONTROLLERS)(withGaps('a'), port);
  expect(port).toEqual({ 3: { value: 13, value2: 'GAMEPAD_19' }, 2: { value: 32, value2: '' }, 8: { value: 88, value2: 'BUTTON_1' } });
});

it('keeps a choice made during a game, though input.yml gives the same button to another pad', () => {
  const port = buildEjsControls({})[0];
  const bind = padBinder(CONTROLLERS);
  bind(sameMaker('start'), port);
  port[SEMANTIC_INDEX.start].value2 = 'RIGHT_STICK';
  port[SEMANTIC_INDEX.select].value2 = '';
  // Another pad connects, and every port is bound again.
  bind(sameMaker('start'), port);
  expect([port[SEMANTIC_INDEX.start].value2, port[SEMANTIC_INDEX.select].value2]).toEqual(['RIGHT_STICK', '']);
  // The described pad takes the port: the choice stays, and the rest follows the pad.
  bind(withGaps('start'), port);
  expect([port[SEMANTIC_INDEX.start].value2, port[SEMANTIC_INDEX.x].value2]).toEqual(['RIGHT_STICK', 'BUTTON_4']);
  bind(sameMaker('start'), port);
  expect([port[SEMANTIC_INDEX.start].value2, port[SEMANTIC_INDEX.x].value2]).toEqual(['RIGHT_STICK', GAMEPAD_DEFAULT[SEMANTIC_INDEX.x]]);
});

it('keeps every later choice for a control somebody had already set in an earlier game', () => {
  const port = buildEjsControls({})[0];
  const bind = padBinder(CONTROLLERS);
  port[SEMANTIC_INDEX.start].value2 = 'BUTTON_3';
  bind(sameMaker('start'), port);
  // Chosen now: what input.yml has for another pad, and then the usual one.
  for (const chosen of ['RIGHT_STICK', 'START']) {
    port[SEMANTIC_INDEX.start].value2 = chosen;
    for (const connects of [sameMaker, withGaps, sameMaker]) {
      bind(connects('start'), port);
      expect(port[SEMANTIC_INDEX.start].value2).toBe(chosen);
    }
  }
});

it('takes a binding left by an earlier game for its own when it is one of input.yml', () => {
  const port = buildEjsControls({})[0];
  port[SEMANTIC_INDEX.start].value2 = 'RIGHT_STICK';
  padBinder(CONTROLLERS)(sameMaker('start'), port);
  expect(port[SEMANTIC_INDEX.start].value2).toBe('START');
});

it('passes over an entry left empty', () => {
  expect(describedPads([null, ...CONTROLLERS])).toEqual(describedPads(CONTROLLERS));
  expect(describedPads(null)).toEqual([]);
  expect(() => padBinder([null, undefined])(withGaps('a'), buildEjsControls({})[0])).not.toThrow();
});

it('keeps the triggers and stick clicks of a pad described in part, and invents none where its own controls are', () => {
  describePads(describedPads([{ match: 'Partial', gamepad: { start: 'SELECT', select: 'START' } }]));
  const partial = place => standardPad(pad('Partial', '', 16, { here: place })('here')).buttons.flatMap((button, at) => (button.pressed ? [at] : []));
  for (const place of [6, 7, 10, 11]) expect(partial(place)).toEqual([place]);
  expect([partial(8), partial(9)]).toEqual([[9], [8]]);
  describePads(describedPads(CONTROLLERS));
  for (const control of ['l', 'r', 'select', 'start']) expect(screenHears(withGaps(control))).toEqual([control]);
});
