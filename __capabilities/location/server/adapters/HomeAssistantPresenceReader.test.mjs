import { describe, expect, it, vi } from 'vitest';
import { HomeAssistantPresenceReader } from './HomeAssistantPresenceReader.mjs';

const reader = getState => new HomeAssistantPresenceReader({ gateway: () => ({ getState }) });

describe('HomeAssistantPresenceReader', () => {
  it.each([
    ['home', 'home'],
    ['not_home', 'away'],
    ['Office', 'away'],
  ])('reads tracker state %s as %s', async (state, expected) => {
    const result = await reader(async () => ({ state })).read({ tracker: 'person.parent_a' });
    expect(result.state).toBe(expected);
  });

  it.each(['unknown', 'unavailable', '', null])('reads tracker state %j as unknown', async (state) => {
    expect((await reader(async () => ({ state })).read({ tracker: 'device_tracker.phone' })).state).toBe('unknown');
  });

  it('reads a missing entity as unknown', async () => {
    expect(await reader(async () => null).read({ tracker: 'person.parent_a' })).toMatchObject({ state: 'unknown', detail: 'not_found' });
  });

  it('reads a failed request as unknown', async () => {
    const result = await reader(async () => { throw new Error('ECONNREFUSED'); }).read({ tracker: 'person.parent_a' });
    expect(result).toMatchObject({ state: 'unknown', detail: 'read_failed' });
  });

  it('reads as unknown when there is no gateway', async () => {
    const result = await new HomeAssistantPresenceReader({ gateway: () => null }).read({ tracker: 'person.parent_a' });
    expect(result).toMatchObject({ state: 'unknown', detail: 'no_gateway' });
  });

  it('refuses anything but a person or device tracker', async () => {
    let asked = false;
    const result = await reader(async () => { asked = true; return { state: 'home' }; }).read({ tracker: 'input_boolean.always_home' });
    expect(result).toMatchObject({ state: 'unknown', detail: 'unsupported_tracker' });
    expect(asked).toBe(false);
  });

  it('reads quietly with a bounded timeout (its caller logs, once)', async () => {
    const getState = vi.fn(async () => ({ state: 'home' }));
    await new HomeAssistantPresenceReader({ gateway: () => ({ getState }) }).read({ tracker: 'person.parent_a' });
    expect(getState).toHaveBeenCalledWith('person.parent_a', { quiet: true, timeoutMs: 5000 });
  });

  it('gives up on a read that hangs', async () => {
    const reader = new HomeAssistantPresenceReader({ gateway: () => ({ getState: () => new Promise(() => {}) }), timeoutMs: 20 });
    expect(await reader.read({ tracker: 'person.parent_a' })).toMatchObject({ state: 'unknown', detail: 'timeout' });
  });
});

