import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaylightAPI: api }));

import { readSpeakerRepair, startSpeakerRepair } from './speakerRepairClient.js';

const failure = (status, body) => Object.assign(new Error(`HTTP ${status}`), { status, body });

describe('the backend speaker repair', () => {
  beforeEach(() => api.mockReset());

  it('posts the tablet id and answers the episode', async () => {
    api.mockResolvedValue({ ok: true, episode: { id: 'e1' } });
    await expect(startSpeakerRepair('tablet-1')).resolves.toEqual({ ok: true, episode: { id: 'e1' } });
    expect(api).toHaveBeenCalledWith('api/v1/piano/speaker/repair', { deviceId: 'tablet-1' }, 'POST');
  });

  it('answers busy on a 409, and unavailable on a 404', async () => {
    api.mockRejectedValueOnce(failure(409, { ok: false, code: 'busy' }));
    await expect(startSpeakerRepair('t')).resolves.toMatchObject({ ok: false, code: 'busy' });
    api.mockRejectedValueOnce(failure(404));
    await expect(startSpeakerRepair('t')).resolves.toEqual({ ok: false, code: 'unavailable' });
    api.mockRejectedValueOnce(new Error('Network error'));
    await expect(startSpeakerRepair('t')).resolves.toMatchObject({ ok: false, code: 'request_failed' });
  });

  it('reads the status for the tablet', async () => {
    const status = { ok: true, phase: 'recovering', rung: 1, action: 'reconnect', steps: [], lastResult: null };
    api.mockResolvedValue(status);
    await expect(readSpeakerRepair('tablet 1')).resolves.toEqual(status);
    expect(api).toHaveBeenCalledWith('api/v1/piano/speaker/repair?deviceId=tablet%201');
    api.mockRejectedValueOnce(failure(404));
    await expect(readSpeakerRepair('t')).resolves.toEqual({ ok: false, code: 'unavailable' });
  });
});
