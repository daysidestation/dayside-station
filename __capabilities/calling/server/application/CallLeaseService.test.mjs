import { describe, expect, it, vi } from 'vitest';
import { CallLeaseService } from "./CallLeaseService.mjs";
import { CallVolumeHold } from "./CallVolumeHold.mjs";

const kinds = {
  call: { view: id => ({ open: `videocall/${id}` }), holdsVolume: true, keepsVolume: false, camera: true },
  screen: { view: id => ({ display: `app:screen-view/${id}` }), holdsVolume: false, keepsVolume: true, camera: false },
};
const device = overrides => ({
  screenPath: '/screen/living-room',
  getState: vi.fn(async () => ({ power: { state: 'off' }, content: { currentUrl: '/screen/home' } })),
  powerOff: vi.fn(async () => ({ ok: true })), powerOn: vi.fn(async () => ({ ok: true })),
  setScreen: vi.fn(async () => ({ ok: true })),
  reboot: vi.fn(async () => ({ ok: true })), prepareForContent: vi.fn(async () => ({ ok: true })),
  loadContent: vi.fn(async () => ({ ok: true })), ...overrides,
});
let sequence = 0;
const testPorts = ({ now = () => Date.now(), after = () => () => {}, wait = async () => {} } = {}) => ({
  clock: { now },
  scheduler: { after, wait },
  identityIssuer: {
    newCallId: () => `call-${++sequence}`,
    newDispatchId: () => `dispatch-${++sequence}`,
    newTvPeerId: () => `tv-${++sequence}`,
    newCredential: () => `credential-${++sequence}`,
  },
});
const make = (dev = device(), logger = { info() {}, warn() {} }) => {
  const wake = { execute: vi.fn(async () => ({ ok: true, coldWake: true, steps: { power: { ok: true } } })) };
  const service = new CallLeaseService({ kinds, deviceService: { get: id => id === 'tv' ? dev : null }, wakeAndLoadService: wake,
    logger, ...testPorts() });
  return { service, dev, wake };
};

