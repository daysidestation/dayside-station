import { it, expect, vi } from 'vitest';
import { createServer } from 'node:http';
import { EventEmitter } from 'node:events';
import { WebSocketEventBus } from '#adapters/eventbus/WebSocketEventBus.mjs';
import { MQTTSelectorAdapter } from '#adapters/hardware/mqtt-selector/MQTTSelectorAdapter.mjs';
import { MqttActionAdapter } from '#adapters/hardware/MqttActionAdapter.mjs';
import { inspectBrokerInputs, inspectBoundBrokerInputs } from '#composition/access/brokerInventory.mjs';
import { inspectRuntimeSurfaces } from '#composition/access/surfaceCatalog.mjs';

it('inspects the running WS listener and leaves its legacy dispatch opaque', async () => {
  const bus = new WebSocketEventBus({ path:'/live', logger:{} });
  const server = createServer();
  await bus.start(server);
  try {
    expect(bus.surfaceInventory()).toEqual({
      mounted:[{ channel:'ws', surfaceId:'unattributed-ws', operation:'upgrade /live' }],
      opaque:[{ channel:'ws', parentPath:'/live', reason:'legacy_topic_dispatch' }],
    });
  } finally { await bus.stop(); }
  expect(bus.surfaceInventory().mounted).toEqual([]);
});

it('tracks current broker acknowledgements and refuses to certify legacy or unknown inputs', async () => {
  const client = () => Object.assign(new EventEmitter(), { connected:false, subscribe:vi.fn(), end:(...args) => args[2]?.() });
  const dial = client();
  const buttons = client();
  const ambience = new MqttActionAdapter({ brokerUrl:'mqtt://broker', controller:{ handleAction() {} },
    topics:['dial'], connect:() => dial, logger:{} });
  const selector = new MQTTSelectorAdapter({ host:'broker' }, { logger:{}, connect:() => buttons,
    selectors:[{mqtt_topic:'button', equipment:'bike', buttons:{}}] });
  const read = () => inspectBrokerInputs('home', [selector, ambience]);
  selector.init();
  ambience.start();
  try {
    expect(read().opaque.map(r => r.status)).toEqual(['offline','offline']);
    for (const c of [buttons,dial]) { c.connected = true; c.emit('connect'); }
    expect(read().opaque.map(r => r.status)).toEqual(['ungranted','ungranted']);
    buttons.subscribe.mock.calls[0][1](null, [{topic:'button',qos:0}]);
    dial.subscribe.mock.calls[0][2](null, [{topic:'dial',qos:128}]);
    expect(read()).toEqual({ mounted:[], opaque:[
      {channel:'mqtt', householdId:'home', operation:'subscribe button', reason:'legacy_broker_input', status:'granted'},
      {channel:'mqtt', householdId:'home', operation:'subscribe dial', reason:'legacy_broker_input', status:'ungranted'},
    ] });
    dial.emit('connect');
    dial.subscribe.mock.calls[0][2](null, [{topic:'dial',qos:0}]);
    expect(read().opaque[1].status).toBe('ungranted');
    const failed = inspectRuntimeSurfaces({ mounted:[], opaque:[] }, new Map([['mqtt', () => inspectBrokerInputs('home',[{}])]]));
    expect(failed.opaque).toContainEqual({channel:'mqtt', reason:'runtime_inventory_unavailable'});
  } finally { selector.close(); await ambience.stop(); }
});


it('observes configured household input identity independently of acknowledgement', () => {
  const selector = { surfaceId: 'household-mqtt', channel: 'mqtt', operation: 'subscribe households/home/button' };
  const entries = new Map([['button', selector]]);
  let status = 'offline';
  const inputs = { householdId: 'home', entries, sensor: { subscriptionStatus: () => [] },
    selector: { subscriptionStatus: () => [{ topic: 'button', status }] }, closed: false };
  for (const current of ['offline', 'ungranted', 'granted']) {
    status = current;
    const report = inspectBoundBrokerInputs(inputs);
    expect(report.mounted).toEqual([{ ...selector, householdId: 'home', status }]);
    expect(report.opaque).toHaveLength(status === 'granted' ? 0 : 1);
  }
  expect(inspectBoundBrokerInputs({ ...inputs, closed: true }).mounted).toEqual([]);
});
