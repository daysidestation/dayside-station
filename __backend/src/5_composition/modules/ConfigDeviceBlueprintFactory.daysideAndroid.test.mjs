import { describe, expect, it, vi } from 'vitest';
import { ConfigDeviceBlueprintFactory } from './ConfigDeviceBlueprintFactory.mjs';

const TOKEN = 'tok-super-secret';

function build({ auth = { 'piano-tablet': { host: 'kiosk.test', token: TOKEN } }, httpClient = { get() {}, post() {}, delete() {} } } = {}) {
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const configService = { getHouseholdAuth: vi.fn(() => auth) };
  const made = name => vi.fn((config, deps) => ({ made: name, config, deps }));
  const factories = {
    daysideAndroid: made('daysideAndroid'),
    daysideAndroidVolume: made('daysideAndroidVolume'),
    adb: made('adb'),
  };
  const factory = new ConfigDeviceBlueprintFactory({
    httpClient,
    configService,
    daysideHost: 'https://dayside.test',
    factories,
    logger,
  });
  return { factory, factories, configService, logger, httpClient };
}

const content = {
  provider: 'dayside-android',
  host: 'kiosk.test',
  port: 8780,
  auth_ref: 'dayside-android',
};

describe('ConfigDeviceBlueprintFactory dayside-android provider', () => {
  it('builds the content adapter with the token for this device id', async () => {
    const { factory, factories, configService, httpClient, logger } = build();

    const blueprint = await factory.createBlueprint('piano-tablet', { content_control: content });

    expect(configService.getHouseholdAuth).toHaveBeenCalledWith('dayside-android');
    expect(factories.daysideAndroid).toHaveBeenCalledTimes(1);
    const [config, deps] = factories.daysideAndroid.mock.calls[0];
    expect(config).toEqual({
      host: 'kiosk.test',
      port: 8780,
      token: expect.any(Function),
      daysideHost: 'https://dayside.test',
    });
    expect(deps.httpClient).toBe(httpClient);
    expect(deps.adbAdapter).toBeNull();
    expect(blueprint.capabilities.contentControl.made).toBe('daysideAndroid');
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(TOKEN);
  });

  it('warns, without the token, when the auth file has no entry for the device', async () => {
    const { factory, factories, logger } = build({ auth: { 'other-tablet': { token: TOKEN } } });

    await factory.createBlueprint('piano-tablet', { content_control: content });

    expect(factories.daysideAndroid.mock.calls[0][0].token.read()).toBe('');
    expect(logger.warn).toHaveBeenCalledWith('deviceFactory.noAuthToken', {
      auth_ref: 'dayside-android', deviceId: 'piano-tablet',
    });
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(TOKEN);
  });

  it('ignores an inline token and says which device carries one, never its value', async () => {
    const { factory, factories, logger } = build();

    await factory.createBlueprint('piano-tablet', {
      content_control: { ...content, token: 'inline-content-token' },
      volume: { provider: 'dayside-android', token: 'inline-volume-token' },
    });

    expect(factories.daysideAndroid.mock.calls[0][0].token.read()).toBe(TOKEN);
    expect(factories.daysideAndroidVolume.mock.calls[0][0].token.read()).toBe(TOKEN);
    expect(logger.warn).toHaveBeenCalledWith('deviceFactory.inlineTokenIgnored', { deviceId: 'piano-tablet', block: 'content_control' });
    expect(logger.warn).toHaveBeenCalledWith('deviceFactory.inlineTokenIgnored', { deviceId: 'piano-tablet', block: 'volume' });
    expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/inline-(content|volume)-token/);
  });

  it('an inline token does not stand in for a missing auth entry', async () => {
    const { factory, factories } = build({ auth: {} });
    await factory.createBlueprint('piano-tablet', { content_control: { ...content, token: 'inline-content-token' } });
    expect(factories.daysideAndroid.mock.calls[0][0].token.read()).toBe('');
  });

  it('hands an ADB fallback to the adapter for the camera probe', async () => {
    const { factory, factories } = build();

    const blueprint = await factory.createBlueprint('piano-tablet', {
      content_control: { ...content, fallback: { provider: 'adb', host: 'kiosk.test', port: 5555 } },
    });

    expect(factories.adb).toHaveBeenCalledWith({ host: 'kiosk.test', port: 5555 }, expect.any(Object));
    expect(factories.daysideAndroid.mock.calls[0][1].adbAdapter.made).toBe('adb');
    expect(blueprint.capabilities.contentControl.made).toBe('daysideAndroid');
  });

  it('builds no content control without an http client', async () => {
    const { factory, factories, logger } = build({ httpClient: null });
    const blueprint = await factory.createBlueprint('piano-tablet', { content_control: content });
    expect(blueprint.capabilities.contentControl).toBeNull();
    expect(factories.daysideAndroid).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('deviceFactory.noHttpClient');
  });

  it('builds the volume adapter from the content control address and token', async () => {
    const { factory, factories } = build();

    const blueprint = await factory.createBlueprint('piano-tablet', {
      content_control: content,
      volume: { provider: 'dayside-android', stream: 3, cap: 60 },
    });

    expect(factories.daysideAndroidVolume).toHaveBeenCalledTimes(1);
    expect(factories.daysideAndroidVolume.mock.calls[0][0]).toEqual({
      host: 'kiosk.test', port: 8780, token: expect.any(Function), stream: 3,
    });
    expect(blueprint.capabilities.volumeControl.made).toBe('daysideAndroidVolume');
    expect(blueprint.descriptor.volumeCap).toBe(60);
  });

  it('refuses a dayside-android volume block on a device whose content control is another provider', async () => {
    const { factory, factories, logger } = build();

    const blueprint = await factory.createBlueprint('piano-tablet', {
      content_control: { provider: 'websocket', topic: 'panel' },
      volume: { provider: 'dayside-android' },
    });

    expect(blueprint.capabilities.volumeControl).toBeNull();
    expect(factories.daysideAndroidVolume).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('deviceFactory.volumeWithoutDaysideAndroidContent', {
      contentProvider: 'websocket',
    });
  });

  it('builds nothing for a content or volume provider it does not know', async () => {
    const { factory, factories, logger } = build();

    const blueprint = await factory.createBlueprint('panel', {
      content_control: { provider: 'retired-provider', host: 'panel.test', port: 2323 },
      volume: { provider: 'retired-provider' },
    });

    expect(blueprint.capabilities.contentControl).toBeNull();
    expect(blueprint.capabilities.volumeControl).toBeNull();
    expect(factories.daysideAndroid).not.toHaveBeenCalled();
    expect(factories.daysideAndroidVolume).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('deviceFactory.unsupportedContentProvider', { provider: 'retired-provider' });
    expect(logger.warn).toHaveBeenCalledWith('deviceFactory.unsupportedVolumeProvider', { provider: 'retired-provider' });
  });
});

