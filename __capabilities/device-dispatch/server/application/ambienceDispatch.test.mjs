import { describe, expect, it, vi } from 'vitest';
import { mapIntentToResponse } from './mapIntentToResponse.mjs';
import { dispatchResponse } from './responseHandlers.mjs';

describe('ambience dispatch', () => {
  it.each(['started', 'skipped', 'failed'])('reports %s', async status => {
    const startAmbience = vi.fn(async () => ({ status }));
    const response = mapIntentToResponse({ action: 'ambience', target: 'tv', params: { level: 'ambient' } });
    expect(await dispatchResponse(response, { startAmbience })).toMatchObject({ ok: status === 'started' });
    expect(startAmbience.mock.calls).toEqual([[{ target: 'tv', level: 'ambient' }]]);
  });

  it('passes only the intended room, public level and theme', async () => {
    const startAmbience = vi.fn(async () => ({ status: 'started' }));
    const response = mapIntentToResponse({ action: 'ambience', target: 'tv', params: { level: 'active', theme: 'christmas', force: true, target: 'other' } });
    await dispatchResponse(response, { startAmbience });
    expect(startAmbience.mock.calls).toEqual([[{ target: 'tv', level: 'active', theme: 'christmas' }]]);
  });

  it('reports unavailable service', async () => {
    const response = mapIntentToResponse({ action: 'ambience', target: 'tv', params: { level: 'silent' } });
    expect(await dispatchResponse(response, {})).toMatchObject({ ok: false, reason: expect.any(String) });
  });

  it.each(['art', 'showtime', undefined])('rejects invalid public level %s', level => {
    expect(() => mapIntentToResponse({ action: 'ambience', target: 'tv', params: { level } })).toThrow();
  });
});
