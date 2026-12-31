import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CallLeaseService, CALL_SETUP_TTL_MS } from './CallLeaseService.mjs';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function fixture(kind = 'visit') {
  let n = 0;
  const next = prefix => () => prefix + ++n;
  const notices = [], effects = [];
  const tv = {
    getState: async () => ({ content: { currentUrl: '/screen/home' } }),
    loadContent: async path => { effects.push(path); return { ok: true }; },
  };
  const line = new CallLeaseService({
    kinds: { visit: { view: () => ({}), holdsVolume: true }, screen: { view: () => ({}) } },
    deviceService: { get: () => tv }, logger: {}, clock: { now: Date.now },
    scheduler: { after(ms, fn) { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); }, wait: async () => {} },
    identityIssuer: { newCallId: next('call-'), newDispatchId: next('dispatch-'), newTvPeerId: next('tv-'), newCredential: next('secret-') },
    notify: message => notices.push(message),
    volumeHold: { hold: () => effects.push('hold'), heartbeat: () => effects.push('heartbeat'), release: () => effects.push('release') },
  });
  const owner = 'instructor:member';
  const reserve = { deviceId: 'tv', callerId: owner, phonePeerId: 'phone', attemptId: 'attempt', kind };
  const { body: call } = await line.reserve(reserve);
  const { callId } = call;
  const join = () => line.joinActive({ deviceId: 'tv', declaredDeviceId: 'tv', isLocal: true });
  const screen = join().body;
  const authorize = (session, role, clientId = role) => line.authorize({ ...session, role, clientId });
  const signal = (session, role, type, sequence = 0, payload = {}) => line.validateSignal(role, {
    topic: session.topic, callId: session.callId, attemptId: session.attemptId, peerId: session.peerId,
    role, type, sequence, revision: 0, payload,
  });
  const parent = { ...call, peerId: call.phonePeerId, credential: call.phoneCredential };
  expect(authorize(parent, 'phone').ok).toBe(true);
  const stage = payload => signal(parent, 'phone', 'stage.change', 0, payload);
  const open = id => stage({ do: 'open', item: { provider: 'display', opening: id, id, title: 'My tab' } });
  const attach = () => line.attach(callId, owner);
  const start = () => {
    const phone = attach().body;
    const receiver = line.joinShare(callId, phone.callId, screen.tvCredential).body;
    expect(authorize(phone, 'phone').ok).toBe(true);
    expect(authorize(receiver, 'tv').ok).toBe(true);
    return { phone, receiver };
  };
  return { line, owner, callId, screen, parent, reserve, notices, effects, stage, open, attach, start, join, signal, authorize };
}

