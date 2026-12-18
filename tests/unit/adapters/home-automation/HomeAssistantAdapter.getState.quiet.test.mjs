import { describe, it, expect, vi } from 'vitest';
import { HomeAssistantAdapter } from "../../../../__capabilities/home-control/server/adapters/homeassistant/HomeAssistantAdapter.mjs";

function adapter(get) {
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
  const httpClient = { get: vi.fn(get), post: vi.fn() };
  return { logger, httpClient, ha: new HomeAssistantAdapter({ baseUrl: 'http://ha', token: 'tok' }, { httpClient, logger }) };
}

describe('HomeAssistantAdapter.getState options', () => {
  it('logs a failed read at error by default', async () => {
    const t = adapter(async () => { throw Object.assign(new Error('404'), { code: 'ERR_BAD_REQUEST' }); });
    expect(await t.ha.getState('person.a')).toBeNull();
    expect(t.logger.error).toHaveBeenCalledWith('ha.api.error', expect.any(Object));
  });

  it('a quiet read leaves the error log to its caller', async () => {
    const t = adapter(async () => { throw new Error('ECONNREFUSED'); });
    expect(await t.ha.getState('person.a', { quiet: true })).toBeNull();
    expect(t.logger.error).not.toHaveBeenCalled();
  });

  it('passes a per-read timeout to the HTTP client', async () => {
    const t = adapter(async () => ({ data: { entity_id: 'person.a', state: 'home' } }));
    await t.ha.getState('person.a', { timeoutMs: 5000 });
    expect(t.httpClient.get.mock.calls[0][1]).toMatchObject({ timeout: 5000 });
  });
});