describe('CallLeaseService', () => {
  it('does not let a stale ring join or decline the replacement call', async () => {
    const { service } = make();
    const reserve = attemptId => service.reserve({ deviceId: 'tv', attemptId, phonePeerId: 'p1', callerId: 'u1' });
    const first = await reserve('first');
    await service.end(first.body.callId, 'u1', 'closed');
    const next = await reserve('next');
    const asked = { deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true, kind: 'call', callId: first.body.callId };
    expect(await service.decline(asked)).toEqual({ kind: 'empty' });
    expect(service.joinActive(asked)).toEqual({ kind: 'empty' });
    expect(service.joinActive({ ...asked, callId: next.body.callId }).body.callId).toBe(next.body.callId);
  });

  it('atomically reserves one call per device without waking on conflict', async () => {
    const { service, wake } = make();
    const [first, second] = await Promise.all([
      service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' }),
      service.reserve({ deviceId: 'tv', attemptId: 'a2', phonePeerId: 'p2', callerId: 'u2' }),
    ]);
    expect([first.kind, second.kind].sort()).toEqual(['busy', 'ok']);
    expect(wake.execute).not.toHaveBeenCalled();
  });

  it('lets a page of the called device join under its own id, and no other page', async () => {
    const service = new CallLeaseService({ kinds, deviceService: { get: id => (id === 'tv' ? device() : null) },
      wakeAndLoadService: { execute: vi.fn(async () => ({ ok: true })) }, logger: { info() {}, warn() {} },
      deviceOf: id => (id === 'desk' ? 'tv' : id), ...testPorts() });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const join = (deviceId, declaredDeviceId) => service.joinActive({ deviceId, declaredDeviceId, isLocal: true });
    expect(join('desk', 'desk').body?.callId).toBe(body.callId);
    expect(join('tv', 'desk').body?.callId).toBe(body.callId);
    expect(join('tv', 'hall').kind).toBe('forbidden');
    expect(join('tv', null).kind).toBe('forbidden');
  });

  it('uses the correlated wake dispatch and disables deferred retry', async () => {
    const { service, wake } = make();
    const reserved = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    await service.wake(reserved.body.callId, 'u1');
    expect(wake.execute).toHaveBeenCalledWith('tv', { open: 'videocall/tv' },
      expect.objectContaining({ dispatchId: reserved.body.dispatchId, deferredRetry: false, keepVolume: false,
        isCancelled: expect.any(Function), correlation: expect.objectContaining({
          callId: reserved.body.callId, attemptId: 'a1', callerId: 'u1', phonePeerId: 'p1',
        }) }));
    expect((await service.wake(reserved.body.callId, 'u1')).kind).toBe('wake_exhausted');
  });

  it('opens the shared-screen view for a screen lease, and leaves the volume alone', async () => {
    const dev = device();
    const wake = { execute: vi.fn(async () => ({ ok: true })) };
    const volumeHold = { hold: vi.fn(), heartbeat: vi.fn(), release: vi.fn(async () => {}) };
    const service = new CallLeaseService({ kinds, deviceService: { get: () => dev }, wakeAndLoadService: wake,
      logger: { info() {}, warn() {} }, volumeHold, ...testPorts() });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1', kind: 'screen' });
    await service.wake(body.callId, 'u1');
    expect(wake.execute).toHaveBeenCalledWith('tv', { display: 'app:screen-view/tv' }, expect.objectContaining({ keepVolume: true }));
    const joined = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true }).body;
    service.authorize({ clientId: 'p', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' });
    service.authorize({ clientId: 't', topic: body.topic, credential: joined.tvCredential, role: 'tv', peerId: joined.tvPeerId });
    const signal = (clientId, role, peerId, type, sequence) => service.validateSignal(clientId, {
      topic: body.topic, callId: body.callId, attemptId: 'a1', role, peerId, revision: 0, sequence, type, payload: {} });
    signal('t', 'tv', joined.tvPeerId, 'waiting', 0);
    signal('p', 'phone', 'p1', 'offer', 0);
    signal('t', 'tv', joined.tvPeerId, 'answer', 1);
    signal('p', 'phone', 'p1', 'media-verified', 1);
    signal('t', 'tv', joined.tvPeerId, 'media-verified', 2);
    expect(service.get(body.callId).state).toBe('active');
    expect(volumeHold.hold).not.toHaveBeenCalled();
    expect((await service.reserve({ deviceId: 'tv', attemptId: 'a2', phonePeerId: 'p2', callerId: 'u2' })).kind).toBe('busy');
  });

  it('refuses a lease of a kind it does not know', async () => {
    const { service } = make();
    expect((await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1', kind: 'toString' })).kind).toBe('invalid');
  });

  it('authorizes only matching credentials and strips them from relayed messages', async () => {
    const { service } = make();
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    expect(service.authorize({ clientId: 'socket', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' }).ok).toBe(true);
    const checked = service.validateSignal('socket', { topic: body.topic, callId: body.callId, attemptId: 'a1',
      role: 'phone', peerId: 'p1', revision: 0, sequence: 0, type: 'ready', payload: {}, credential: 'secret' });
    expect(checked.ok).toBe(true);
    expect(checked.message).not.toHaveProperty('credential');
    expect(service.canSubscribe('other', body.topic)).toBe(false);
  });

  it('rotates phone credentials on resume', async () => {
    const { service } = make();
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const resumed = service.resume(body.callId, 'u1');
    expect(resumed.body.wasActive).toBe(false);
    expect(resumed.body.phoneCredential).not.toBe(body.phoneCredential);
    expect(service.authorize({ clientId: 'old', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' }).ok).toBe(false);
  });

  it('rotates TV credentials and rejects an active-socket credential takeover', async () => {
    const { service } = make();
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const first = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true });
    const second = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true });
    expect(service.authorize({ clientId: 'old-tv', topic: body.topic, credential: first.body.tvCredential,
      role: 'tv', peerId: first.body.tvPeerId }).ok).toBe(false);
    expect(service.authorize({ clientId: 'phone-a', topic: body.topic, credential: body.phoneCredential,
      role: 'phone', peerId: 'p1' }).ok).toBe(true);
    expect(service.authorize({ clientId: 'phone-b', topic: body.topic, credential: body.phoneCredential,
      role: 'phone', peerId: 'p1' })).toMatchObject({ ok: false, code: 'CREDENTIAL_IN_USE' });
    expect(second.body.tvCredential).not.toBe(first.body.tvCredential);
  });

  it('rejects out-of-phase and stale signaling and activates only after both peers verify media', async () => {
    const { service } = make();
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const joined = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true }).body;
    service.authorize({ clientId: 'p-socket', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' });
    service.authorize({ clientId: 't-socket', topic: body.topic, credential: joined.tvCredential, role: 'tv', peerId: joined.tvPeerId });
    const signal = (clientId, role, peerId, type, sequence, payload = {}) => service.validateSignal(clientId, {
      topic: body.topic, callId: body.callId, attemptId: 'a1', role, peerId, revision: 0, sequence, type, payload,
    });
    expect(signal('p-socket', 'phone', 'p1', 'offer', 0).code).toBe('UNEXPECTED_PHASE');
    expect(signal('t-socket', 'tv', joined.tvPeerId, 'waiting', 0).ok).toBe(true);
    expect(signal('p-socket', 'phone', 'p1', 'offer', 0).ok).toBe(true);
    expect(signal('p-socket', 'phone', 'p1', 'offer', 0).code).toBe('STALE_SIGNAL');
    expect(signal('t-socket', 'tv', joined.tvPeerId, 'answer', 1).ok).toBe(true);
    expect(signal('p-socket', 'phone', 'p1', 'media-verified', 1, { audio: true }).ok).toBe(true);
    expect(service.get(body.callId).state).toBe('verifying_media');
    expect(signal('t-socket', 'tv', joined.tvPeerId, 'media-verified', 2, { video: true }).ok).toBe(true);
    expect(service.get(body.callId).state).toBe('active');
    expect(service.resume(body.callId, 'u1').body.wasActive).toBe(true);
  });

  it('strips nested credentials from signaling payloads', async () => {
    const { service } = make();
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    service.authorize({ clientId: 'socket', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' });
    const checked = service.validateSignal('socket', { topic: body.topic, callId: body.callId, attemptId: 'a1',
      role: 'phone', peerId: 'p1', revision: 0, sequence: 0, type: 'ready',
      payload: { nested: { credential: 'secret', phoneCredential: 'also-secret', safe: true } } });
    expect(checked.message.payload).toEqual({ nested: { safe: true } });
  });

  it('logs signaling milestones with correlation but never SDP or candidate bodies', async () => {
    const info = vi.fn();
    const dev = device();
    const service = new CallLeaseService({ kinds, deviceService: { get: () => dev },
      wakeAndLoadService: { execute: vi.fn() }, logger: { info, warn: vi.fn() }, ...testPorts() });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const joined = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true }).body;
    service.authorize({ clientId: 'p', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' });
    service.authorize({ clientId: 't', topic: body.topic, credential: joined.tvCredential, role: 'tv', peerId: joined.tvPeerId });
    const signal = (clientId, role, peerId, type, sequence, payload = {}) => service.validateSignal(clientId, {
      topic: body.topic, callId: body.callId, attemptId: 'a1', role, peerId, revision: 0, sequence, type, payload,
    });
    signal('t', 'tv', joined.tvPeerId, 'waiting', 0);
    signal('p', 'phone', 'p1', 'offer', 0, { description: { sdp: 'secret-sdp' } });
    signal('p', 'phone', 'p1', 'candidate', 1, { candidate: 'secret-candidate' });
    expect(info).toHaveBeenCalledWith('homeline.signaling.offer', expect.objectContaining({
      callId: body.callId, attemptId: 'a1', peerRevision: 0, outcome: 'accepted',
    }));
    expect(JSON.stringify(info.mock.calls)).not.toContain('secret-sdp');
    expect(JSON.stringify(info.mock.calls)).not.toContain('secret-candidate');
  });

  it('logs rejected signaling with lease correlation but never its payload', async () => {
    const info = vi.fn();
    const dev = device();
    const service = new CallLeaseService({ kinds, deviceService: { get: () => dev },
      wakeAndLoadService: { execute: vi.fn() }, logger: { info, warn: vi.fn() }, ...testPorts() });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    service.authorize({ clientId: 'p', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' });
    const rejected = service.validateSignal('p', { topic: body.topic, callId: body.callId, attemptId: 'a1',
      role: 'phone', peerId: 'p1', revision: 0, sequence: 0, type: 'candidate',
      payload: { candidate: 'secret-candidate' } });
    expect(rejected).toMatchObject({ ok: false, code: 'UNEXPECTED_PHASE' });
    expect(info).toHaveBeenCalledWith('homeline.signaling.rejected', expect.objectContaining({
      callId: body.callId, attemptId: 'a1', deviceId: 'tv', peerRevision: -1,
      reason: 'UNEXPECTED_PHASE', outcome: 'rejected',
    }));
    expect(JSON.stringify(info.mock.calls)).not.toContain('secret-candidate');
  });

  it('reports recovery preparation failure and caps hard recovery', async () => {
    const { service } = make(device({ prepareForContent: vi.fn(async () => ({ ok: false, error: 'camera locked' })) }));
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    expect((await service.recover(body.callId, 'u1', 'hard')).kind).toBe('confirmation_required');
    const failed = await service.recover(body.callId, 'u1', 'hard', { confirmed: true });
    expect(failed).toMatchObject({ kind: 'failed', body: { ok: false } });
    expect((await service.recover(body.callId, 'u1', 'hard', { confirmed: true })).kind).toBe('exhausted');
  });

  it('never reports recovery or restoration success without an affirmative device result', async () => {
    const dev = device({
      getState: vi.fn(async () => ({ power: { state: 'on' }, content: { currentUrl: '/screen/home' } })),
      prepareForContent: vi.fn(async () => undefined),
      loadContent: vi.fn(async () => undefined),
    });
    const { service } = make(dev);
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    expect(await service.recover(body.callId, 'u1', 'soft')).toMatchObject({
      kind: 'failed', body: { ok: false, error: 'Preparation failed' },
    });
    const ended = await service.end(body.callId, 'u1');
    expect(ended.body.restoration).toMatchObject({ outcome: 'partial', reason: 'content_restore_failed' });
  });

  it('extends the setup lease before a confirmed hard recovery waits on hardware', async () => {
    let now = 1_000;
    let finishReboot;
    const scheduled = [];
    const dev = device({ reboot: vi.fn(() => new Promise(resolve => { finishReboot = resolve; })) });
    const service = new CallLeaseService({ kinds,
      deviceService: { get: () => dev }, wakeAndLoadService: { execute: vi.fn() },
      logger: { info() {}, warn() {} }, ...testPorts({ now: () => now,
        after: (delay, fn) => { const timer = { fn, delay, unref() {} }; scheduled.push(timer); return () => {}; } }),
    });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    now += 179_000;
    const recovery = service.recover(body.callId, 'u1', 'hard', { confirmed: true });
    await Promise.resolve();
    expect(scheduled.at(-1).delay).toBe(180_000);
    expect(service.get(body.callId).expiresAt).toBe(now + 180_000);
    finishReboot({ ok: true });
    expect(await recovery).toMatchObject({ kind: 'ok', body: { coldWake: true } });
  });

  it('restores prior-off power after a confirmed hard recovery turns the TV on', async () => {
    const { service, dev } = make();
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    expect((await service.recover(body.callId, 'u1', 'hard', { confirmed: true })).kind).toBe('ok');
    const ended = await service.end(body.callId, 'u1');
    expect(ended.body.restoration).toMatchObject({ outcome: 'restored', action: 'power_off' });
    expect(dev.powerOff).toHaveBeenCalledTimes(1);
  });

  it('caps soft recovery and rejects overlapping device operations', async () => {
    let finish;
    const dev = device({ prepareForContent: vi.fn(() => new Promise(resolve => { finish = resolve; })) });
    const { service } = make(dev);
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const first = service.recover(body.callId, 'u1', 'soft');
    await Promise.resolve();
    expect((await service.recover(body.callId, 'u1', 'hard', { confirmed: true })).kind).toBe('in_progress');
    finish({ ok: true }); await first;
    expect((await service.recover(body.callId, 'u1', 'soft')).kind).toBe('soft_exhausted');
  });

  it('ends idempotently and powers off only when the call woke an off TV', async () => {
    const { service, dev } = make();
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    await service.wake(body.callId, 'u1');
    const ended = await service.end(body.callId, 'u1', 'hangup');
    expect(ended.body.restoration).toMatchObject({ outcome: 'restored', action: 'power_off' });
    await service.end(body.callId, 'u1', 'again');
    expect(dev.powerOff).toHaveBeenCalledTimes(1);
  });

  it('restores after cancellation even when the in-flight wake finishes late', async () => {
    let finishWake;
    const wake = { execute: vi.fn((_id, _query, options) => new Promise(resolve => {
      finishWake = () => resolve({ ok: false, cancelled: options.isCancelled(), steps: { power: { ok: true } } });
    })) };
    const dev = device();
    const service = new CallLeaseService({ kinds, deviceService: { get: () => dev }, wakeAndLoadService: wake,
      logger: { info() {}, warn() {} }, ...testPorts() });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const waking = service.wake(body.callId, 'u1');
    const ending = service.end(body.callId, 'u1', 'cancelled');
    expect((await service.reserve({ deviceId: 'tv', attemptId: 'a2', phonePeerId: 'p2', callerId: 'u2' })).kind).toBe('busy');
    finishWake(); await waking; await ending;
    expect(dev.powerOff).toHaveBeenCalledTimes(1);
  });

  it('runs no later recovery device action after end and restores after the in-flight action settles', async () => {
    let finishPrepare;
    const dev = device({
      getState: vi.fn(async () => ({ power: { state: 'on' }, content: { currentUrl: '/screen/home' } })),
      prepareForContent: vi.fn(() => new Promise(resolve => { finishPrepare = resolve; })),
    });
    const { service } = make(dev);
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const recovering = service.recover(body.callId, 'u1', 'soft');
    await Promise.resolve();
    const ending = service.end(body.callId, 'u1', 'cancelled');
    finishPrepare({ ok: true });
    const [recovery, ended] = await Promise.all([recovering, ending]);
    expect(recovery.body).toMatchObject({ ok: false, cancelled: true });
    expect(dev.loadContent).toHaveBeenCalledTimes(1);
    expect(dev.loadContent).toHaveBeenCalledWith('/screen/home', {});
    expect(ended.body.restoration).toMatchObject({ outcome: 'restored', action: 'content' });
  });

  it('restores a prior absolute URL and screen-off state without powering the device off', async () => {
    const dev = device({ getState: vi.fn(async () => ({
      power: { state: 'on' },
      content: { currentUrl: 'http://dayside.local/screen/home?mode=quiet', screenOn: false },
    })) });
    const { service } = make(dev);
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const ended = await service.end(body.callId, 'u1');
    expect(dev.loadContent).toHaveBeenCalledWith('/screen/home', { mode: 'quiet' });
    expect(dev.setScreen).toHaveBeenCalledWith(false);
    expect(dev.powerOff).not.toHaveBeenCalled();
    expect(ended.body.restoration).toMatchObject({ outcome: 'restored', action: 'content+screen_off' });
  });

  it('leaves the TV on when prior state capture failed', async () => {
    const dev = device({ getState: vi.fn(async () => { throw new Error('unavailable'); }) });
    const { service } = make(dev);
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const ended = await service.end(body.callId, 'u1');
    expect(dev.powerOff).not.toHaveBeenCalled();
    expect(ended.body.restoration).toMatchObject({ outcome: 'left_on', reason: 'prior_state_unknown' });
  });

  it('expires an unconnected setup lease after 180 seconds', async () => {
    let now = 1_000;
    const scheduled = [];
    const dev = device();
    const service = new CallLeaseService({ kinds,
      deviceService: { get: id => id === 'tv' ? dev : null },
      wakeAndLoadService: { execute: vi.fn() }, logger: { info() {}, warn() {} },
      ...testPorts({ now: () => now,
        after: (delay, fn) => { const timer = { fn, delay, cancelled: false, unref() {} }; scheduled.push(timer); return () => { timer.cancelled = true; }; } }),
    });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    expect(scheduled[0].delay).toBe(180_000);
    now += 180_001; scheduled[0].fn(); await Promise.resolve(); await Promise.resolve();
    expect(service.hasActive('tv')).toBe(false);
    expect(service.authorize({ clientId: 'late', topic: body.topic, credential: body.phoneCredential,
      role: 'phone', peerId: 'p1' }).ok).toBe(false);
  });

  it('expires an active lease when either participant is stale for 20 seconds', async () => {
    let now = 1_000;
    const scheduled = [];
    const dev = device({ getState: vi.fn(async () => ({ power: { state: 'on' }, content: { currentUrl: '/screen/home' } })) });
    const media = { prepare: () => "ready", admit: () => null, revoke: vi.fn(), end: vi.fn() };
    const service = new CallLeaseService({ kinds, media,
      deviceService: { get: () => dev }, wakeAndLoadService: { execute: vi.fn() },
      logger: { info() {}, warn() {} }, ...testPorts({ now: () => now,
        after: (delay, fn) => { const timer = { fn, delay, unref() {} }; scheduled.push(timer); return () => {}; } }),
    });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const joined = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true }).body;
    service.authorize({ clientId: 'p', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' });
    service.authorize({ clientId: 't', topic: body.topic, credential: joined.tvCredential, role: 'tv', peerId: joined.tvPeerId });
    const send = (clientId, role, peerId, type, sequence) => service.validateSignal(clientId, {
      topic: body.topic, callId: body.callId, attemptId: 'a1', role, peerId, revision: 0, sequence, type, payload: {},
    });
    send('t', 'tv', joined.tvPeerId, 'waiting', 0); send('p', 'phone', 'p1', 'offer', 0);
    send('t', 'tv', joined.tvPeerId, 'answer', 1); send('p', 'phone', 'p1', 'media-verified', 1);
    send('t', 'tv', joined.tvPeerId, 'media-verified', 2);
    expect(service.get(body.callId).state).toBe('active');
    now += 20_001;
    scheduled.findLast(timer => timer.delay === 20_000).fn();
    await Promise.resolve(); await Promise.resolve();
    expect(media.end).toHaveBeenCalledWith({ callId: body.callId });
    expect(service.hasActive('tv')).toBe(false);
  });

  it('does not let one participant heartbeat postpone the other participant stale deadline', async () => {
    let now = 1_000;
    const scheduled = [];
    const service = new CallLeaseService({ kinds,
      deviceService: { get: () => device({ getState: vi.fn(async () => ({ power: { state: 'on' } })) }) },
      wakeAndLoadService: { execute: vi.fn() }, logger: { info() {}, warn() {} }, ...testPorts({ now: () => now,
        after: (delay, fn) => { const timer = { fn, delay, unref() {} }; scheduled.push(timer); return () => {}; } }),
    });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const joined = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true }).body;
    service.authorize({ clientId: 'p', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' });
    service.authorize({ clientId: 't', topic: body.topic, credential: joined.tvCredential, role: 'tv', peerId: joined.tvPeerId });
    const send = (clientId, role, peerId, type, sequence) => service.validateSignal(clientId, {
      topic: body.topic, callId: body.callId, attemptId: 'a1', role, peerId, revision: 0, sequence, type, payload: {},
    });
    send('t', 'tv', joined.tvPeerId, 'waiting', 0); send('p', 'phone', 'p1', 'offer', 0);
    send('t', 'tv', joined.tvPeerId, 'answer', 1); send('p', 'phone', 'p1', 'media-verified', 1);
    send('t', 'tv', joined.tvPeerId, 'media-verified', 2);
    now += 5_000;
    send('p', 'phone', 'p1', 'heartbeat', 2);
    expect(scheduled.at(-1).delay).toBe(15_000);
    now += 15_001; scheduled.at(-1).fn();
    await Promise.resolve(); await Promise.resolve();
    expect(service.hasActive('tv')).toBe(false);
    expect(send('p', 'phone', 'p1', 'heartbeat', 3)).toEqual({
      ok: false, code: 'UNAUTHORIZED_SIGNAL',
      reply: { type: 'hangup', topic: body.topic, callId: body.callId, attemptId: 'a1', payload: { reason: 'lost' } },
    });
    expect(send('other', 'phone', 'p1', 'heartbeat', 3).reply).toBeUndefined();
    expect(send('p', 'phone', 'wrong', 'heartbeat', 3).reply).toBeUndefined();
    expect(send('p', 'phone', 'p1', 'offer', 3).reply).toBeUndefined();
  });

  it('holds the TV volume when the call goes active, feeds TV heartbeats, and releases on end', async () => {
    const volumeHold = { hold: vi.fn(async () => {}), heartbeat: vi.fn(), release: vi.fn(async () => {}) };
    const service = new CallLeaseService({ kinds,
      deviceService: { get: () => device({ getState: vi.fn(async () => ({ power: { state: 'on' } })) }) },
      wakeAndLoadService: { execute: vi.fn() }, logger: { info() {}, warn() {} }, volumeHold, ...testPorts(),
    });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const joined = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true }).body;
    service.authorize({ clientId: 'p', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' });
    service.authorize({ clientId: 't', topic: body.topic, credential: joined.tvCredential, role: 'tv', peerId: joined.tvPeerId });
    const send = (clientId, role, peerId, type, sequence) => service.validateSignal(clientId, {
      topic: body.topic, callId: body.callId, attemptId: 'a1', role, peerId, revision: 0, sequence, type, payload: {},
    });
    send('t', 'tv', joined.tvPeerId, 'waiting', 0); send('p', 'phone', 'p1', 'offer', 0);
    send('t', 'tv', joined.tvPeerId, 'answer', 1); send('p', 'phone', 'p1', 'media-verified', 1);
    expect(volumeHold.hold).not.toHaveBeenCalled();
    send('t', 'tv', joined.tvPeerId, 'media-verified', 2);
    expect(volumeHold.hold).toHaveBeenCalledWith({ deviceId: 'tv', callId: body.callId });
    volumeHold.heartbeat.mockClear();
    send('p', 'phone', 'p1', 'heartbeat', 2);
    expect(volumeHold.heartbeat).not.toHaveBeenCalled();
    send('t', 'tv', joined.tvPeerId, 'heartbeat', 3);
    expect(volumeHold.heartbeat).toHaveBeenCalledWith({ deviceId: 'tv', callId: body.callId });
    await service.end(body.callId, 'u1', 'hangup');
    expect(volumeHold.release).toHaveBeenCalledWith({ deviceId: 'tv', callId: body.callId, reason: 'hangup' });
  });

  it('releases the held volume when the lease goes participant-stale', async () => {
    let now = 1_000;
    const scheduled = [];
    const volumeHold = { hold: vi.fn(async () => {}), heartbeat: vi.fn(), release: vi.fn(async () => {}) };
    const service = new CallLeaseService({ kinds,
      deviceService: { get: () => device({ getState: vi.fn(async () => ({ power: { state: 'on' } })) }) },
      wakeAndLoadService: { execute: vi.fn() }, logger: { info() {}, warn() {} }, volumeHold, ...testPorts({ now: () => now,
        after: (delay, fn) => { const timer = { fn, delay, unref() {} }; scheduled.push(timer); return () => {}; } }),
    });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    const joined = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true }).body;
    service.authorize({ clientId: 'p', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' });
    service.authorize({ clientId: 't', topic: body.topic, credential: joined.tvCredential, role: 'tv', peerId: joined.tvPeerId });
    const send = (clientId, role, peerId, type, sequence) => service.validateSignal(clientId, {
      topic: body.topic, callId: body.callId, attemptId: 'a1', role, peerId, revision: 0, sequence, type, payload: {},
    });
    send('t', 'tv', joined.tvPeerId, 'waiting', 0); send('p', 'phone', 'p1', 'offer', 0);
    send('t', 'tv', joined.tvPeerId, 'answer', 1); send('p', 'phone', 'p1', 'media-verified', 1);
    send('t', 'tv', joined.tvPeerId, 'media-verified', 2);
    now += 20_001;
    scheduled.findLast(timer => timer.delay === 20_000).fn();
    await Promise.resolve();
    expect(volumeHold.release).toHaveBeenCalledWith({ deviceId: 'tv', callId: body.callId, reason: 'participant_stale' });
  });

  it('puts the volume back before the lease powers off a TV the call turned on', async () => {
    const order = [];
    let releaseDone;
    const volumeHold = { hold: vi.fn(async () => {}), heartbeat: vi.fn(),
      release: vi.fn(() => new Promise(resolve => { releaseDone = () => { order.push('volume'); resolve(); }; })) };
    const dev = device({ powerOff: vi.fn(async () => { order.push('powerOff'); return { ok: true }; }) });
    const wake = { execute: vi.fn(async () => ({ ok: true, steps: { power: { ok: true } } })) };
    const service = new CallLeaseService({ kinds, deviceService: { get: () => dev }, wakeAndLoadService: wake,
      logger: { info() {}, warn() {} }, volumeHold, ...testPorts() });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    await service.wake(body.callId, 'u1');
    const ending = service.end(body.callId, 'u1', 'hangup');
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    expect(dev.powerOff).not.toHaveBeenCalled();
    releaseDone();
    await ending;
    expect(order).toEqual(['volume', 'powerOff']);
  });

  it('a setup lease that expires before the call is active leaves the TV volume untouched', async () => {
    let now = 1_000;
    const scheduled = [];
    const ports = testPorts({ now: () => now,
      after: (delay, fn) => { const timer = { fn, delay, cancelled: false }; scheduled.push(timer); return () => { timer.cancelled = true; }; } });
    const volume = { volumeState: vi.fn(async () => ({ kind: 'ok', result: { level: 12 } })),
      volume: vi.fn(async () => ({ kind: 'ok', result: { ok: true } })) };
    const volumeHold = new CallVolumeHold({ volume, logger: { info() {}, warn() {} }, clock: ports.clock, scheduler: ports.scheduler });
    const service = new CallLeaseService({ kinds, deviceService: { get: () => device() }, wakeAndLoadService: { execute: vi.fn() },
      logger: { info() {}, warn() {} }, volumeHold, ...ports });
    await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    now += 180_001; scheduled[0].fn();
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    expect(service.hasActive('tv')).toBe(false);
    expect(volume.volumeState).not.toHaveBeenCalled();
    expect(volume.volume).not.toHaveBeenCalled();
    expect(volumeHold.held('tv')).toBeNull();
  });

  it('completes the mocked lease, wake, two-peer media, and restoration lifecycle', async () => {
    const { service, dev } = make();
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a1', phonePeerId: 'p1', callerId: 'u1' });
    expect((await service.wake(body.callId, 'u1')).kind).toBe('ok');
    const joined = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true }).body;
    expect(service.authorize({ clientId: 'p', topic: body.topic, credential: body.phoneCredential, role: 'phone', peerId: 'p1' }).ok).toBe(true);
    expect(service.authorize({ clientId: 't', topic: body.topic, credential: joined.tvCredential, role: 'tv', peerId: joined.tvPeerId }).ok).toBe(true);
    const send = (clientId, role, peerId, type, sequence) => service.validateSignal(clientId, {
      topic: body.topic, callId: body.callId, attemptId: 'a1', role, peerId, revision: 0, sequence, type, payload: {},
    });
    expect(send('t', 'tv', joined.tvPeerId, 'waiting', 0).ok).toBe(true);
    expect(send('p', 'phone', 'p1', 'offer', 0).ok).toBe(true);
    expect(send('t', 'tv', joined.tvPeerId, 'answer', 1).ok).toBe(true);
    expect(send('p', 'phone', 'p1', 'media-verified', 1).ok).toBe(true);
    expect(send('t', 'tv', joined.tvPeerId, 'media-verified', 2).ok).toBe(true);
    expect(service.get(body.callId).state).toBe('active');
    const ended = await service.end(body.callId, 'u1', 'hangup');
    expect(ended.body.restoration).toMatchObject({ outcome: 'restored', action: 'power_off' });
    expect(dev.powerOff).toHaveBeenCalledTimes(1);
  });
});

describe('call messages', () => {
  async function connected(logger) {
    const { service } = make(device(), logger);
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a', phonePeerId: 'p', callerId: 'u' });
    const join = () => service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true }).body;
    const tv = join();
    const { topic, callId, attemptId } = body;
    const send = (role, peerId, credential) => {
      service.authorize({ clientId: role, role, peerId, topic, credential });
      return (type, payload, sequence, revision, moveId) => service.validateSignal(role, {
        role, peerId, topic, callId, attemptId, type, payload, sequence, revision, moveId,
      });
    };
    return {
      phone: send('phone', 'p', body.phoneCredential),
      screen: send('tv', tv.tvPeerId, tv.tvCredential),
      join, resume: () => service.resume(callId, 'u').body,
      end: () => service.end(callId, 'u'),
    };
  }

  const open = { do: 'open', item: { opening: 'one', provider: 'book', id: 'b', title: 'Book' } };
  const report = {
    number: 2, app: 'fitness', way: 'app', places: { main: true, compact: false }, canShell: true,
    levels: [{ id: 'audio', label: 'Audio', value: 0 }], answered: true, camera: false, mic: true,
    cameraFailed: false, voice: true,
  };

  it('limits the raw envelope before filtering and logs only authenticated rejection metadata', async () => {
    const logger = { info: vi.fn() };
    const { phone, screen, resume } = await connected(logger);
    const secret = 'private'.repeat(5000);
    expect(screen('report', report).ok).toBe(true);
    expect(phone('stage.read', { credential: secret }, 0, 999).code).toBe('MESSAGE_TOO_LARGE');
    expect(phone('stage.change', { ...open, extra: secret })).toMatchObject({
      ok: false, code: 'MESSAGE_TOO_LARGE', reply: { type: 'stage.now', payload: { number: 0 } },
    });
    expect(screen('report', { ...report, number: 3, extra: secret }).code).toBe('MESSAGE_TOO_LARGE');
    expect(phone('level.set', { id: 'audio', value: 50, extra: secret }).code).toBe('MESSAGE_TOO_LARGE');
    expect(phone('stage.read', {}, 0, secret).code).toBe('MESSAGE_TOO_LARGE');
    expect(resume()).toMatchObject({ report, stage: { number: 0 } });
    const rejections = logger.info.mock.calls.filter(([name]) => name === 'homeline.signaling.rejected');
    expect(rejections).toHaveLength(5);
    expect(rejections[0][1]).toMatchObject({ role: 'phone', peerRevision: -1, reason: 'MESSAGE_TOO_LARGE' });
    expect(JSON.stringify(rejections)).not.toContain('private');
  });

  it('keeps three turns through negotiation and rejoin without advancing signaling', async () => {
    const { phone, screen, join, resume } = await connected();
    expect(screen('waiting', {}, 0, 3).ok).toBe(true);
    expect(phone('offer', {}, 0, 3).ok).toBe(true);
    expect(phone('stage.change', open, 99, 99).message).toMatchObject({ type: 'stage.now', payload: { number: 1 } });
    for (const page of [1, 2, 3]) {
      expect(phone('stage.change', { do: 'place', opening: 'one', place: { page } }).ok).toBe(true);
    }
    expect(screen('answer', {}, 1, 3).ok).toBe(true);
    expect(phone('heartbeat', {}, 1, 3).ok).toBe(true);
    expect(phone('heartbeat', {}, 2, 2).code).toBe('STALE_REVISION');
    const { stage } = join();
    expect(stage).toMatchObject({ number: 4, place: { page: 3 } });
    expect(resume().stage).toEqual(stage);
  });

  it('echoes bounded place IDs on acceptance and refusal without retaining them', async () => {
    const { phone, screen, resume } = await connected();
    phone('stage.change', open);
    const move = { do: 'place', opening: 'one', place: { page: 2 } };
    expect(phone('stage.change', move, 0, 0, 'first').message).toMatchObject({ moveId: 'first' });
    expect(screen('stage.change', move, 0, 0, 'second').reply).toMatchObject({ moveId: 'second' });
    expect(phone('stage.change', move, 0, 0, 'x'.repeat(65)).message).not.toHaveProperty('moveId');
    expect(phone('stage.read', {}, 0, 0, 'other').reply).not.toHaveProperty('moveId');
    expect(resume().stage).not.toHaveProperty('moveId');
  });

  it('answers reads and refusals directly and bars reuse after closing', async () => {
    const { phone, screen, end } = await connected();
    const read = screen('stage.read');
    expect(read.reply).toMatchObject({ type: 'stage.now', payload: { number: 0 } });
    expect(read.message).toBeUndefined();
    expect(screen('stage.change', open)).toMatchObject({ ok: false, code: 'NOT_YOURS', reply: read.reply });
    expect(phone('stage.change', { ...open, item: { ...open.item, data: { text: 'x'.repeat(16001) } } }))
      .toMatchObject({ ok: false, code: 'INVALID_ITEM', reply: read.reply });
    phone('stage.change', open);
    expect(screen('stage.change', { do: 'place', opening: 'one', place: { page: 1 } }))
      .toMatchObject({ ok: false, code: 'NOT_LEADING', reply: { payload: { number: 1 } } });
    phone('stage.change', { do: 'close', opening: 'one' });
    expect(phone('stage.change', open)).toMatchObject({ ok: false, reply: { payload: { number: 2, item: null } } });
    expect(phone('stage.now', {}).ok).toBe(false);
    await end();
    expect(phone('stage.read').code).toBe('UNAUTHORIZED_SIGNAL');
  });

  it('keeps only the latest valid called report and accepts levels only for its sources', async () => {
    const { phone, screen, join, resume } = await connected();
    const level = { id: 'audio', value: 100 };
    expect(phone('level.set', level).ok).toBe(false);
    expect(phone('report', report).ok).toBe(false);
    expect(screen('report', report).message.payload).toEqual(report);
    expect(screen('level.set', level).ok).toBe(false);
    expect(phone('level.set', level).message.payload).toEqual(level);
    for (const change of [
      { number: 1 }, { number: 2 }, { number: 3, app: 'x'.repeat(301) },
      { number: 3, levels: Array(9).fill(report.levels[0]) },
      { number: 3, levels: [{ ...report.levels[0], value: -1 }] },
      { number: 3, levels: [{ ...report.levels[0], label: 'x'.repeat(301) }] },
      { number: 3, camera: 1 }, { number: 3, way: 'other' },
    ]) expect(screen('report', { ...report, ...change }).ok).toBe(false);
    for (const value of [-1, 101, '50', NaN]) expect(phone('level.set', { ...level, value }).ok).toBe(false);
    expect(phone('level.set', { ...level, id: 'other' }).ok).toBe(false);
    expect(join().report).toEqual(report);
    expect(resume().report).toEqual(report);
  });
});

describe('call media', () => {
  const request = { deviceId: 'tv', attemptId: 'a1', callerId: 'u1', phonePeerId: 'p1' };
  const setup = (ports = testPorts()) => {
    const media = {
      prepare: vi.fn(() => 'ready'),
      admit: vi.fn((call, end) => ({ access: end.role })),
      revoke: vi.fn(() => 'revoked'),
      end: vi.fn(() => 'ended'),
    };
    const dev = device();
    const service = new CallLeaseService({ kinds, media, deviceService: { get: () => dev },
      logger: { info() {}, warn() {} }, ...ports });
    return { service, media, dev };
  };

  it('admits each page, revokes replaced pages and closes once', async () => {
    const { service, media } = setup();
    const { body } = await service.reserve(request);
    const call = { callId: body.callId };
    expect(media.prepare).toHaveBeenCalledWith(call);
    expect(body.access).toBe('phone');
    const join = () => service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true }).body;
    const first = join();
    expect(first.access).toBe('tv');
    join();
    expect(service.resume(body.callId, 'u1').body.access).toBe('phone');
    expect(media.revoke.mock.calls).toEqual([
      [call, { role: 'tv', peerId: first.tvPeerId }],
      [call, { role: 'phone', peerId: 'p1' }],
    ]);
    await service.end(body.callId, 'u1');
    await service.end(body.callId, 'u1');
    expect(media.end.mock.calls).toEqual([[call]]);
  });

  it('closes media on setup expiry', async () => {
    let expire;
    const { service, media } = setup(testPorts({ after: (_, callback) => {
      expire = callback;
      return () => {};
    } }));
    const { body } = await service.reserve(request);
    expire();
    expect(media.end).toHaveBeenCalledWith({ callId: body.callId });
  });

  it('ends a failed preparation before admitting anyone or changing the screen', async () => {
    const { service, media, dev } = setup();
    media.prepare.mockRejectedValueOnce(Object.assign(new Error(), { code: 'UNAVAILABLE' }));
    const result = await service.reserve(request);
    expect(result).toMatchObject({ kind: 'failed', body: { state: 'ended', code: 'UNAVAILABLE' } });
    expect(media.end).toHaveBeenCalledOnce();
    expect(media.admit).not.toHaveBeenCalled();
    expect(dev.loadContent).not.toHaveBeenCalled();
    expect((await service.reserve(request)).kind).toBe('ok');
  });
});

it('gives a departing caller eight seconds, ignoring old credentials and notifying the screen before revocation', async () => {
  vi.useFakeTimers();
  try {
    const notify = vi.fn();
    const service = new CallLeaseService({ kinds, deviceService: { get: () => device() }, notify, logger: {},
      ...testPorts({ after: (ms, run) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); } }) });
    const { body: { callId, phoneCredential, topic } } = await service.reserve({ deviceId: 'tv', attemptId: 'a', phonePeerId: 'p', callerId: 'owner' });
    expect(service.resume(callId, 'other').kind).toBe('not_found');
    expect(service.leaving(callId, 'other', phoneCredential).kind).toBe('not_found');
    expect(service.leaving(callId, 'owner', phoneCredential).kind).toBe('ok');
    await vi.advanceTimersByTimeAsync(7999);
    const resumed = service.resume(callId, 'owner').body;
    expect(service.authorize({ clientId: 'new', topic, role: 'phone', peerId: 'p', credential: resumed.phoneCredential }).ok).toBe(true);
    expect(service.leaving(callId, 'owner', phoneCredential).kind).toBe('not_found');
    await vi.advanceTimersByTimeAsync(8000);
    expect(service.hasActive('tv')).toBe(true);
    service.leaving(callId, 'owner', resumed.phoneCredential);
    await vi.advanceTimersByTimeAsync(7999);
    expect(service.hasActive('tv')).toBe(true);
    service.leaving(callId, 'owner', resumed.phoneCredential);
    await vi.advanceTimersByTimeAsync(1);
    expect(service.hasActive('tv')).toBe(false);
    expect(notify).toHaveBeenCalledWith({ topic, callId, attemptId: 'a', type: 'hangup', payload: { reason: 'left' } });
  } finally { vi.useRealTimers(); }
});

