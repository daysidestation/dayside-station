import { expect, it } from 'vitest';
import { keepsScreen, staysHere } from './moving.mjs';
import { validContexts } from './contexts.mjs';

const own = actions => ({ schema: 'controlTarget', version: 1, payload: { activityId: 'a', actions } });
const keeps = contexts => keepsScreen([{ id: 'a', contexts }]);

it('an activity that lists its actions without move keeps the screen', () => {
  expect([keeps([staysHere('a')]), keeps([own(['pause'])])]).toEqual([true, true]);
  expect([keeps([own(['pause', 'move'])]), keeps([own(['pause']), own(['move'])])]).toEqual([false, false]);
});

it('one that says nothing about itself does not', () => {
  expect([keeps([]), keeps(undefined), keepsScreen(), keeps([staysHere('another')])]).toEqual([false, false, false, false]);
});

it('is a context every activity may carry', () => {
  expect(validContexts({ schema: 'game.session', contexts: [staysHere('a')] })).toBe(true);
});
