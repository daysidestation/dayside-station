import { describe, it, expect, vi } from 'vitest';
import { Device } from './Device.mjs';

const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };

describe('Device.foregroundKiosk', () => {
  it('asks the content control to bring its kiosk window up and passes on the answer', async () => {
    const contentControl = { foreground: vi.fn(async () => ({ ok: true, attached: true, relaunched: true })) };
    const device = new Device({ id: 'tablet' }, { contentControl }, { logger });
    await expect(device.foregroundKiosk()).resolves.toEqual({ ok: true, attached: true, relaunched: true });
    expect(contentControl.foreground).toHaveBeenCalledTimes(1);
  });

  it('says so when the content control cannot do it', async () => {
    const device = new Device({ id: 'tv' }, { contentControl: {} }, { logger });
    await expect(device.foregroundKiosk()).resolves.toMatchObject({ ok: false });
    const bare = new Device({ id: 'speaker' }, {}, { logger });
    await expect(bare.foregroundKiosk()).resolves.toMatchObject({ ok: false });
  });
});
