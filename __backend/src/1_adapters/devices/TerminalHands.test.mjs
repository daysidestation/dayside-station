// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { exposeMachines } from '../../../../frontend/src/lib/operatorMachines.js';
import { TerminalHands } from './TerminalHands.mjs';

let sent, hands;
beforeEach(() => {
  sent = [];
  const send = vi.fn(async (id, action, params) => {
    sent.push([action, params]);
    // The page's own answer to the script, as the terminal gives it.
    return { state: 'done', result: action === 'eval' ? { value: await window.eval(params.js) } : { did: action } };
  });
  hands = new TerminalHands({ reports: { send } });
  document.body.innerHTML = '<button>Play</button><button>Play again</button><button disabled>Stop</button>';
  Element.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
});
const run = (action, params = {}) => hands.run('gym', action, params, { timeoutMs: 1 });

it('presses what has the words, where the page says it is', async () => {
  expect(await run('touch', { name: 'Play', ms: 800 })).toEqual({ state: 'done', result: { touched: 'Play' } });
  expect(sent.at(-1)).toEqual(['touch', { at: { x: 0.5, y: 0.5 }, ms: 800 }]);
  expect((await run('page')).result.controls.map(({ name }) => name)).toEqual(['Play', 'Play again', 'Stop']);
  sent = [];
  expect(await run('touch', { name: 'Stop' })).toEqual({ state: 'failed', error: 'It is on the page, but switched off' });
  expect((await run('touch', { name: 'Pla' })).error).toMatch(/More than one.*Play \| Play again/);
  expect(sent.map(([action]) => action)).toEqual(['eval', 'eval']);
});

it('gives the terminal the test-mode script with the page, so it never opens without it', async () => {
  expect((await run('open', { path: '/fitness', test: true, rehearse: true })).result).toEqual({ did: 'open', test: true });
  expect(sent).toEqual([['open', { path: '/fitness', rehearse: true, js: expect.stringContaining('__daysideTestMode') }]]);
});

it('reads and moves the machines a page names, and says what there is otherwise', async () => {
  let gear = 1;
  const gone = exposeMachines({ gearbox: { read: () => ({ gear }), actions: { shift: to => { gear = to; return 'ok'; } } } });
  expect((await run('state')).result).toEqual({ machines: { gearbox: { state: { gear: 1 }, moves: ['shift'] } } });
  expect((await run('move', { machine: 'gearbox', move: 'shift', value: 3 })).result).toEqual({ answer: 'ok', state: { gear: 3 }, moves: ['shift'] });
  expect((await run('move', { machine: 'gearbox', move: 'constructor' })).error).toMatch(/no move.*shift/);
  expect((await run('state', { machine: 'brakes' })).error).toMatch(/It has: gearbox/);
  gone();
  expect((await run('state')).result).toEqual({ machines: {} });
});

it('passes on that the terminal did not answer', async () => {
  hands = new TerminalHands({ reports: { send: async () => ({ state: 'no_answer', fetched: false }) } });
  for (const [action, params] of [['page'], ['touch', { name: 'Play' }], ['measure', { seconds: 1 }], ['open', { path: '/', test: true }]]) expect((await run(action, params)).state).toBe('no_answer');
});
