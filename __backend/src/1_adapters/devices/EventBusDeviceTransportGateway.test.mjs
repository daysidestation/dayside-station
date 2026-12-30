import { describe, expect, it, vi } from 'vitest';
import { EventBusDeviceTransportGateway } from './EventBusDeviceTransportGateway.mjs';
const expectedDestination = { ownerInstanceId: 'owner-tv', playbackRevision: 1, queueRevision: 2, sessionId: 'destination-session', contentId: null, queueItemId: null };
const receiptIdentity = { ...expectedDestination, playbackRevision: 2, queueRevision: 3, contentId: 'plex:a', queueItemId: 'entry-a' };
const startSnapshot = { sessionId: 'source-session', state: 'paused', currentItem: { contentId: 'plex:a', format: 'video' }, position: 4, queue: { items: [{ queueItemId: 'entry-a', contentId: 'plex:a', priority: 'queue' }], currentIndex: 0, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', shader: null, volume: 50, playbackRate: 1 }, meta: { ownerId: 'source', updatedAt: '2026-09-14T00:00:00.000Z' } };
const startFingerprint = 'handoff-v1:{"sessionId":"source-session","queue":{"items":[{"queueItemId":"entry-a","contentId":"plex:a","priority":"queue"}],"currentIndex":0,"executionOrder":["entry-a"]},"currentItem":{"contentId":"plex:a","format":"video"},"config":{"shuffle":false,"repeat":"off","shader":null,"volume":50,"playbackRate":1}}';
const startCommand = () => ({ targetDevice: 'tv-a', command: 'handoff', commandId: 'start-1', params: { version: 1, transferId: 'transfer-1', op: 'start', snapshot: startSnapshot, expectedDestination, positionPolicy: { kind: 'absolute', seconds: 4 } } });
const statusCommand = () => ({ targetDevice: 'tv-a', command: 'handoff', commandId: 'status-1', params: { version: 1, transferId: 'transfer-1', op: 'status' } });
const startedAck = (command, overrides = {}) => ({ deviceId: 'tv-a', commandId: command.commandId, ok: true, handoff: { transferId: 'transfer-1', phase: 'started', receipt: { transferId: 'transfer-1', phase: 'started', destination: { kind: 'device', id: 'tv-a', ownerInstanceId: 'owner-tv' }, identity: receiptIdentity, snapshotFingerprint: startFingerprint, actualPosition: 4, liveEdge: false, receiptId: 'receipt-1', ...overrides } } });

describe('EventBusDeviceTransportGateway', () => {
  it('arms correlation before publishing and resolves only the matching ack', async () => {
    let subscription;
    const eventBus = {
      subscribePattern: vi.fn((predicate, handler) => {
        subscription = { predicate, handler };
        return vi.fn();
      }),
      broadcast: vi.fn((topic, command) => {
        expect(subscription.predicate('device-ack:tv')).toBe(true);
        subscription.handler({ commandId: 'other', ok: true });
        subscription.handler({ commandId: command.commandId, ok: true, appliedAt: 'now', note: 'Still there' });
      }),
    };
    const gateway = new EventBusDeviceTransportGateway({ eventBus });
    const command = gateway.buildCommand({ targetDevice: 'tv', command: 'transport', commandId: 'cmd-1', params: { action: 'pause' } });

    await expect(gateway.sendCommand('tv', command)).resolves.toEqual({
      ok: true, commandId: 'cmd-1', appliedAt: 'now', note: 'Still there',
    });
    expect(eventBus.subscribePattern.mock.invocationCallOrder[0])
      .toBeLessThan(eventBus.broadcast.mock.invocationCallOrder[0]);
    expect(eventBus.broadcast).toHaveBeenCalledWith('screen:tv', command);
  });

  it('owns acknowledgement timeout settlement and cleanup', async () => {
    let timeout;
    const unsubscribe = vi.fn();
    const eventBus = {
      subscribePattern: vi.fn(() => unsubscribe),
      broadcast: vi.fn(),
    };
    const gateway = new EventBusDeviceTransportGateway({
      eventBus,
      setTimer: (callback, ms) => { timeout = { callback, ms }; return 7; },
      clearTimer: vi.fn(),
    });
    const command = gateway.buildCommand({ targetDevice: 'tv', command: 'transport', commandId: 'cmd-2', params: { action: 'pause' } });
    const result = gateway.sendCommand('tv', command, { timeoutMs: 1234 });
    expect(timeout.ms).toBe(1234);
    timeout.callback();
    await expect(result).resolves.toMatchObject({ ok: false, commandId: 'cmd-2', error: 'Timeout waiting for ack' });
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('does not let a generic receipt satisfy a handoff command, but projects its typed failure', async () => {
    let subscription;
    const eventBus = {
      subscribePattern: vi.fn((_predicate, handler) => { subscription = handler; return vi.fn(); }),
      broadcast: vi.fn((_topic, command) => {
        subscription({ commandId: command.commandId, ok: true });
        subscription({ commandId: command.commandId, ok: false, code: 'HANDOFF_UNSUPPORTED', handoff: {
          transferId: command.params.transferId, phase: 'failed', code: 'HANDOFF_UNSUPPORTED',
        } });
      }),
    };
    const gateway = new EventBusDeviceTransportGateway({ eventBus });
    const command = gateway.buildCommand({ targetDevice: 'tv', command: 'handoff', commandId: 'handoff-1', params: { version: 1, transferId: 'transfer-1', op: 'capture' } });
    await expect(gateway.sendCommand('tv', command)).resolves.toMatchObject({
      ok: false, commandId: 'handoff-1', code: 'HANDOFF_UNSUPPORTED',
      handoff: { transferId: 'transfer-1', phase: 'failed', code: 'HANDOFF_UNSUPPORTED' },
    });
  });

  it('ignores a started receipt bound to a wrong device, owner, or snapshot fingerprint', async () => {
    let subscription;
    const eventBus = {
      subscribePattern: vi.fn((_predicate, handler) => { subscription = handler; return vi.fn(); }),
      broadcast: vi.fn((_topic, command) => {
        subscription(startedAck(command, { destination: { kind: 'device', id: 'tv-wrong', ownerInstanceId: 'owner-wrong' }, identity: { ...receiptIdentity, ownerInstanceId: 'owner-wrong' }, snapshotFingerprint: 'wrong' }));
        subscription(startedAck(command));
      }),
    };
    const gateway = new EventBusDeviceTransportGateway({ eventBus });
    const command = gateway.buildCommand(startCommand());
    await expect(gateway.sendCommand('tv-a', command)).resolves.toMatchObject({ ok: true, handoff: { phase: 'started', receipt: { destination: { id: 'tv-a', ownerInstanceId: 'owner-tv' } } } });
  });

  it('ignores a route-bound receipt with the wrong current queue identity or live mode', async () => {
    let subscription;
    const eventBus = {
      subscribePattern: vi.fn((_predicate, handler) => { subscription = handler; return vi.fn(); }),
      broadcast: vi.fn((_topic, command) => {
        subscription(startedAck(command, { identity: { ...receiptIdentity, contentId: 'plex:wrong', queueItemId: 'entry-wrong' }, liveEdge: true }));
        subscription(startedAck(command));
      }),
    };
    const gateway = new EventBusDeviceTransportGateway({ eventBus });
    const command = gateway.buildCommand(startCommand());
    await expect(gateway.sendCommand('tv-a', command)).resolves.toMatchObject({ handoff: { receipt: { identity: { contentId: 'plex:a', queueItemId: 'entry-a' }, liveEdge: false } } });
  });

  it('ignores a status recovery receipt embedded for another device but accepts the correlated route', async () => {
    let subscription;
    const eventBus = {
      subscribePattern: vi.fn((_predicate, handler) => { subscription = handler; return vi.fn(); }),
      broadcast: vi.fn((_topic, command) => {
        subscription(startedAck(command, { destination: { kind: 'device', id: 'tv-wrong', ownerInstanceId: 'owner-tv' } }));
        subscription(startedAck(command));
      }),
    };
    const gateway = new EventBusDeviceTransportGateway({ eventBus });
    const command = gateway.buildCommand(statusCommand());
    await expect(gateway.sendCommand('tv-a', command)).resolves.toMatchObject({ handoff: { receipt: { destination: { kind: 'device', id: 'tv-a' } } } });
  });

  it('refuses malformed handoff before subscribing, timing, or publishing it', async () => {
    const eventBus = { subscribePattern: vi.fn(), broadcast: vi.fn() };
    const setTimer = vi.fn((callback) => { callback(); return 1; });
    const gateway = new EventBusDeviceTransportGateway({ eventBus, setTimer });
    await expect(gateway.sendCommand('tv-a', { ...startCommand(), params: { version: 2, transferId: 'transfer-1', op: 'capture' } })).resolves.toMatchObject({ ok: false, code: 'INVALID_ENVELOPE' });
    expect(eventBus.subscribePattern).not.toHaveBeenCalled();
    expect(eventBus.broadcast).not.toHaveBeenCalled();
    expect(setTimer).not.toHaveBeenCalled();
  });
});

describe('EventBusDeviceTransportGateway — wake-and-load screen slice (one topic, one ack wait)', () => {
  it('publishes a built command on screen:<id> and progress, only, on homeline:<id>', () => {
    const broadcastEvent = vi.fn();
    const gateway = new EventBusDeviceTransportGateway({ eventBus: {}, broadcastEvent });
    const envelope = gateway.buildCommand({ targetDevice: 'tv', command: 'queue', commandId: 'd-1', params: { op: 'play-now', contentId: 'plex:1' } });
    gateway.publishScreenCommand('tv', envelope);
    gateway.publishProgress({ deviceId: 'tv', dispatchId: 'd-1', step: 'load', status: 'done' });
    expect(broadcastEvent).toHaveBeenNthCalledWith(1, { topic: 'screen:tv', ...envelope });
    expect(broadcastEvent).toHaveBeenNthCalledWith(2, { topic: 'homeline:tv', type: 'wake-progress', dispatchId: 'd-1', step: 'load', status: 'done' });
  });

  it('awaits the ack on device-ack:<id> for exactly this command, and lets go of the topic afterwards', async () => {
    let predicate; let handler; const unsubscribe = vi.fn();
    const eventBus = { subscribePattern: vi.fn((p, h) => { predicate = p; handler = h; return unsubscribe; }) };
    const gateway = new EventBusDeviceTransportGateway({ eventBus });
    const pending = gateway.awaitCommandAck('tv', 'd-1', 4000);
    expect(predicate('device-ack:tv')).toBe(true);
    expect(predicate('device-ack:tv2')).toBe(false);
    expect(predicate('device-state:tv')).toBe(false);
    handler({ ok: true, commandId: 'other' });
    handler({ ok: true, commandId: 'd-1', appliedAs: 'add' });
    await expect(pending).resolves.toEqual({ ok: true, commandId: 'd-1', appliedAs: 'add' });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('rejects when no ack arrives in time, and lets go of the topic', async () => {
    const unsubscribe = vi.fn(); let fire;
    const gateway = new EventBusDeviceTransportGateway({
      eventBus: { subscribePattern: vi.fn(() => unsubscribe) },
      setTimer: (fn) => { fire = fn; return 1; }, clearTimer: () => {},
    });
    const pending = gateway.awaitCommandAck('tv', 'd-1', 4000);
    fire();
    await expect(pending).rejects.toThrow(/timed out after 4000ms/);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('shares its ack wait with sendCommand: both are the device-ack:<id> topic', async () => {
    const predicates = [];
    const eventBus = { subscribePattern: vi.fn((p) => { predicates.push(p); return () => {}; }), broadcast: vi.fn() };
    const gateway = new EventBusDeviceTransportGateway({ eventBus, setTimer: () => 1, clearTimer: () => {} });
    void gateway.sendCommand('tv', gateway.buildCommand({ targetDevice: 'tv', command: 'transport', commandId: 'c-1', params: { action: 'play' } }));
    void gateway.awaitCommandAck('tv', 'c-2', 4000);
    expect(predicates).toHaveLength(2);
    for (const p of predicates) { expect(p('device-ack:tv')).toBe(true); expect(p('homeline:tv')).toBe(false); }
  });

  it('says what the bus cannot do: null counts, null ack waits, no state observation', () => {
    const gateway = new EventBusDeviceTransportGateway({ eventBus: {} });
    expect(gateway.screenSubscriberCount('tv')).toBeNull();
    expect(gateway.awaitCommandAck('tv', 'd-1', 4000)).toBeNull();
    expect(gateway.canObserveDeviceState()).toBe(false);
  });

  it('counts the subscribers of screen:<id> and observes one device-state topic', () => {
    const unsubscribe = vi.fn();
    const eventBus = {
      getTopicSubscriberCount: vi.fn((topic) => (topic === 'screen:tv' ? 2 : 0)),
      subscribe: vi.fn(() => unsubscribe),
    };
    const gateway = new EventBusDeviceTransportGateway({ eventBus });
    const listener = vi.fn();
    expect(gateway.screenSubscriberCount('tv')).toBe(2);
    expect(gateway.canObserveDeviceState()).toBe(true);
    expect(gateway.subscribeDeviceState('tv', listener)).toBe(unsubscribe);
    expect(eventBus.subscribe).toHaveBeenCalledWith('device-state:tv', listener);
  });

  it('waitForStateChange ignores an unsure replay of a silent device\'s last snapshot', async () => {
    let handler;
    const eventBus = { subscribePattern: vi.fn((_p, h) => { handler = h; return () => {}; }) };
    const gateway = new EventBusDeviceTransportGateway({ eventBus });
    const waited = gateway.waitForStateChange('tv', (snap) => snap.state === 'stopped', 1000);
    handler({ deviceId: 'tv', reason: 'unsure', snapshot: { state: 'stopped' } });
    let settled = false; waited.then(() => { settled = true; }, () => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    handler({ deviceId: 'tv', reason: 'change', snapshot: { state: 'stopped' } });
    await expect(waited).resolves.toEqual({ state: 'stopped' });
  });

  it('publishDeviceState carries ageMs through to the bus', () => {
    const broadcast = vi.fn();
    const gateway = new EventBusDeviceTransportGateway({ eventBus: { broadcast } });
    gateway.publishDeviceState({ deviceId: 'tv', snapshot: { state: 'idle' }, reason: 'unsure', ts: '2026-12-22T12:00:00.000Z', ageMs: 25000 });
    expect(broadcast).toHaveBeenCalledWith('device-state:tv', expect.objectContaining({ reason: 'unsure', ageMs: 25000 }));
    gateway.publishDeviceState({ deviceId: 'tv', snapshot: { state: 'idle' }, reason: 'offline' });
    expect(broadcast.mock.calls[1][1]).not.toHaveProperty('ageMs');
  });

  it('deliverQueue goes on screen:<id> and waits on the shared ack', async () => {
    const broadcastEvent = vi.fn(); let handler;
    const eventBus = { subscribePattern: vi.fn((_p, h) => { handler = h; return () => {}; }) };
    const gateway = new EventBusDeviceTransportGateway({ eventBus, broadcastEvent });
    const done = gateway.deliverQueue({ deviceId: 'tv', commandId: 'q-1', params: { op: 'play-now', contentId: 'plex:1' }, awaitAck: true });
    expect(broadcastEvent).toHaveBeenCalledWith(expect.objectContaining({ topic: 'screen:tv', commandId: 'q-1' }));
    handler({ ok: true, commandId: 'q-1' });
    await expect(done).resolves.toMatchObject({ ok: true });
  });
});

it('forwards a paused active scene to the presence listener', () => {
  let handler; const listener = vi.fn();
  const gateway = new EventBusDeviceTransportGateway({eventBus:{onClientMessage: fn => {handler=fn;}}});
  gateway.subscribeScreenPresence(listener);
  const scene = {kind:'active',ref:'art:quiet',paused:true,ready:true};
  handler('client',{type:'screen.presence',deviceId:'tv',active:true,playing:false,scene});
  expect(listener).toHaveBeenCalledWith(expect.objectContaining({scene}));
});

it('drops malformed scene fields rather than claiming a safe state', () => {
  let handler; const listener = vi.fn();
  const gateway = new EventBusDeviceTransportGateway({eventBus:{onClientMessage: fn => {handler=fn;}}});
  gateway.subscribeScreenPresence(listener);
  handler('client',{type:'screen.presence',deviceId:'tv',active:true,playing:false,scene:{kind:'home',ready:'yes'}});
  expect(listener.mock.calls[0][0]).not.toHaveProperty('scene');
});

it('forwards a valid scene visit identity', () => {
  let handler;const listener=vi.fn();
  const gateway=new EventBusDeviceTransportGateway({eventBus:{onClientMessage:fn=>{handler=fn;}}});
  gateway.subscribeScreenPresence(listener);
  handler('client',{type:'screen.presence',deviceId:'tv',active:true,playing:false,scene:{kind:'active',ref:'art:quiet',visitId:'visit-a',ready:true}});
  expect(listener).toHaveBeenCalledWith(expect.objectContaining({scene:expect.objectContaining({visitId:'visit-a'})}));
});

it('rejects malformed scene visit identifiers', () => {
  let handler;const listener=vi.fn();
  const gateway=new EventBusDeviceTransportGateway({eventBus:{onClientMessage:fn=>{handler=fn;}}});
  gateway.subscribeScreenPresence(listener);
  for (const visitId of ['',42,'x'.repeat(129)]) handler('client',{type:'screen.presence',deviceId:'tv',active:true,scene:{kind:'active',ready:true,visitId}});
  expect(listener.mock.calls.every(([message])=>!message.scene)).toBe(true);
});

it('passes on the app a screen names, and only well-formed parts of it', () => {
  let handler; const listener = vi.fn();
  const gateway = new EventBusDeviceTransportGateway({eventBus:{onClientMessage: fn => {handler=fn;}}});
  gateway.subscribeScreenPresence(listener);
  const say = app => { handler('client',{type:'screen.presence',deviceId:'tv',active:true,scene:{kind:'other',ready:true,app}}); return listener.mock.lastCall[0].scene; };
  expect(say({id:'party-games',sessionId:'s1',title:'Jeopardy',extra:1})).toEqual({kind:'other',ready:true,app:{id:'party-games',sessionId:'s1',title:'Jeopardy'}});
  expect(say({id:'party-games',sessionId:42})).toEqual({kind:'other',ready:true,app:{id:'party-games'}});
  for (const app of [null,'x',{sessionId:'s1'}]) expect(say(app)).toEqual({kind:'other',ready:true});
});
