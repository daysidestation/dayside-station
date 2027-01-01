// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { faultsScript, lookScript, measureScript } from './pageHands.mjs';

it('samples animation frames on the page window after serialization', async () => {
  const times = [10, 30, 100];
  const page = { requestAnimationFrame: callback => callback(times.shift()) };
  const measure = new Function('window', 'performance', 'document', 'requestAnimationFrame',
    'return ' + measureScript({ seconds: 0.1 }));
  const result = await measure(page, { now: () => 0 }, document, undefined);
  expect(result).toMatchObject({ seconds: 0.1, fps: 20, slowFrames: 1, longestFrameMs: 70 });
});

it('uses the screen window for text inspection after serialization', () => {
  const run = new Function('window', 'document', 'location', 'NodeFilter', 'getComputedStyle',
    'return ' + faultsScript({}));
  const body = { innerText: 'ready' };
  const page = { body, documentElement: {}, createTreeWalker(target, type) {
    expect(target).toBe(body);
    expect(type).toBe(window.NodeFilter.SHOW_TEXT);
    return { nextNode: () => null };
  } };
  expect(run(window, page, { pathname: '/' }, undefined, undefined).faults).toEqual([]);
});

const look = what => (0, eval)(lookScript(what));
/** jsdom lays nothing out, so each thing says where it is. */
function at(el, x, y, w = 100, h = 40) { el.getBoundingClientRect = () => ({ left: x, top: y, width: w, height: h }); }

beforeEach(() => {
  Object.assign(window, { innerWidth: 1000, innerHeight: 500 });
  document.body.innerHTML = '<button id="a">Play chess</button><button id="b">Play</button><button id="c" disabled>Resign</button><div data-square="e2" aria-label="e2 — wP"></div><button id="far">Far away</button>';
  at(document.querySelector('#a'), 0, 0); at(document.querySelector('#b'), 200, 0); at(document.querySelector('#c'), 400, 0);
  at(document.querySelector('[data-square]'), 450, 230); at(document.querySelector('#far'), 0, 900);
});

it('says what can be pressed and where, as parts of the page', () => {
  const page = look({ has: 'button' });
  expect(page.controls).toEqual([{ name: 'Play chess', x: 0.05, y: 0.04 }, { name: 'Play', x: 0.25, y: 0.04 }, { name: 'Resign', x: 0.45, y: 0.04, off: true }, { name: 'e2 — wP', x: 0.5, y: 0.5 }]);
  expect(page.has).toEqual(['Play chess', 'Play', 'Resign', 'Far away']);
});

it('takes the whole name before a part of it, and never guesses between two', () => {
  expect(look({ wanted: 'play' })).toEqual({ name: 'Play', x: 0.25, y: 0.04 });
  expect(look({ wanted: 'chess' }).name).toBe('Play chess');
  expect(look({ wanted: 'pl' })).toEqual({ error: 'several', names: ['Play chess', 'Play'] });
  expect(look({ css: '[data-square="e2"]' })).toMatchObject({ x: 0.5, y: 0.5 });
  expect(look({ wanted: 'Resign' })).toEqual({ error: 'off', name: 'Resign' });
  expect(look({ wanted: 'Quit' })).toMatchObject({ error: 'not_found' });
  expect(look({ css: '[[' })).toEqual({ error: 'bad_selector' });
});

it('brings what is out of view into it, and does not press through what lies over it', () => {
  const far = document.querySelector('#far');
  far.scrollIntoView = () => at(far, 0, 200);
  expect(look({ wanted: 'Far away' })).toEqual({ name: 'Far away', x: 0.05, y: 0.44 });
  const veil = document.createElement('dialog');
  document.elementFromPoint = () => veil;
  expect(look({ wanted: 'Far away' }).error).toBe('covered');
  delete document.elementFromPoint;
});

it('takes words as words', () => {
  expect(look({ wanted: '"});document.title="x";({"' }).error).toBe('not_found');
  expect(document.title).toBe('');
});
