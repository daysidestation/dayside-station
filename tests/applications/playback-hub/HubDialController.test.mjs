import { describe, expect, it, vi } from 'vitest';
import { HubDialController } from '../../../__app_modules/media/media-library/server/application/playback-hub/HubDialController.mjs';
import { HubConfig } from '../../../__app_modules/media/media-library/server/domain/playback-hub/entities/HubConfig.mjs';
import { HubDevice } from '../../../__app_modules/media/media-library/server/domain/playback-hub/entities/HubDevice.mjs';
import { SlotPosition } from '../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/SlotPosition.mjs';
import { SlotColor } from '../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/SlotColor.mjs';
import { SlotClass } from '../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/SlotClass.mjs';
import { VolumeBounds } from '../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/VolumeBounds.mjs';

function setup(status) {
  const device = new HubDevice({
    position: new SlotPosition(1), color: new SlotColor('red'), mac: 'AA:BB:CC:00:30:07',
    class: new SlotClass('private'), volumeBounds: new VolumeBounds({ default: 30, min: 0, max: 60 }),
    extras: { controls: { mqtt_topic: 'dial/action', default_content: 'plex:595104', actions: { toggle: 'toggle', up: 'volume_up', down: 'volume_down', stop: 'volume_stop' } } },
  });
  const configRepository = { getConfig: vi.fn(async () => new HubConfig({ devices: [device] })) };
  const gateway = { getStatus: vi.fn(async () => [{ position: 1, paused: status.paused, playing: status.playing, now_playing: status.now_playing, volume: 30 }]), playback: vi.fn(async () => ({ ok: true })) };
  const sendHubCommand = { execute: vi.fn(async () => ({ applied: ['red'], skipped: [] })) };
  return { device, gateway, sendHubCommand, controller: new HubDialController({ configRepository, gateway, sendHubCommand }) };
}

describe('HubDialController', () => {
  it('pauses active playback and resumes paused playback', async () => {
    const active = setup({ playing: true, paused: false, now_playing: { queue: { source: 'plex', id: '1' } } });
    await active.controller.handleAction('dial/action', 'toggle');
    expect(active.gateway.playback).toHaveBeenCalledWith(1, 'pause');

    const paused = setup({ playing: false, paused: true, now_playing: { queue: { source: 'plex', id: '1' } } });
    await paused.controller.handleAction('dial/action', 'toggle');
    expect(paused.gateway.playback).toHaveBeenCalledWith(1, 'play');
  });

  it('starts configured default content when idle', async () => {
    const { controller, sendHubCommand } = setup({ playing: false, paused: false, now_playing: null });
    await controller.handleAction('dial/action', 'toggle');
    expect(sendHubCommand.execute).toHaveBeenCalledWith({ action: 'play', target: 'red', contentId: 'plex:595104' });
  });

  it('moves volume in the configured direction and ignores unknown topics', async () => {
    const { controller, gateway } = setup({});
    await controller.handleAction('dial/action', 'up');
    expect(gateway.playback).toHaveBeenCalledWith(1, 'volume', { volume: 32 });
    await expect(controller.handleAction('other/action', 'up')).resolves.toBe(false);
  });
});
