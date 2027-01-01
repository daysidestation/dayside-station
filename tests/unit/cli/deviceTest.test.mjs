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
