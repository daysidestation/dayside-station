import { expect, it, vi } from 'vitest';
import { HubControls } from '../../domain/playback-hub/value-objects/HubControls.mjs';
import { HubDialController } from './HubDialController.mjs';

it.each([['next', 'next'], ['toggle', 'pause']])('routes a button mapped to %s on its own speaker', async (mapping, expected) => {
  const controls = HubControls.parse({
    mqtt_topic: 'dial', default_content: 'plex:1', actions: { toggle: mapping },
  });
  const device = { controls, color: { value: 'blue' }, position: { value: 2 } };
  const gateway = {
    getStatus: vi.fn().mockResolvedValue([{ slot: 2, playing: true }]),
    playback: vi.fn().mockResolvedValue({ ok: true }),
  };
  const controller = new HubDialController({
    configRepository: { getConfig: async () => ({ devices: [device] }) },
    gateway, sendHubCommand: { execute: vi.fn() }, logger: {},
  });

  await controller.handleAction('dial', 'toggle');
  expect(gateway.playback).toHaveBeenCalledExactlyOnceWith(2, expected);
  if (mapping === 'next') expect(gateway.getStatus).not.toHaveBeenCalled();
});
