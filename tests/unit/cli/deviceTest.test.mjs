import { expect, it, vi } from 'vitest';
import { createScreen, runDeviceTest, until } from '../../../tools/cli/_deviceTest.mjs';

const refused = cause => Object.assign(new Error('It tried and could not.'), { cause });
const base = { out: 'out', read: async id => ({ id }), write: vi.fn(), makeDir: () => {}, browser: async () => ({ close: async () => {}, screenshot: async () => {} }) };

it('waits for a thing to be there, and presses it once', async () => {
  const send = vi.fn().mockRejectedValueOnce(refused('Nothing on the page has that name')).mockResolvedValue({ touched: 'Play' });
  await createScreen({ id: 'tablet', send }).touch('Play');
  expect(send).toHaveBeenCalledTimes(2);
  // A touch that may have happened is not given again.
  const lost = vi.fn().mockRejectedValue(new Error('It did not answer.'));
  await expect(createScreen({ id: 'tablet', send: lost }).touch('Play')).rejects.toThrow('did not answer');
  expect(lost).toHaveBeenCalledTimes(1);
});

it('says what it waited for', async () => {
  let now = 0;
  await expect(until(() => false, { within: 2_000, what: 'the board', clock: { now: () => now }, wait: async ms => { now += ms; } })).rejects.toThrow('Waited 2 s for the board');
});

it('names the step that failed, takes pictures and puts things back', async () => {
  const undone = vi.fn(), send = vi.fn(async () => ({ type: 'image/png', data: '' }));
  const load = async () => ({ devices: ['tablet'], default: async ({ step, after, screen }) => {
    after(undone);
    await step('first', async () => {});
    expect(() => screen('piano')).toThrow(/not in this test/);
    await step('second', async () => { throw new Error('no board'); });
    await step('third', async () => {});
  } });
  const result = await runDeviceTest({ ...base, file: 'x', load, send });
  expect(result).toMatchObject({ ok: false, pictures: ['out/failed-tablet.png'], steps: [{ step: 'first', ok: true }, { step: 'second', ok: false, error: 'no board' }] });
  expect(undone).toHaveBeenCalledOnce();
  expect(await runDeviceTest({ ...base, file: 'x', send, load: async () => ({ devices: ['tablet'], default: async () => {} }) })).toMatchObject({ ok: true, steps: [] });
});

it('holds each screen for the length of the test, and lets it go after everything is put back', async () => {
  const sent = [], send = async (id, action, { params } = {}) => { sent.push([id, action, params]); if (id === 'tv' && action === 'hold') throw Object.assign(new Error('This device does not take that command.'), { answer: { state: 'unsupported' } }); return {}; };
  const load = async () => ({ devices: ['tablet', 'tv'], default: async ({ screen, after }) => { after(() => screen('tablet').key('back')); } });
  expect(await runDeviceTest({ ...base, file: 'x', send, load })).toMatchObject({ ok: true });
  expect(sent).toEqual([['tablet', 'hold', { seconds: 1800 }], ['tv', 'hold', { seconds: 1800 }], ['tablet', 'key', { key: 'back' }], ['tablet', 'hold', { seconds: 0 }]]);
  const busy = async () => { throw Object.assign(new Error('Somebody is using it.'), { answer: { state: 'in_use' } }); };
  expect(await runDeviceTest({ ...base, file: 'x', send: busy, load })).toMatchObject({ ok: false });
});

it('reads the edges of the chess board as chords and as notes, from either side', async () => {
  const { keysFor } = await import('../../devices/chess-tablet-piano.mjs');
  const files = [...'abcdefgh'], white = [8, 7, 6, 5, 4, 3, 2, 1].flatMap(rank => files.map(file => `${file}${rank} — wP`));
  const names = ['C5', 'E4', 'B4', 'D4', 'F4', 'A4', 'C4', 'G4'], rows = ['G2', 'A3', 'D3', 'B3', 'G3', 'F2', 'E3', 'B2'];
  expect(keysFor('e2', { squares: white, files: names, ranks: rows })).toEqual([65, 52]);
  expect(keysFor('e2', { squares: [...white].reverse(), files: names, ranks: rows })).toEqual([62, 57]);
  expect(keysFor('a8', { squares: white, files: ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'Bb'], ranks: ['maj', 'm', '7', '6', 'dim', 'aug', 'sus2', 'sus4'] })).toEqual([48, 52, 55]);
  expect(() => keysFor('a8', { squares: white, files: Array(8).fill(''), ranks: rows })).toThrow(/edges/);
});
