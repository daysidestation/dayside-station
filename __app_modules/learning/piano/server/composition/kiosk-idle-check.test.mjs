import { describe, expect, it, vi } from 'vitest';
import { createPianoKioskIdleCheckForDevices } from './kiosk-idle-check.mjs';

function configService({ piano = { midi_wake: { device_id: 'piano-tablet' } }, sink = { enabled: true, url: 'http://logs.test:9428/insert/jsonline' } } = {}) {
  return {
    getHouseholdAppConfig: vi.fn(() => piano),
    get: vi.fn((key) => (key === 'logging.remoteSink' ? sink : undefined)),
  };
}

describe('createPianoKioskIdleCheckForDevices', () => {
  it('answers for the piano tablet by the piano idle rule', async () => {
    const queryLogs = vi.fn(async () => []);
    const check = createPianoKioskIdleCheckForDevices({ configService: configService(), queryFactory: () => queryLogs });
    await expect(check('piano-tablet')).resolves.toMatchObject({ gameOnScreen: false, childActive: false });
    expect(queryLogs).toHaveBeenCalled();
  });

  it('has no rule for any other device', async () => {
    const queryLogs = vi.fn(async () => []);
    const check = createPianoKioskIdleCheckForDevices({ configService: configService(), queryFactory: () => queryLogs });
    await expect(check('living-room-tv')).resolves.toBeNull();
    expect(queryLogs).not.toHaveBeenCalled();
  });

  it('takes the tablet from the bridge supervisor or screen sync when midi wake names none', async () => {
    const queryLogs = vi.fn(async () => []);
    const svc = configService({ piano: { screen_power_sync: { device_id: 'piano-tablet' } } });
    const check = createPianoKioskIdleCheckForDevices({ configService: svc, queryFactory: () => queryLogs });
    await expect(check('piano-tablet')).resolves.not.toBeNull();
  });

  it('fails closed for the piano tablet when there is no log store to read', async () => {
    const check = createPianoKioskIdleCheckForDevices({ configService: configService({ sink: { enabled: false } }) });
    await expect(check('piano-tablet')).rejects.toThrow(/log store/);
  });

  it('reads the log store the server ships its events to', () => {
    const queryFactory = vi.fn(() => vi.fn(async () => []));
    createPianoKioskIdleCheckForDevices({ configService: configService(), queryFactory });
    expect(queryFactory).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: 'http://logs.test:9428' }));
  });
});