it('accepts a new screen peer after the caller resumed with a higher revision', async () => {
  const { service } = make();
  const { body: { callId, topic } } = await service.reserve({ deviceId: 'tv', attemptId: 'a', phonePeerId: 'p', callerId: 'owner' });
  const { peerRevision } = service.resume(callId, 'owner').body;
  const waiting = revision => {
    const { tvPeerId: peerId, tvCredential: credential } = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true }).body;
    service.authorize({ clientId: peerId, role: 'tv', topic, peerId, credential });
    return service.validateSignal(peerId, { callId, topic, attemptId: 'a', role: 'tv', peerId, type: 'waiting', sequence: 0, revision });
  };
  expect(waiting(peerRevision).ok).toBe(true);
  expect(waiting(0).ok).toBe(true);
});

it('keeps the departure deadline across pending resumes until a replacement caller authorizes', async () => {
  vi.useFakeTimers();
  try {
    const service = new CallLeaseService({ kinds, deviceService: { get: () => device() }, logger: {},
      ...testPorts({ after: (ms, run) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); } }) });
    const { body: { callId, phoneCredential, topic } } = await service.reserve({ deviceId: 'tv', attemptId: 'a', phonePeerId: 'p', callerId: 'owner' });
    service.leaving(callId, 'owner', phoneCredential);
    await vi.advanceTimersByTimeAsync(4000);
    const { body: resumed } = service.resume(callId, 'owner');
    service.resume(callId, 'owner');
    expect(service.authorize({ clientId: 'old', topic, role: 'phone', peerId: 'p', credential: resumed.phoneCredential }).ok).toBe(false);
    const { body: screen } = service.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true });
    expect(service.authorize({ clientId: 'screen', topic, role: 'tv', peerId: screen.tvPeerId, credential: screen.tvCredential }).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(3999);
    expect(service.hasActive('tv')).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(service.hasActive('tv')).toBe(false);
  } finally { vi.useRealTimers(); }
});