describe('ConfigDeviceBlueprintFactory homeassistant volume provider', () => {
  const haBuild = ({ haGateway = { getState() {}, callService() {} } } = {}) => {
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const homeAssistantVolume = vi.fn((config, deps) => ({ made: 'homeAssistantVolume', config, deps }));
    const factory = new ConfigDeviceBlueprintFactory({ haGateway, factories: { homeAssistantVolume }, logger });
    return { factory, homeAssistantVolume, logger, haGateway };
  };

  it('builds the volume adapter for a media_player entity, with its cap', async () => {
    const { factory, homeAssistantVolume, haGateway } = haBuild();

    const blueprint = await factory.createBlueprint('livingroom-tv', {
      volume: { provider: 'homeassistant', entity: 'media_player.living_room_tv', cap: 40 },
    });

    expect(homeAssistantVolume).toHaveBeenCalledTimes(1);
    expect(homeAssistantVolume.mock.calls[0][0]).toEqual({ entity: 'media_player.living_room_tv' });
    expect(homeAssistantVolume.mock.calls[0][1].gateway).toBe(haGateway);
    expect(blueprint.capabilities.volumeControl.made).toBe('homeAssistantVolume');
    expect(blueprint.descriptor.volumeCap).toBe(40);
  });

  it('builds nothing without a media_player entity or an HA gateway', async () => {
    const missing = haBuild();
    const a = await missing.factory.createBlueprint('tv', { volume: { provider: 'homeassistant', entity: 'script.tv_volume' } });
    expect(a.capabilities.volumeControl).toBeNull();
    expect(missing.logger.warn).toHaveBeenCalledWith('deviceFactory.volumeWithoutMediaPlayer', { entity: 'script.tv_volume' });

    const noGateway = haBuild({ haGateway: null });
    const b = await noGateway.factory.createBlueprint('tv', { volume: { provider: 'homeassistant', entity: 'media_player.tv' } });
    expect(b.capabilities.volumeControl).toBeNull();
    expect(noGateway.homeAssistantVolume).not.toHaveBeenCalled();
  });

  it('passes no volume script to device_control: it is power only', async () => {
    const deviceControl = vi.fn((config) => ({ config }));
    const factory = new ConfigDeviceBlueprintFactory({ haGateway: {}, factories: { deviceControl }, logger: { warn() {} } });
    await factory.createBlueprint('tv', { device_control: { displays: { tv: {
      provider: 'homeassistant', on_script: 'script.on', off_script: 'script.off', volume_script: 'script.vol',
    } } } });
    expect(deviceControl.mock.calls[0][0].displays.tv).not.toHaveProperty('volume_script');
  });
});