describe('a share attached to a call', () => {
  it('atomically admits one owner and keeps the device reserved for the call alone', async () => {
    const { line, callId, reserve, attach, open, effects } = await fixture();
    expect(line.attach(callId, 'other').kind).toBe('not_found');
    const [lost, first] = await Promise.all([attach(), attach()]);
    expect([lost.kind, first.kind]).toEqual(['ok', 'ok']);
    // The one that never reached the stage gave way, and cannot come back.
    expect(open(lost.body.callId).code).toBe('ALREADY_OPEN');
    expect(open(first.body.callId).ok).toBe(true);
    expect(attach().kind).toBe('share_open');
    expect(line.attach(callId, 'other').kind).toBe('not_found');
    expect(line.get(first.body.callId)).toBeNull();
    expect((await line.reserve({ ...reserve, kind: 'screen', callerId: 'other' })).kind).toBe('busy');
    expect(effects).toEqual([]);
    expect((await fixture('screen')).attach().kind).toBe('not_found');
  });

  it('isolates the two signaling credentials, role, sequence, media and heartbeat from the parent', async () => {
    const { line, parent, screen, callId, start, authorize, signal, effects } = await fixture();
    const { phone, receiver } = start();
    expect(new Set([phone.credential, receiver.credential, parent.credential, screen.tvCredential]).size).toBe(4);
    expect(phone.topic).not.toBe(parent.topic);
    expect(receiver.topic).toBe(phone.topic);
    expect(authorize(phone, 'tv').ok).toBe(false);
    expect(authorize(phone, 'phone', 'different').ok).toBe(false);
    expect(authorize({ ...parent, credential: phone.credential }, 'phone').ok).toBe(false);
    expect(authorize({ ...receiver, credential: screen.tvCredential }, 'tv').ok).toBe(false);
    expect(line.canSubscribe('different', phone.topic)).toBe(false);
    expect(line.canSubscribe('phone', phone.topic)).toBe(true);
    expect(signal(phone, 'phone', 'stage.change').ok).toBe(false);
    expect(signal(receiver, 'tv', 'report').ok).toBe(false);
    expect(signal(phone, 'phone', 'offer').code).toBe('UNEXPECTED_PHASE');
    expect(signal(receiver, 'tv', 'waiting').ok).toBe(true);
    expect(signal(phone, 'phone', 'offer', 0, { credential: 'redact' }).message.payload).toEqual({});
    expect(signal(phone, 'phone', 'offer').code).toBe('STALE_SIGNAL');
    expect(signal(receiver, 'tv', 'answer', 1).ok).toBe(true);
    expect(signal(receiver, 'tv', 'heartbeat', 2).ok).toBe(true);
    expect(signal(phone, 'phone', 'media-verified', 1).ok).toBe(true);
    expect(signal(receiver, 'tv', 'media-verified', 3).ok).toBe(true);
    expect(signal(parent, 'phone', 'offer').code).toBe('UNEXPECTED_PHASE');
    expect(line.get(callId).state).toBe('reserved');
    expect(effects).toEqual([]);
    line.disconnect('phone');
    expect(line.canSubscribe('phone', phone.topic)).toBe(false);
    expect(authorize(phone, 'phone', 'replacement').ok).toBe(true);
  });

  it.each(['expire', 'end'])('revokes both ends on parent %s and restores once', async reason => {
    const { line, callId, owner, start, authorize, signal, effects } = await fixture();
    const { phone, receiver } = start();
    if (reason === 'expire') await vi.advanceTimersByTimeAsync(CALL_SETUP_TTL_MS);
    else await line.end(callId, owner);
    expect(authorize(phone, 'phone').ok).toBe(false);
    expect(authorize(receiver, 'tv').ok).toBe(false);
    expect(line.canSubscribe('tv', phone.topic)).toBe(false);
    expect(signal(phone, 'phone', 'heartbeat').ok).toBe(false);
    expect(line.attach(callId, owner).kind).toBe('not_found');
    await line.end(callId, owner);
    expect(effects).toEqual(['release', '/screen/home']);
  });

  it('cannot keep the parent alive with child heartbeats alone', async () => {
    const { line, parent, screen, start, signal, authorize, effects } = await fixture();
    const tv = { ...screen, peerId: screen.tvPeerId, credential: screen.tvCredential };
    expect(authorize(tv, 'tv').ok).toBe(true);
    expect(signal(tv, 'tv', 'waiting').ok).toBe(true);
    expect(signal(parent, 'phone', 'offer').ok).toBe(true);
    expect(signal(tv, 'tv', 'answer', 1).ok).toBe(true);
    expect(signal(parent, 'phone', 'media-verified', 1).ok).toBe(true);
    expect(signal(tv, 'tv', 'media-verified', 2).ok).toBe(true);
    const { phone, receiver } = start();
    await vi.advanceTimersByTimeAsync(19_000);
    expect(signal(phone, 'phone', 'heartbeat').ok).toBe(true);
    expect(signal(receiver, 'tv', 'heartbeat').ok).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(line.get(parent.callId).state).toBe('expired');
    expect(authorize(phone, 'phone').ok).toBe(false);
    expect(effects).toEqual(['hold', 'release', '/screen/home']);
  });

  it('rejects an unnamed stop and a credential from a different active parent', async () => {
    const { line, parent, reserve, start } = await fixture();
    const { body: other } = await line.reserve({ ...reserve, deviceId: 'other' });
    expect(line.startShare(parent.callId, other.phoneCredential).kind).toBe('not_found');
    const { phone } = start();
    expect(line.stopShare(parent.callId, undefined, parent.credential).kind).toBe('not_found');
    expect(line.stopShare(parent.callId, phone.callId, other.phoneCredential).kind).toBe('not_found');
    expect(line.canSubscribe('phone', phone.topic)).toBe(true);
  });

  it('requires an authorized socket and refuses oversized child signals before consuming a sequence', async () => {
    const { line, attach, authorize, signal } = await fixture();
    const phone = attach().body;
    expect(line.canSubscribe(undefined, phone.topic)).toBe(false);
    expect(authorize(phone, 'phone').ok).toBe(true);
    expect(signal(phone, 'phone', 'ready', 0, { raw: 'x'.repeat(33_000) }).code).toBe('MESSAGE_TOO_LARGE');
    expect(signal(phone, 'phone', 'ready').ok).toBe(true);
  });

  it('closes the share as soon as a parent hangup is accepted', async () => {
    const { line, parent, start, signal } = await fixture();
    const { phone } = start();
    expect(signal(parent, 'phone', 'hangup').ok).toBe(true);
    expect(line.canSubscribe('phone', phone.topic)).toBe(false);
  });

  it('stops only the named share, closes its opening and ignores a delayed end', async () => {
    const { line, callId, parent, screen, start, authorize, open, stage, notices, effects } = await fixture();
    const { phone } = start();
    expect(open(phone.callId).ok).toBe(true);
    expect(stage({ do: 'show', size: 'away' }).ok).toBe(true);
    expect(line.canSubscribe('phone', phone.topic)).toBe(true);
    const stop = () => line.stopShare(callId, phone.callId, screen.tvCredential);
    expect(stop().kind).toBe('ok');
    expect(authorize(phone, 'phone').ok).toBe(false);
    expect(notices).toContainEqual(expect.objectContaining({ type: 'stage.now', topic: parent.topic, payload: expect.objectContaining({ item: null, number: 3 }) }));
    expect(JSON.stringify(notices)).not.toContain('secret-');
    expect(line.canSubscribe('phone', parent.topic)).toBe(true);
    const next = start().phone;
    expect(open(next.callId).ok).toBe(true);
    expect(stop().kind).toBe('ok');
    expect(line.canSubscribe('phone', next.topic)).toBe(true);
    expect(stage({ do: 'close', opening: next.callId }).ok).toBe(true);
    expect(line.canSubscribe('phone', next.topic)).toBe(false);
    expect(effects).toEqual([]);
  });

  it('retires a pending opening and leaves unrelated stage items untouched', async () => {
    const { line, callId, parent, start, open, stage, notices } = await fixture();
    expect(open('book').ok).toBe(true);
    const { phone } = start();
    expect(line.stopShare(callId, phone.callId, parent.credential).kind).toBe('ok');
    expect(open(phone.callId).ok).toBe(false);
    expect(stage({ do: 'close', opening: 'book' }).ok).toBe(true);
    const next = start().phone;
    expect(open(next.callId).ok).toBe(true);
    expect(open('another').message.payload.item.id).toBe('another');
    expect(line.canSubscribe('phone', next.topic)).toBe(false);
    expect(notices.some(message => message.type === 'stage.now')).toBe(false);
  });

  it.each(['phone', 'tv', 'leaving', 'resume', 'rejoin'])('ends the share on %s departure and keeps the parent', async action => {
    const { line, callId, parent, owner, join, open, start, signal } = await fixture();
    const { phone, receiver } = start();
    expect(open(phone.callId).ok).toBe(true);
    if (action === 'resume') expect(line.resume(callId, owner).body.stage.item).toBeNull();
    else if (action === 'rejoin') expect(join().body.stage.item).toBeNull();
    else if (action === 'leaving') line.leaving(callId, owner, parent.credential);
    else expect(signal(action === 'phone' ? phone : receiver, action, 'hangup').ok).toBe(true);
    expect(line.canSubscribe('tv', phone.topic)).toBe(false);
    expect(line.hasActive('tv')).toBe(true);
  });
});
