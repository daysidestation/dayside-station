import { afterEach, expect, it, vi } from 'vitest';
import { bindControls } from './controls.js';

const capable = { capabilities: { deviceControl: true } };
const options = { deviceId: 'fake-a', canControl: () => true, mix: null };
afterEach(() => vi.useRealTimers());

it('refuses late grants after disposal', async () => {
  const pending = Promise.withResolvers(), api = vi.fn(() => pending.promise);
  const old = bindControls({ ...options, api });
  old.dispose();
  pending.resolve(capable);
  await old.ready;
  expect(await old.ports.power('off')).toBe('denied');
  expect(api).toHaveBeenCalledTimes(1);
});

it.each([null, '', 'browser:fake'])('has no device commands for %s', async deviceId => {
  const api = vi.fn();
  const binding = bindControls({ ...options, deviceId, api });
  await binding.ready;
  expect(await binding.ports.power('on')).toBe('unsupported');
  expect(api).not.toHaveBeenCalled();
});

it('only checks capability on mount and serializes explicit commands', async () => {
  const press = Promise.withResolvers();
  const api = vi.fn().mockResolvedValueOnce(capable).mockReturnValueOnce(press.promise);
  const binding = bindControls({ ...options, deviceId: 'fake/a', api });
  expect(binding.canPower()).toBe(false);
  await binding.ready;
  expect(binding.canPower()).toBe(true);
  expect(await binding.ports.power('toggle')).toBe('unsupported');
  expect(api.mock.calls).toEqual([['api/v1/device/fake%2Fa']]);
  const first = binding.ports.power('on');
  expect(await binding.ports.power('off')).toBe('busy');
  expect(api).toHaveBeenLastCalledWith('api/v1/device/fake%2Fa/on');
  press.resolve({ ok: true });
  expect(await first).toBe('ok');
});

it('rechecks the current owner before each command', async () => {
  let allowed = true;
  const api = vi.fn().mockResolvedValue(capable);
  const binding = bindControls({ ...options, api, canControl: () => allowed });
  await binding.ready;
  allowed = false;
  expect(binding.canPower()).toBe(false);
  expect(await binding.ports.power('off')).toBe('denied');
  expect(await binding.powerOff()).toMatchObject({ ok: false });
  expect(api).toHaveBeenCalledTimes(1);
});

it('does not offer or execute unsupported power', async () => {
  const api = vi.fn().mockResolvedValue({});
  const binding = bindControls({ ...options, api });
  await binding.ready;
  expect(binding.canPower()).toBe(false);
  expect(await binding.ports.power('off')).toBe('unsupported');
  expect(api).toHaveBeenCalledTimes(1);
});

it('preserves backend refusal details for queue shutdown during lookup', async () => {
  const pending = Promise.withResolvers();
  const api = vi.fn().mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce({ status: 409, body: { code: 'call', error: 'In call' } });
  const binding = bindControls({ ...options, api });
  expect(await binding.powerOff()).toMatchObject({ ok: false, code: 'call', error: 'In call' });
  expect(api).toHaveBeenLastCalledWith('api/v1/device/fake-a/off');
  pending.resolve(capable);
  await binding.ready;
});

it.each([[403, 'denied'], [409, 'busy'], [500, 'failed']])('reports HTTP %i without retrying commands', async (status, result) => {
  const api = vi.fn().mockResolvedValueOnce(capable).mockRejectedValueOnce({ status });
  const binding = bindControls({ ...options, api });
  await binding.ready;
  expect(await binding.ports.power('off')).toBe(result);
  expect(api).toHaveBeenCalledTimes(2);
});

it('retries transient lookups and cancels scheduled retries on disposal', async () => {
  vi.useFakeTimers();
  const api = vi.fn().mockRejectedValue(new Error('offline'));
  const binding = bindControls({ ...options, api });
  await vi.advanceTimersByTimeAsync(5000);
  expect(api).toHaveBeenCalledTimes(2);
  binding.dispose();
  await binding.ready;
  expect(vi.getTimerCount()).toBe(0);
});

it('uses the current mix for normalized levels and mute without overwriting the level', async () => {
  const mix = { deviceId: options.deviceId, apply: vi.fn().mockResolvedValue({ ok: true }) };
  const { ports } = bindControls({ ...options, api: vi.fn().mockResolvedValue(capable), mix });
  expect(mix.apply).not.toHaveBeenCalled();
  expect(await ports.setVolume(NaN)).toBe('failed');
  for (const level of [-1, 2, 0.4]) expect(await ports.setVolume(level)).toBe('ok');
  for (const muted of [true, true, false]) expect(await ports.mute(muted)).toBe('ok');
  expect(mix.apply.mock.calls.map(([value]) => value)).toEqual([
    ...[0, 100, 40].map(level => ({ channel: 'master', level })),
    ...[true, true, false].map(muted => ({ channel: 'master', muted })),
  ]);
});

it('rejects a grant for a different device even for a pending cast', async () => {
  const api = vi.fn().mockResolvedValue({ ...capable, id: 'fake-b' });
  const binding = bindControls({ ...options, api });
  await binding.ready;
  expect(binding.canPower()).toBe(false);
  expect(await binding.ports.power('off')).toBe('denied');
  expect(await binding.powerOff()).toMatchObject({ ok: false });
  expect(api).toHaveBeenCalledTimes(1);
});