it('bounds an unanswered resume even when the prior departure arrives late', async () => {
  vi.useFakeTimers();
  try {
    const service = new CallLeaseService({ kinds, deviceService: { get: () => device() }, logger: {},
      ...testPorts({ after: (ms, run) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); } }) });
    const { body: { callId, phoneCredential } } = await service.reserve({ deviceId: 'tv', attemptId: 'a', phonePeerId: 'p', callerId: 'owner' });
    service.resume(callId, 'owner');
    expect(service.leaving(callId, 'owner', phoneCredential).kind).toBe('not_found');
    await vi.advanceTimersByTimeAsync(8000);
    expect(service.hasActive('tv')).toBe(false);
  } finally { vi.useRealTimers(); }
});

describe('a screen whose open page may take the call', () => {
  const start = async ({ answers = () => {}, calls = {} } = {}) => {
    const dev = { ...device(), keepOn: vi.fn() }, wake = { execute: vi.fn(async () => ({ ok: true })) };
    let service;
    const ring = vi.fn(async ({ callId, answered }) => { answers(service, callId); return answered() ? { ok: true } : { ok: false, error: 'no_answer' }; });
    service = new CallLeaseService({ kinds: { visit: { view: id => ({ open: `visit/${id}` }), openPage: 'page-visit' }, 'page-visit': { ring }, ...calls },
      deviceService: { get: () => dev }, wakeAndLoadService: wake, logger: { info() {}, warn() {} }, ...testPorts() });
    const { body } = await service.reserve({ deviceId: 'tv', attemptId: 'a', phonePeerId: 'p', callerId: 'u', kind: 'visit', detail: { answer: 'drop-in' } });
    return { service, dev, wake, ring, callId: body.callId };
  };
  const page = { deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true, kind: 'page-visit' };

  it('joins that page, loads nothing and leaves the screen as it is', async () => {
    let joined;
    const { service, dev, wake, callId } = await start({ answers: (lease, id) => { joined = lease.joinActive({ ...page, callId: id }); } });
    expect((await service.wake(callId, 'u')).kind).toBe('ok');
    expect(joined.body.callId).toBe(callId);
    expect(wake.execute).not.toHaveBeenCalled();
    // A switching off that still waits would end the call.
    expect(dev.keepOn).toHaveBeenCalledWith();
    // A reload of that page finds its call again.
    expect(service.joinActive({ ...page, rejoin: true }).kind).toBe('ok');
    await service.end(callId, 'u');
    for (const change of [dev.loadContent, dev.powerOff, dev.setScreen]) expect(change).not.toHaveBeenCalled();
  });

  it('opens the call page when no page answers in time, and a late page does not take it', async () => {
    const { service, wake, ring, callId } = await start();
    expect((await service.wake(callId, 'u')).kind).toBe('ok');
    expect(ring.mock.calls[0][0].within).toBeLessThanOrEqual(2_000);
    expect(wake.execute).toHaveBeenCalledOnce();
    expect(service.joinActive({ ...page, callId })).toEqual({ kind: 'empty' });
    expect(service.joinActive({ ...page, kind: null }).kind).toBe('ok');
  });

  it('opens nothing when the caller leaves meanwhile', async () => {
    const { service, wake, callId } = await start({ answers: (lease, id) => { void lease.end(id, 'u'); } });
    expect((await service.wake(callId, 'u')).body.cancelled).toBe(true);
    expect(wake.execute).not.toHaveBeenCalled();
  });
});
