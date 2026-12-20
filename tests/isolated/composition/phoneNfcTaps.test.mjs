/**
 * The phone's sticker taps end to end in process: PhoneNfcTapIngress over the real
 * TriggerDispatchService and the real device-trust proofs (fake key store and clock,
 * real ECDSA).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createPhoneNfcTapIngress } from '../../../__capabilities/device-dispatch/server/composition/phoneNfcTaps.mjs';
import { TriggerDispatchService } from '../../../__capabilities/device-dispatch/server/application/TriggerDispatchService.mjs';
import { parseNfcTags } from '../../../__capabilities/device-dispatch/server/adapters/parsers/nfcTagsParser.mjs';
import { createDeviceTrustModule } from '../../../__capabilities/device-trust/server/public.mjs';
import { DeviceKey } from '../../../__capabilities/device-trust/server/domain/DeviceKey.mjs';
import { buildProofStatement, decisionDigest } from '../../../__capabilities/device-trust/server/domain/ProofStatement.mjs';
import { MemoryKeyStore } from '../../../__capabilities/device-trust/server/application/usecases/fixtures/testPorts.mjs';

const NOON_LA = Date.parse('2026-12-08T20:00:00Z');
const LATE_LA = Date.parse('2026-12-09T07:30:00Z'); // 23:30 in Los Angeles
const SECRET = 'phone-location-secret';

const STICKERS = {
  '04:A1:B2:C3:D4:E5:F6': {
    note: 'Dining table, underside', home: 'dining-room', action: 'scene', scene: 'ambience',
    when: { time: '06:00-23:00' },
    phone_response: { attention: 'heads-up', title: 'TV: ambience', vibration: 'tick', timeoutSec: 4 },
    variants: [
      { when: { users: ['user_3'] }, scene: 'kids-ambience' },
      { when: { target_state: 'playing' }, action: 'clear', phone_response: { attention: 'passive', title: 'TV cleared' } },
    ],
  },
  '04:00:00:00:00:00:01': { note: 'Front door', action: 'scene', scene: 'lock-up', require: 'unlock' },
  '04:00:00:00:00:00:02': { note: 'Garage', action: 'scene', scene: 'garage-open', require: 'biometric',
    phone_response: { title: 'Garage opening', vibration: 'double' } },
};

const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const devicePair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const spki = (p) => p.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
const key = (keyId, purpose, p) => new DeviceKey({
  deviceId: 'phone', keyId, purpose, publicKeySpki: spki(p), status: 'active',
  attestation: { securityLevel: 'StrongBox', verifiedBoot: 'Verified', packageName: 'p', signerDigest: 'd', userAuth: purpose === 'biometric' ? 'biometric-per-use' : 'none' },
  enrolledAt: '2026-12-08T17:00:00.000Z', confirmedAt: '2026-12-08T17:01:00.000Z', confirmedBy: 'user_1',
});

describe('phone NFC sticker taps', () => {
  let startAmbience;
  let learnerActions; let usage; let dispatch; let now; let actuation; let logger; let states; let ingress; let trust; let config;

  beforeEach(() => {
    now = NOON_LA;
    states = {};
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => logger };
    actuation = {
      clearDevice: vi.fn().mockResolvedValue({ ok: true }), openDevice: vi.fn(), activateScene: vi.fn().mockResolvedValue({ ok: true }),
      invokeHomeAction: vi.fn(), sendTransport: vi.fn(() => ({ handled: false })), sendNotification: vi.fn().mockResolvedValue({}),
      disableAutomation: vi.fn(), enableAutomation: vi.fn(),
    };
    config = {
      nfc: {
        locations: { phone: { target: 'livingroom-tv', action: 'scene', auth_token: SECRET, notify_unknown: 'mobile_app_phone', defaults: {} } },
        tags: parseNfcTags(STICKERS, new Set(['phone'])),
      },
    };
    const tagWriter = { recordObserved: vi.fn().mockResolvedValue({}), refreshNfcTags: vi.fn().mockResolvedValue({ added: [], updated: 0 }) };
    usage = { recordUse: vi.fn() };
    learnerActions = new Map();
    startAmbience = vi.fn().mockResolvedValue({ status: "started" });
    dispatch = new TriggerDispatchService({
      startAmbience,
      learnerActions, endpointGateway: {call: async () => null},
      nfcUsage: usage, config, contentIdResolver: { resolve: () => null }, actuationGateway: actuation, tagWriter, logger,
      clock: () => now, createDispatchId: () => 'd-1', scheduler: { after: () => () => {} },
      timezone: 'America/Los_Angeles', targetStateReader: { stateOf: (id) => states[id] ?? null },
    });
    trust = createDeviceTrustModule({
      ownerOf: (id) => (id === 'phone' ? 'user_1' : null), checkDeviceToken: () => true, now: () => now,
      adapters: { keys: new MemoryKeyStore([key('bio-1', 'biometric', pair), key('device-1', 'device', devicePair)]) }, logger,
    });
    ingress = createPhoneNfcTapIngress({
      triggerDispatchService: dispatch, triggerConfig: config, ownerOf: (id) => (id === 'phone' ? 'user_1' : null),
      nfcUsage: usage, deviceProofs: trust, logger,
    });
    ingress.tagWriter = tagWriter;
  });

  const tap = (over = {}) => ingress.handleTap({ deviceId: 'phone', uid: '04:A1:B2:C3:D4:E5:F6', tapId: `tap-${Math.random().toString(36).slice(2, 10)}`, lockState: 'unlocked', ...over });
  const fired = () => logger.info.mock.calls.filter(([e]) => e === 'trigger.fired').map(([, d]) => d);

  /** What the phone does with a 428: sign the nfc:tap statement with the biometric key. */
  const proofFor = (tapId, challenge, { keyId = 'bio-1', p = pair } = {}) => {
    const signedAt = new Date(now).toISOString();
    const text = buildProofStatement({ deviceId: 'phone', keyId, context: 'nfc:tap', subject: tapId, digest: decisionDigest(null), nonce: challenge.nonce, signedAt });
    return { keyId, nonceId: challenge.id, signedAt, signature: sign('sha256', Buffer.from(text, 'utf8'), { key: p.privateKey, dsaEncoding: 'der' }).toString('base64url') };
  };

  it('inspects an ambience assignment safely and starts it once per ordinary tap', async () => {
    ingress.tagWriter.revisionFor = () => 'revision';
    config.nfc.tags = parseNfcTags({ '04a1b2c3d4e5f6': { action: 'ambience', target: 'tv', level: 'silent' } }, new Set(['phone']));
    ingress = createPhoneNfcTapIngress({
      triggerDispatchService: dispatch, triggerConfig: config, ownerOf: () => 'owner',
      tagAdmin: { isAdmin: () => true, isAction: () => true, actionRevision: () => 'revision', describe: () => ({ state: 'action' }) },
    });
    expect(await tap({ edit: true })).toMatchObject({ status: 'admin' });
    expect(startAmbience).not.toHaveBeenCalled();
    await tap({ tapId: 'ambience-1' });
    await tap({ tapId: 'ambience-1' });
    expect(startAmbience).toHaveBeenCalledTimes(1);
    expect(startAmbience).toHaveBeenCalledWith({ target: 'tv', level: 'silent' });
  });

  it('oneUsePerPhysicalTap', async () => {
    await tap({ tapId: 'physical-1' });
    await tap({ tapId: 'physical-1' });
    expect(usage.recordUse).toHaveBeenCalledTimes(1);
    expect(actuation.activateScene).toHaveBeenCalledTimes(1);
  });

  it('records one permitted preview across retries', async () => {
    ingress = createPhoneNfcTapIngress({
      nfcUsage: usage, triggerDispatchService: dispatch, triggerConfig: config,
      ownerOf: () => 'owner', tagAdmin: { isAdmin: () => true, isAction: () => false, describe: () => ({ state: 'mapped' }) },
    });
    const replies = await Promise.all([tap({ tapId: 'preview-1' }), tap({ tapId: 'preview-1' })]);
    for (const reply of replies) expect(reply).toMatchObject({ok:true,status:'admin',admin:{state:'mapped'}});
    expect(usage.recordUse).toHaveBeenCalledTimes(1);
    expect(usage.recordUse).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'preview-1', outcome: 'previewed' }));
    expect(actuation.activateScene).not.toHaveBeenCalled();
  });

  it('captures sticker kind before dispatch even when the assignment changes during actuation', async () => {
    let kind = 'sticker';
    ingress.tagWriter.describeNfcTag = () => ({kind});
    actuation.activateScene.mockImplementationOnce(async () => { kind = 'person'; return {ok:true}; });
    await tap();
    expect(usage.recordUse).toHaveBeenCalledWith(expect.objectContaining({kind:'action',outcome:'dispatched'}));
  });

  it.each([
    [{action:'script',endpoint:'missing'}, 'action'],
    [{school_learner:'a'}, 'person'],
    [{action:'scene',scene:'evening'}, 'action'],
  ])('does not report unsuccessful dispatch as a successful use for %j', async (global, kind) => {
    ingress.tagWriter.describeNfcTag = () => ({kind});
    config.nfc.tags['04a1b2c3d4e5f6'] = {global,overrides:{}};
    config.nfc.locations.phone.learner_action = 'print-agenda';
    actuation.activateScene.mockResolvedValue({refused:true});
    expect(await tap()).toMatchObject({ok:false,status:'FAILED'});
    expect(usage.recordUse).toHaveBeenCalledWith(expect.objectContaining({kind,outcome:'failed'}));
  });

  it.each(['unknown_learner','reading_session_refused','reading_session_failed','reading_session_handoff_skipped'])(
    'records a failed learner action for %s', async status => {
      config.nfc.tags['04a1b2c3d4e5f6'] = {global:{school_learner:'a'},overrides:{}};
      config.nfc.locations.phone.learner_action = 'reading-session';
      learnerActions.set('reading-session', async () => ({ status }));
      expect(await tap()).toMatchObject({ok:false,status:'FAILED'});
      expect(usage.recordUse).toHaveBeenCalledWith(expect.objectContaining({outcome:'failed'}));
    });

  it('records hard condition refusals separately from interim proof prompts', async () => {
    now = LATE_LA;
    expect((await tap()).status).toBe('CONDITION_NOT_MET');
    expect(usage.recordUse).toHaveBeenCalledWith(expect.objectContaining({outcome:'failed'}));
  });

  it('records only the first real home dispatch with the reader scan ID', async () => {
    config.nfc.locations.room = { ...config.nfc.locations.phone };
    const event = { source: 'nfc', location: 'room', value: '04a1b2c3d4e5f6' };
    const options = { token: SECRET, scanId: 'scan-1', readerId: 'reader-1' };
    await dispatch.handleEvent(event, { ...options, dryRun: true });
    await dispatch.handleEvent(event, options);
    await dispatch.handleEvent(event, options);
    expect(usage.recordUse).toHaveBeenCalledTimes(1);
    expect(usage.recordUse).toHaveBeenCalledWith(expect.objectContaining({ reader: 'reader-1', eventId: 'scan-1', outcome: 'dispatched' }));
    expect(actuation.activateScene).toHaveBeenCalledTimes(1);
  });

  it('a known sticker fires as the device owner and answers its phone response', async () => {
    const out = await tap();
    expect(out).toEqual({
      ok: true, status: 'triggered', label: 'TV: ambience',
      response: { attention: 'heads-up', title: 'TV: ambience', vibration: 'tick', timeoutSec: 4 },
    });
    expect(actuation.activateScene).toHaveBeenCalledWith('ambience');
    expect(fired().at(-1)).toMatchObject({ location: 'phone', ok: true, actor: { userId: 'user_1', deviceId: 'phone' }, transport: 'phone' });
  });

  it('the user is the device owner whatever the tap says', async () => {
    await ingress.handleTap({ deviceId: 'phone', uid: '04a1b2c3d4e5f6', tapId: 'tap-owner-1', lockState: 'unlocked', userId: 'user_3', actor: { userId: 'user_3' } });
    expect(actuation.activateScene).toHaveBeenCalledWith('ambience');
    expect(fired().at(-1).actor.userId).toBe('user_1');
  });

  it('a variant chosen by the user (the owner of the tapping phone)', async () => {
    usage = { recordUse: vi.fn() };
    dispatch = new TriggerDispatchService({
      nfcUsage: usage, config, contentIdResolver: { resolve: () => null }, actuationGateway: actuation, logger,
      clock: () => now, createDispatchId: () => 'd-2', scheduler: { after: () => () => {} }, timezone: 'America/Los_Angeles',
    });
    ingress = createPhoneNfcTapIngress({ triggerDispatchService: dispatch, triggerConfig: config, ownerOf: () => 'user_3', logger });
    await tap();
    expect(actuation.activateScene).toHaveBeenCalledWith('kids-ambience');
  });

  it('a variant chosen by the target state', async () => {
    states['livingroom-tv'] = 'playing';
    const out = await tap();
    expect(actuation.clearDevice).toHaveBeenCalled();
    expect(out).toMatchObject({ status: 'triggered', label: 'TV cleared', response: { attention: 'passive', title: 'TV cleared' } });
  });

  it('a condition refused: nothing fires and the phone is told not now', async () => {
    now = LATE_LA;
    const out = await tap();
    expect(out).toMatchObject({ ok: false, status: 'CONDITION_NOT_MET', label: 'TV: ambience', response: { title: 'TV: ambience: not now' } });
    expect(actuation.activateScene).not.toHaveBeenCalled();
  });

  it('an unknown sticker lands in the placeholder flow and the phone is told it was noted', async () => {
    const out = await tap({ uid: '04:99:99:99:99:99:99' });
    expect(out).toMatchObject({ ok: false, status: 'unknown', response: { attention: 'heads-up', title: 'New sticker noted' } });
    expect(ingress.tagWriter.recordObserved).toHaveBeenCalledWith('04999999999999', expect.any(String));
    expect(actuation.sendNotification).toHaveBeenCalledWith('mobile_app_phone', expect.objectContaining({ title: expect.stringContaining('New tag tapped') }));
  });

  it('require unlock: a locked tap is refused, the unlocked retry of the same tap fires', async () => {
    const first = await tap({ uid: '04:00:00:00:00:00:01', tapId: 'tap-unlock-1', lockState: 'locked' });
    expect(first).toMatchObject({ ok: false, status: 'UNLOCK_REQUIRED', response: { title: 'Unlock to use this sticker' } });
    expect(actuation.activateScene).not.toHaveBeenCalled();
    const retry = await tap({ uid: '04:00:00:00:00:00:01', tapId: 'tap-unlock-1', lockState: 'unlocked' });
    expect(retry).toMatchObject({ ok: true, status: 'triggered', label: 'Front door' });
    expect(actuation.activateScene).toHaveBeenCalledWith('lock-up');
  });

  it('a retried tapId gets the same answer and fires nothing again', async () => {
    const a = await tap({ tapId: 'tap-retry-1' });
    now += 40_000; // past the debounce window
    const b = await tap({ tapId: 'tap-retry-1' });
    expect(b).toEqual(a);
    expect(actuation.activateScene).toHaveBeenCalledTimes(1);
  });

  describe('require biometric', () => {
    const GARAGE = '04:00:00:00:00:00:02';

    it('a tap without a proof is answered with a challenge for this tap', async () => {
      const out = await tap({ uid: GARAGE, tapId: 'tap-bio-1' });
      expect(out).toMatchObject({ ok: false, status: 'CONFIRMATION_REQUIRED', code: 'CONFIRMATION_REQUIRED', challenge: { id: expect.any(String), nonce: expect.any(String), expiresAt: expect.any(String) } });
      expect(actuation.activateScene).not.toHaveBeenCalled();
    });

    it('the same tap with a valid biometric proof fires', async () => {
      const { challenge } = await tap({ uid: GARAGE, tapId: 'tap-bio-2' });
      expect(usage.recordUse).not.toHaveBeenCalled();
      const out = await tap({ uid: GARAGE, tapId: 'tap-bio-2', proof: proofFor('tap-bio-2', challenge) });
      expect(usage.recordUse).toHaveBeenCalledTimes(1);
      expect(out).toMatchObject({ ok: true, status: 'triggered', label: 'Garage opening', response: { vibration: 'double' } });
      expect(actuation.activateScene).toHaveBeenCalledWith('garage-open');
      expect(fired().at(-1)).toMatchObject({ ok: true, actor: { userId: 'user_1', deviceId: 'phone' } });
    });

    it('a replayed proof is refused NONCE_USED and fires nothing more', async () => {
      const { challenge } = await tap({ uid: GARAGE, tapId: 'tap-bio-3' });
      const body = { uid: GARAGE, tapId: 'tap-bio-3', proof: proofFor('tap-bio-3', challenge) };
      await tap(body);
      now += 40_000;
      const replay = await tap(body);
      expect(replay).toMatchObject({ ok: false, status: 'PROOF_REFUSED', code: 'NONCE_USED' });
      expect(actuation.activateScene).toHaveBeenCalledTimes(1);
    });

    it('a proof by the device key (no finger) is refused', async () => {
      const { challenge } = await tap({ uid: GARAGE, tapId: 'tap-bio-4' });
      const out = await tap({ uid: GARAGE, tapId: 'tap-bio-4', proof: proofFor('tap-bio-4', challenge, { keyId: 'device-1', p: devicePair }) });
      expect(out).toMatchObject({ ok: false, status: 'PROOF_REFUSED', code: 'KEY_PURPOSE' });
      expect(actuation.activateScene).not.toHaveBeenCalled();
    });

    it('a proof for another tap is refused', async () => {
      const { challenge } = await tap({ uid: GARAGE, tapId: 'tap-bio-5' });
      const out = await tap({ uid: GARAGE, tapId: 'tap-bio-6', proof: proofFor('tap-bio-6', challenge) });
      expect(out).toMatchObject({ ok: false, status: 'PROOF_REFUSED', code: 'NONCE_MISMATCH' });
    });
  });

  it('without the location secret the phone location refuses (so the GET route cannot fire a sticker as the phone)', async () => {
    usage = { recordUse: vi.fn() };
    dispatch = new TriggerDispatchService({
      nfcUsage: usage, config, contentIdResolver: { resolve: () => null }, actuationGateway: actuation, logger,
      clock: () => now, createDispatchId: () => 'd-3', scheduler: { after: () => () => {} },
    });
    expect(await dispatch.handleTrigger('phone', 'nfc', '04a1b2c3d4e5f6')).toMatchObject({ ok: false, code: 'AUTH_FAILED' });
    expect(await dispatch.handleTrigger('phone', 'nfc', '04a1b2c3d4e5f6', { token: SECRET })).toMatchObject({ ok: true });
  });

  it('a phone location that is not configured is NOT_SET_UP', async () => {
    delete config.nfc.locations.phone;
    expect(await tap()).toMatchObject({ ok: false, status: 'NOT_SET_UP', code: 'LOCATION_NOT_FOUND' });
  });

  it.each([
    ['no uid', { uid: '' }],
    ['a bad tapId', { tapId: 'x' }],
    ['a bad lock state', { lockState: 'maybe' }],
    ['a proof that is not an object', { proof: 'sig' }],
  ])('refuses %s as BAD_REQUEST', async (_name, over) => {
    expect(await tap(over)).toMatchObject({ ok: false, status: 'BAD_REQUEST' });
  });
});
