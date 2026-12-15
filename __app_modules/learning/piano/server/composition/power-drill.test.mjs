// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createPianoPowerDrill } from './power-drill.mjs';

describe('createPianoPowerDrill', () => {
  it('asks the running bridge supervisor, read at each call', async () => {
    const supervisor = { drillPianoPower: vi.fn(async () => ({ ok: true, drillId: 'abcd0123', offMs: 90_000 })) };
    let running = null;
    const drill = createPianoPowerDrill({ getSupervisor: () => running });
    expect(await drill('piano-tablet')).toMatchObject({ ok: false, code: 'DRILL_UNAVAILABLE' });
    running = supervisor;
    expect(await drill('piano-tablet')).toEqual({ ok: true, drillId: 'abcd0123', offMs: 90_000 });
    expect(supervisor.drillPianoPower).toHaveBeenCalledWith('piano-tablet');
  });
});
