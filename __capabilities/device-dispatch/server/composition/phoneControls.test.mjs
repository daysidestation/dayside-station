import { describe, it, expect, vi } from 'vitest';
import { createPhoneTargetAccess } from './phoneControls.mjs';

const SPEAKER = 'speaker-blue';
const SCREEN = 'den-tv';

function setup({ hubLanes = [{ color: { value: 'blue' }, mac: 'mac-1' }] } = {}) {
  const devices = new Map([
    [SPEAKER, { hasCapability: () => false }],
    [SCREEN, { screenPath: '/screen/den', hasCapability: (c) => c === 'contentControl' }],
    ['bare-tv', { screenPath: '/screen/bare', hasCapability: () => false }],
  ]);
  const speakers = { config: vi.fn(async () => ({ ok: true })), transport: vi.fn(async () => ({ ok: true })) };
  const screens = { transport: vi.fn(async () => ({ ok: true })) };
  const fleet = { volume: vi.fn(async () => ({ result: { ok: true } })) };
  const access = createPhoneTargetAccess({
    devices,
    colorOf: (id) => (id.startsWith('speaker-') ? id.slice(8) : null),
    hubConfig: async () => ({ devices: hubLanes }),
    speakers, screens, fleet,
  });
  return { ...access, speakers, screens, fleet };
}

const control = (action, params, target = SPEAKER) => ({ target, action, params, dispatchId: 'cmd-1' });

describe('phone controls — volume presets', () => {
  it.each([[25], [50], [80]])('sets a hub speaker to the preset level %i through the hub', async (level) => {
    const { phoneControl, speakers, fleet } = setup();
    await expect(phoneControl(control('volume', { level }))).resolves.toEqual({ ok: true });
    expect(speakers.config).toHaveBeenCalledWith(SPEAKER, { setting: 'volume', value: level, commandId: 'cmd-1' });
    expect(fleet.volume).not.toHaveBeenCalled();
  });

  it('sets a screen through the fleet volume, not the speaker service', async () => {
    const { phoneControl, speakers, fleet } = setup();
    await expect(phoneControl(control('volume', { level: 40 }, SCREEN))).resolves.toEqual({ ok: true });
    expect(fleet.volume).toHaveBeenCalledWith(SCREEN, 40, { viaLegacyRoute: false });
    expect(speakers.config).not.toHaveBeenCalled();
  });

  it.each([[-1], [101], [12.5], ['50'], [undefined]])('refuses level %j as invalid_control without calling anything', async (level) => {
    const { phoneControl, speakers, fleet } = setup();
    await expect(phoneControl(control('volume', { level }))).resolves.toEqual({ ok: false, refused: true, reason: 'invalid_control' });
    expect(speakers.config).not.toHaveBeenCalled();
    expect(fleet.volume).not.toHaveBeenCalled();
  });

  it('a target with no volume service is unsupported_control', async () => {
    const { phoneControl } = createPhoneTargetAccess({
      devices: new Map([[SPEAKER, {}]]), colorOf: () => 'blue', speakers: null, screens: null, fleet: null,
    });
    await expect(phoneControl(control('volume', { level: 20 }))).resolves.toMatchObject({ reason: 'unsupported_control' });
  });
});

describe('phone controls — next, previous and seek', () => {
  it.each([
    ['next', {}, { action: 'skipNext' }],
    ['previous', {}, { action: 'skipPrev' }],
    ['seek-forward', { seconds: 30 }, { action: 'seekRel', value: 30 }],
    ['seek-back', { seconds: 10 }, { action: 'seekRel', value: -10 }],
  ])('%s on a hub speaker goes to the speaker transport', async (action, params, expected) => {
    const { phoneControl, speakers, screens } = setup();
    await phoneControl(control(action, params));
    expect(speakers.transport).toHaveBeenCalledWith(SPEAKER, { ...expected, commandId: 'cmd-1' });
    expect(screens.transport).not.toHaveBeenCalled();
  });

  it('on a screen the same command goes to the screen session control', async () => {
    const { phoneControl, speakers, screens } = setup();
    await phoneControl(control('seek-back', { seconds: 15 }, SCREEN));
    expect(screens.transport).toHaveBeenCalledWith(SCREEN, { action: 'seekRel', value: -15, commandId: 'cmd-1' });
    expect(speakers.transport).not.toHaveBeenCalled();
  });

  it('returns the service result unchanged', async () => {
    const { phoneControl, screens } = setup();
    screens.transport.mockResolvedValueOnce({ ok: false, refused: true, reason: 'nothing_playing' });
    await expect(phoneControl(control('next', {}, SCREEN))).resolves.toEqual({ ok: false, refused: true, reason: 'nothing_playing' });
  });

  it.each([[0], [-5], [Infinity], [undefined]])('refuses seek seconds %j as invalid_control', async (seconds) => {
    const { phoneControl, speakers } = setup();
    await expect(phoneControl(control('seek-forward', { seconds }))).resolves.toMatchObject({ reason: 'invalid_control' });
    expect(speakers.transport).not.toHaveBeenCalled();
  });

  it('refuses an unknown action, such as power, as unsupported_control', async () => {
    const { phoneControl, speakers } = setup();
    await expect(phoneControl(control('power', {}))).resolves.toEqual({ ok: false, refused: true, reason: 'unsupported_control' });
    expect(speakers.transport).not.toHaveBeenCalled();
  });
});

describe('phone controls — addressable targets', () => {
  it('a hub speaker needs a paired lane in the current hub configuration', async () => {
    expect(await setup().phoneTargetAvailable(SPEAKER)).toBe(true);
    expect(await setup({ hubLanes: [{ color: { value: 'blue' }, mac: null }] }).phoneTargetAvailable(SPEAKER)).toBe(false);
    expect(await setup({ hubLanes: [{ color: { value: 'red' }, mac: 'm' }] }).phoneTargetAvailable(SPEAKER)).toBe(false);
  });

  it('a screen needs a screen path and contentControl; an unknown id is never addressable', async () => {
    const { phoneTargetAvailable } = setup();
    expect(await phoneTargetAvailable(SCREEN)).toBe(true);
    expect(await phoneTargetAvailable('bare-tv')).toBe(false);
    expect(await phoneTargetAvailable('nope')).toBe(false);
  });
});
