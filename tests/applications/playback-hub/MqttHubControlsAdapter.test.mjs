import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { MqttHubControlsAdapter } from '../../../__app_modules/media/media/server/adapters/playback-hub/MqttHubControlsAdapter.mjs';

function fakeClient() {
  const client = new EventEmitter();
  client.subscribe = vi.fn((_topics, _options, callback) => callback(null));
  client.end = vi.fn((_force, _options, callback) => callback());
  return client;
}

describe('MqttHubControlsAdapter', () => {
  it('subscribes configured topics, handles plain and JSON actions, and ignores retained messages', async () => {
    const client = fakeClient();
    const connect = vi.fn(() => client);
    const controller = { handleAction: vi.fn(async () => true), disconnect: vi.fn() };
    const adapter = new MqttHubControlsAdapter({ brokerUrl: 'mqtt://broker', topics: ['dial/action'], controller, connect });
    adapter.start();
    client.emit('connect');
    expect(client.subscribe).toHaveBeenCalledWith(['dial/action'], { qos: 0 }, expect.any(Function));
    client.emit('message', 'dial/action', Buffer.from('toggle'), { retain: false });
    client.emit('message', 'dial/action', Buffer.from('{"action":"brightness_stop"}'), { retain: false });
    client.emit('message', 'dial/action', Buffer.from('toggle'), { retain: true });
    await Promise.resolve();
    expect(controller.handleAction).toHaveBeenNthCalledWith(1, 'dial/action', 'toggle');
    expect(controller.handleAction).toHaveBeenNthCalledWith(2, 'dial/action', 'brightness_stop');
    expect(controller.handleAction).toHaveBeenCalledTimes(2);
    await adapter.stop();
    expect(controller.disconnect).toHaveBeenCalledOnce();
    expect(client.end).toHaveBeenCalledOnce();
  });
});
