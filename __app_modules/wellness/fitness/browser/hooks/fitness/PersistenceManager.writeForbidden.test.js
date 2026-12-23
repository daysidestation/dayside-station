import { describe, it, expect, vi } from 'vitest';
import { PersistenceManager } from './PersistenceManager.js';

function validSession() {
  const now = Date.now();
  return {
    sessionId: 'fs_20260528194117',
    startTime: now - 600000,
    endTime: now,
    durationMs: 600000,
    roster: [{ userId: 'user_2' }],
    timeline: { series: { 'user_2:hr': Array.from({ length: 100 }, () => 120) }, timebase: { tickCount: 100 } },
  };
}

describe('PersistenceManager — a client the server refuses to let write', () => {
  it('stops trying after a 403, gives up the lock and says so loudly', async () => {
    const calls = [];
    const persistApi = vi.fn(async (url, body, method) => {
      calls.push(`${method} ${url}`);
      if (url.endsWith('save_session')) throw new Error('HTTP 403: Forbidden - {"error":"Client not authorized to write sessions"}');
      return { granted: true, leader: 'me' };
    });
    const pm = new PersistenceManager({ persistApi });

    pm.persistSession(validSession(), { force: true });
    await pm.whenLastSaveSettled();
    expect(pm.writeForbidden).toBe(true);
    expect(calls).toContain('DELETE api/v1/fitness/session_lock');

    const before = calls.length;
    const again = pm.persistSession(validSession(), { force: true });
    await pm.whenLastSaveSettled();
    expect(again).toBe(false);
    expect(calls.length).toBe(before); // no lock claim, no save
  });

  it('keeps retrying after an ordinary failure', async () => {
    const persistApi = vi.fn(async (url) => {
      if (url.endsWith('save_session')) throw new Error('HTTP 500');
      return { granted: true, leader: 'me' };
    });
    const pm = new PersistenceManager({ persistApi });
    pm.persistSession(validSession(), { force: true });
    await pm.whenLastSaveSettled();
    expect(pm.writeForbidden).toBe(false);
    expect(pm.persistSession(validSession(), { force: true })).toBe(true);
  });
});
