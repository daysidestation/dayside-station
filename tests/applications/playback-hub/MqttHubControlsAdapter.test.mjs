import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { MqttActionAdapter } from '../../../__backend/src/1_adapters/hardware/MqttActionAdapter.mjs';

function fakeClient() {
  const client = new EventEmitter();
  client.subscribe = vi.fn((_topics, _options, callback) => callback(null));
  client.end = vi.fn((_force, _options, callback) => callback());
  return client;
}

describe('MqttActionAdapter', () => {
  it('subscribes configured topics, handles plain and JSON actions, and ignores retained messages', async () => {
    const client = fakeClient();
    const connect = vi.fn(() => client);
    const controller = { handleAction: vi.fn(async () => true), disconnect: vi.fn() };
    const adapter = new MqttActionAdapter({ brokerUrl: 'mqtt://broker', topics: ['dial/action'], controller, connect });
    adapter.start();
    expect(connect).toHaveBeenCalledWith('mqtt://broker', expect.objectContaining({resubscribe:false}));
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

it('drops duplicate and malformed packets and clears gestures on connection loss', async () => {
  const client=fakeClient(); const controller={handleAction:vi.fn(),disconnect:vi.fn()};
  const adapter=new MqttActionAdapter({brokerUrl:'mqtt://broker',topics:['dial/action'],controller,connect:()=>client});
  adapter.start();client.emit('connect');
  client.emit('message','dial/action',Buffer.from('toggle'),{dup:true});
  client.emit('message','dial/action',Buffer.from('{invalid'),{});
  client.emit('message','dial/action',Buffer.from('{"action":42}'),{});
  client.emit('close');
  expect(controller.handleAction).not.toHaveBeenCalled();
  expect(controller.disconnect).toHaveBeenCalledOnce();
  await adapter.stop();
});

it('explicitly subscribes once per MQTT connection, including reconnect', async () => {
  const client=fakeClient();const connect=vi.fn(()=>client);
  const adapter=new MqttActionAdapter({brokerUrl:'mqtt://broker',topics:['dial/action'],controller:{handleAction:vi.fn()},connect});
  adapter.start();expect(connect).toHaveBeenCalledWith('mqtt://broker',expect.objectContaining({resubscribe:false}));
  client.emit('connect');expect(client.subscribe).toHaveBeenCalledTimes(1);
  client.emit('close');client.emit('connect');expect(client.subscribe).toHaveBeenCalledTimes(2);
  await adapter.stop();
});
