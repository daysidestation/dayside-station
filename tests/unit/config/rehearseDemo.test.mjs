/** What the rehearsal decides without a browser: whom it refuses, what it compares, and what it reports. */
import { describe, expect, it, vi } from 'vitest';
import { cannotPlay, compare, demoAt, deservesAnotherTry, isRestartNoise, main, reportText } from '../../../tools/config/rehearse-demo.mjs';
import { ACTORS } from '../../../tools/config/rehearse-demo-actors.mjs';
import { readYaml } from '../../../tools/config/demo/retakeFolder.mjs';

const station = (body, ok = true) => vi.fn(async () => ({ ok, json: async () => body }));

describe('the address', () => {
  it('is asked whether it is a demo, and only its origin is used', async () => {
    const asks = station({ demo: true });
    await expect(demoAt('https://demo.example.com/admin?x=1', asks)).resolves.toBe('https://demo.example.com');
    expect(asks).toHaveBeenCalledTimes(1);
    expect(asks.mock.calls[0]).toMatchObject(['https://demo.example.com/api/v1/auth/context', { redirect: 'error' }]);
  });
  it.each([['a household of its own', { householdName: 'Home' }], ['a station that says something else', { demo: 'true' }]])('is refused for %s', async (_who, context) => {
    await expect(demoAt('https://home.example.com', station(context))).rejects.toThrow('not a demo household');
  });
  it('is refused when it does not answer, leads elsewhere or is no address', async () => {
    await expect(demoAt('https://a.example.com', station({ demo: true }, false))).rejects.toThrow('does not answer');
    await expect(demoAt('https://a.example.com', vi.fn(async () => { throw new TypeError('redirect'); }))).rejects.toThrow('does not answer');
    for (const wrong of [undefined, 'demo', 'file:///etc', 'https://olive:secret@demo.example.com']) {
      const asks = station({ demo: true });
      await expect(demoAt(wrong, asks)).rejects.toThrow();
      expect(asks).not.toHaveBeenCalled();
    }
  });
});

describe('the command', () => {
  it('takes no password as an argument, and says where it belongs', async () => {
    await expect(main(['--url', 'https://demo.example.com', '--password', 'x'])).rejects.toThrow('--password');
    vi.stubGlobal('fetch', station({ demo: true }));
    try { await expect(main(['--url', 'https://demo.example.com'], { env: {} })).rejects.toThrow('DEMO_PASSWORD'); } finally { vi.unstubAllGlobals(); }
  });
});

describe('before and after', () => {
  const house = (robin, mickey = { silver: 5 }) => ({ robin: { name: 'Robin', values: robin }, mickey: { name: 'Mickey', values: mickey } });
  it('finds nothing when only the promised things changed', () => {
    expect(compare(house({ silver: 31, gold: 6.3 }), house({ silver: 33, gold: 6.3 }), { 'robin.silver': 2 })).toEqual([]);
    expect(compare(house({ silver: 0.1 }), house({ silver: 0.3 }), { 'robin.silver': 0.2 })).toEqual([]);
    expect(compare(house({ foods: 1 }), house({ foods: 4 }), { 'robin.foods': 'more' })).toEqual([]);
    expect(compare(house({ seconds: 238 }), house({ seconds: 0 }), { 'robin.seconds': 'less' })).toEqual([]);
  });
  it('names a promise that was not kept, one kept twice, and a change nobody promised', () => {
    expect(compare(house({ silver: 31 }), house({ silver: 31 }), { 'robin.silver': 2 })).toEqual(['Robin, silver: 31 to 31, should be +2']);
    expect(compare(house({ silver: 31 }), house({ silver: 35 }), { 'robin.silver': 2 })).toEqual(['Robin, silver: 31 to 35, should be +2']);
    expect(compare(house({ silver: 31 }), house({ silver: 31 }, { silver: 6 }))).toEqual(['Mickey, silver: 5 to 6, should be the same']);
    expect(compare(house({ foods: 1 }), house({ foods: 1 }), { 'robin.foods': 'more' })).toEqual(['Robin, foods: 1 to 1, should be more']);
  });
  it('does not take something that cannot be read for unchanged', () => {
    const { mickey, ...without } = house({ silver: 1 });
    expect(compare({ ...without, mickey }, without)).toEqual(['Mickey, silver: 5 to nothing, should be the same']);
    expect(compare(without, { ...without, mickey })).toEqual(['Mickey, silver: nothing to 5, should be the same']);
    expect(compare(without, without, { 'olive.foods': 2 })).toEqual(['olive.foods could not be read']);
  });
});

describe('a scene whose numbers differ', () => {
  const at = (silver, workouts) => ({ robin: { name: 'Robin', values: { silver } }, household: { name: 'The household', values: { workouts } } });
  const result = (over) => ({ checks: [{ ok: true }, { ok: false, numbers: true }], before: at(31, 0), after: at(33, 0), retake: at(39, 1), ...over });
  it('is played once more when the demo\'s own day may have gone on', () => expect(deservesAnotherTry(result())).toBe(true));
  it.each([
    ['nothing failed', { checks: [{ ok: true }] }],
    ['a step failed as well', { checks: [{ ok: false }, { ok: false, numbers: true }] }],
    ['what the take changed is still there', { retake: at(33, 1) }],
    ['the household could not be read again', { retake: null }],
  ])('is not when %s', (_why, over) => expect(deservesAnotherTry(result(over))).toBe(false));
});

it('only a refused or lost request during a restart is left out of the errors', () => {
  const text = 'Failed to load resource: the server responded with a status of 409 (Conflict)';
  expect(isRestartNoise({ restarting: true, text })).toBe(true);
  expect(isRestartNoise({ restarting: false, text })).toBe(false);
  expect(isRestartNoise({ restarting: true, text: 'TypeError: cannot read properties of undefined' })).toBe(false);
});

it('the report says what failed and why, with every number', () => {
  const values = (silver) => ({ robin: { name: 'Robin', values: { silver } } });
  const played = {
    id: 'jobs', name: 'Jobs | pay', ends: 'Two more silver.', passed: false, reasons: ['the job is paid: 31 to 31'], seconds: 95, restartErrors: 3,
    checks: [{ what: 'the list is printed', ok: true, detail: '' }, { what: 'the job is paid', ok: false, detail: '31 to 31' }],
    before: values(31), after: values(33), errors: [{ window: '/bank', text: 'TypeError: x', times: 2 }],
  };
  const text = reportText({ url: 'https://demo.example.com', version: 'abc1234', startedAt: 'today', seconds: 125, scenes: [played, cannotPlay('kitchen', 'The station does not offer this scene.')] });
  for (const line of ['**2 of 2 scenes failed.** https://demo.example.com, version abc1234, today, 2 min 5 s.', '| Jobs \\| pay | FAILED: the job is paid: 31 to 31 | 1 min 35 s |',
    '| kitchen | FAILED: The station does not offer this scene. | 0 min 0 s |', '- yes: the list is printed', '- **NO**: the job is paid (31 to 31)', '| Robin | silver | 31 | 33 | ? |', '- /bank: TypeError: x (2 times)']) expect(text.split('\n')).toContain(line);
});

it('the actors have learned every scene of the demo, cue by cue', () => {
  const { scenes } = readYaml('__docs/configuration/demo/data/household/hardware/virtual-devices.example.yml');
  expect(Object.keys(ACTORS)).toEqual(scenes.map(({ id }) => id));
  for (const { id, cues } of scenes) expect(ACTORS[id].cues, id).toHaveLength(cues.length);
});
