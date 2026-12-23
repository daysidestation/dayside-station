import { describe, expect, it, vi, beforeEach } from 'vitest';
import { recordPlaybackProgress } from './recordPlaybackProgress.js';

const mocks = vi.hoisted(() => ({ api: vi.fn(), log: vi.fn() }));
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: mocks.api }));
vi.mock('./playbackLogger.js', () => ({ playbackLog: mocks.log }));

const payload = { type: 'plex', assetId: 'plex:1', seconds: 10, percent: 5 };

describe('recordPlaybackProgress during a server restart', () => {
  beforeEach(() => { mocks.api.mockReset(); mocks.log.mockReset(); });

  it('play.log.failed is not logged for a restart failure', async () => {
    mocks.api.mockRejectedValue(Object.assign(new Error('HTTP 502'), { status: 502, transient: true, restart: true }));
    await recordPlaybackProgress(payload, { completion: true });
    expect(mocks.log).not.toHaveBeenCalled();
  });

  it.each([
    Object.assign(new Error('HTTP 500'), { status: 500, restart: false }),
    Object.assign(new Error('HTTP 503'), { status: 503, transient: true, restart: false }),
    new Error('boom'),
  ])('still logs $message', async (error) => {
    mocks.api.mockRejectedValue(error);
    await recordPlaybackProgress(payload);
    expect(mocks.log).toHaveBeenCalledWith('play.log.failed', expect.objectContaining({ message: error.message }), { level: 'warn' });
  });
});
