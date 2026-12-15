import { describe, expect, it, vi } from 'vitest';
import { createPianoKioskIdleCheck, PIANO_KIOSK_HUMAN_EVENTS } from './PianoKioskIdleCheck.mjs';

/** A log store that answers by which event the query names. */
function store({ mount = null, unmount = null, active = false } = {}) {
  return vi.fn(async (logsql) => {
    if (logsql.includes('"game.mount" |')) return mount ? [{ _time: mount }] : [];
    if (logsql.includes('"game.unmount" |')) return unmount ? [{ _time: unmount }] : [];
    if (logsql.includes('_time:5m')) return active ? [{ _time: '2026-12-15T10:00:00Z' }] : [];
    throw new Error(`unexpected query ${logsql}`);
  });
}

describe('createPianoKioskIdleCheck (the piano-kiosk-idle.sh rule)', () => {
  it('is idle with no game mounted and nothing human in five minutes', async () => {
    const check = createPianoKioskIdleCheck({ queryLogs: store() });
    await expect(check()).resolves.toMatchObject({ gameOnScreen: false, childActive: false });
  });

  it('a game mounted with no unmount since is on screen', async () => {
    const check = createPianoKioskIdleCheck({ queryLogs: store({ mount: '2026-12-15T09:00:00Z' }) });
    await expect(check()).resolves.toMatchObject({ gameOnScreen: true, gameMountedAt: '2026-12-15T09:00:00Z' });
  });

  it('a game mounted and then unmounted is not on screen', async () => {
    const check = createPianoKioskIdleCheck({ queryLogs: store({ mount: '2026-12-15T09:00:00Z', unmount: '2026-12-15T09:10:00Z' }) });
    await expect(check()).resolves.toMatchObject({ gameOnScreen: false });
  });

  it('a game mounted again after an unmount is on screen', async () => {
    const check = createPianoKioskIdleCheck({ queryLogs: store({ mount: '2026-12-15T09:20:00Z', unmount: '2026-12-15T09:10:00Z' }) });
    await expect(check()).resolves.toMatchObject({ gameOnScreen: true });
  });

  it('any human-driven kiosk event in five minutes is a child at the piano', async () => {
    const check = createPianoKioskIdleCheck({ queryLogs: store({ active: true }) });
    await expect(check()).resolves.toMatchObject({ childActive: true });
  });

  it('asks the store exactly what the script asks it', async () => {
    const queryLogs = store();
    await createPianoKioskIdleCheck({ queryLogs })();
    const queries = queryLogs.mock.calls.map(([q]) => q);
    expect(queries).toContain('_time:2h AND context.app:piano-kiosk AND "game.mount" | sort by (_time desc) | limit 1');
    expect(queries).toContain('_time:2h AND context.app:piano-kiosk AND "game.unmount" | sort by (_time desc) | limit 1');
    expect(queries).toContain(`_time:5m AND context.app:piano-kiosk AND (${PIANO_KIOSK_HUMAN_EVENTS}) | limit 1`);
  });

  it('counts only human events: timers that fire at an empty room are left out', () => {
    for (const ev of ['chess.move', 'checkers.move', 'gate.attempt', 'game.mount', 'piano.history.flush']) {
      expect(PIANO_KIOSK_HUMAN_EVENTS).toContain(`"${ev}"`);
    }
    expect(PIANO_KIOSK_HUMAN_EVENTS).not.toMatch(/perf\.diagnostics|websocket/);
  });

  it('fails closed: a store it cannot read is an error, never idle', async () => {
    const check = createPianoKioskIdleCheck({ queryLogs: vi.fn(async () => { throw new Error('HTTP 502 from log store'); }) });
    await expect(check()).rejects.toThrow(/log store/);
  });

  it('needs a log store', () => {
    expect(() => createPianoKioskIdleCheck({})).toThrow(/queryLogs/);
  });
});
