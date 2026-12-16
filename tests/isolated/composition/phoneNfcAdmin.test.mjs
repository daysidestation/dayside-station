/**
 * The phone as a tag administrator, end to end in process: the real tap ingress, the real
 * tag admin, the real YamlTriggerConfigRepository (in-memory disk), the real trigger
 * dispatch and the real device-trust proofs (fake key store and clock, real ECDSA).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createPhoneNfcTapIngress, createPhoneNfcTagAdmin } from '../../../__capabilities/device-dispatch/server/composition/phoneNfcTaps.mjs';
import { TriggerDispatchService } from '../../../__capabilities/device-dispatch/server/application/TriggerDispatchService.mjs';
import { YamlTriggerConfigRepository } from '../../../__capabilities/device-dispatch/server/adapters/YamlTriggerConfigRepository.mjs';
import { createDeviceTrustModule } from '../../../__capabilities/device-trust/server/public.mjs';
import { DeviceKey } from '../../../__capabilities/device-trust/server/domain/DeviceKey.mjs';
import { buildProofStatement, decisionDigest } from '../../../__capabilities/device-trust/server/domain/ProofStatement.mjs';
import { MemoryKeyStore } from '../../../__capabilities/device-trust/server/application/usecases/fixtures/testPorts.mjs';

const NOW = Date.parse('2026-12-16T18:00:00Z');
const SECRET = 'phone-location-secret';

const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const spki = (p) => p.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
const bioKey = new DeviceKey({
  deviceId: 'phone', keyId: 'bio-1', purpose: 'biometric', publicKeySpki: spki(pair), status: 'active',
  attestation: { securityLevel: 'StrongBox', verifiedBoot: 'Verified', packageName: 'p', signerDigest: 'd', userAuth: 'biometric-per-use' },
  enrolledAt: '2026-12-08T17:00:00.000Z', confirmedAt: '2026-12-08T17:01:00.000Z', confirmedBy: 'user_1',
});

function build({ admin = { nfc_admin: true }, files } = {}) {
  const disk = {
    'triggers/sources': {
      phone: { modality: 'nfc', target: 'livingroom-tv', action: 'play', auth_token: SECRET },
      livingroom: { modality: 'nfc', target: 'livingroom-tv', action: 'play' },
    },
    'triggers/responses': {}, 'triggers/endpoints': {}, 'triggers/nfc.observed': {},
    'triggers/bindings/nfc/books': { '04aa': { note: 'Dumbo', plex: 620669 } },
    'triggers/bindings/nfc/stickers': { '04bb': { note: 'Front door', action: 'scene', scene: 'lock-up' } },
    'triggers/bindings/nfc/unsorted': { '04cc': { scanned_at: '2026-12-15 09:00:00' } },
    ...(files ?? {}),
  };
  const dirFiles = Object.keys(disk).filter((k) => k.startsWith('triggers/bindings/nfc/')).map((k) => `${k.split('/').pop()}.yml`);
  const observed = [];
  const repo = new YamlTriggerConfigRepository({
    saveFile: (p, d) => { disk[p] = JSON.parse(JSON.stringify(d)); },
    observedStore: { has: () => false, record: async (uid, at) => { observed.push([uid, at]); } },
  });
  const registry = repo.loadRegistry({
    loadFile: (p) => disk[p],
    listDir: (p) => (p === 'triggers/bindings/nfc' ? dirFiles : []),
  });
  return { repo, registry, disk, observed };
}

describe('phone NFC tag admin', () => {
  let now; let logger; let actuation; let h; let ingress; let tagAdmin; let trust; let device; let contentTitles;

  const make = (opts) => {
    h = build(opts);
    const dispatch = new TriggerDispatchService({
      config: h.registry, contentIdResolver: { resolve: (id) => (/^plex:\d+$/.test(id) ? { id } : null) },
      actuationGateway: actuation, tagWriter: h.repo, logger, clock: () => now, createDispatchId: () => 'd-1',
      scheduler: { after: () => () => {} }, timezone: 'America/Los_Angeles',
    });
    tagAdmin = createPhoneNfcTagAdmin({
      tags: h.repo, deviceConfigOf: (id) => (id === 'phone' ? device : null),
      describeContent: async (id) => (contentTitles[id] ? { title: contentTitles[id] } : null),
      deviceProofs: trust, logger,
    });
    ingress = createPhoneNfcTapIngress({
      triggerDispatchService: dispatch, triggerConfig: h.registry, ownerOf: (id) => (id === 'phone' ? 'user_1' : null),
      deviceProofs: trust, tagAdmin, logger,
    });
  };

  beforeEach(() => {
    now = NOW;
    device = { owner: 'user_1', nfc_admin: true };
    contentTitles = { 'plex:111': 'The Jungle Book', 'plex:620669': 'Dumbo' };
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => logger };
    actuation = {
      clearDevice: vi.fn().mockResolvedValue({ ok: true }), openDevice: vi.fn(), activateScene: vi.fn().mockResolvedValue({ ok: true }),
      invokeHomeAction: vi.fn(), sendTransport: vi.fn(() => ({ handled: false })), sendNotification: vi.fn().mockResolvedValue({}),
      disableAutomation: vi.fn(), enableAutomation: vi.fn(),
    };
    trust = createDeviceTrustModule({
      ownerOf: (id) => (id === 'phone' ? 'user_1' : null), checkDeviceToken: () => true, now: () => now,
      adapters: { keys: new MemoryKeyStore([bioKey]) }, logger,
    });
    make();
  });

  const tap = (over = {}) => ingress.handleTap({ deviceId: 'phone', uid: '04aa', tapId: `tap-${Math.random().toString(36).slice(2, 10)}`, lockState: 'unlocked', ...over });
  const change = (over = {}) => tagAdmin.handle({ deviceId: 'phone', requestId: `req-${Math.random().toString(36).slice(2, 10)}`, op: 'map', uid: '04cc', contentId: 'plex:111', lockState: 'unlocked', ...over });
  const books = () => h.disk['triggers/bindings/nfc/books'];
  const unsorted = () => h.disk['triggers/bindings/nfc/unsorted'];

  /** What the phone does with a 428: sign the nfc:admin statement for exactly this change. */
  const proofFor = (subject, challenge, { context = 'nfc:admin' } = {}) => {
    const signedAt = new Date(now).toISOString();
    const text = buildProofStatement({ deviceId: 'phone', keyId: 'bio-1', context, subject, digest: decisionDigest(null), nonce: challenge.nonce, signedAt });
    return { keyId: 'bio-1', nonceId: challenge.id, signedAt, signature: sign('sha256', Buffer.from(text, 'utf8'), { key: pair.privateKey, dsaEncoding: 'der' }).toString('base64url') };
  };

  describe('a tap on an admin phone', () => {
    it('a book tag is administered, not played', async () => {
      const out = await tap();
      expect(out).toMatchObject({
        ok: true, status: 'admin',
        admin: { state: 'mapped', uid: '04aa', note: 'Dumbo', mapping: { contentId: 'plex:620669', title: 'Dumbo' } },
      });
      expect(actuation.sendNotification).not.toHaveBeenCalled();
      expect(logger.info.mock.calls.some(([e]) => e === 'trigger.fired')).toBe(false);
    });

    it('an unregistered tag says it is not mapped and leaves a trail', async () => {
      const out = await tap({ uid: '04:EE:00:11:22:33:44' });
      expect(out).toMatchObject({ ok: true, status: 'admin', admin: { state: 'unmapped', uid: '04ee0011223344' } });
      expect(h.observed.map(([uid]) => uid)).toEqual(['04ee0011223344']);
    });

    it('an inbox tag is unmapped, and not recorded again', async () => {
      const out = await tap({ uid: '04cc' });
      expect(out.admin).toMatchObject({ state: 'unmapped', uid: '04cc' });
    });

    it('a sticker still fires', async () => {
      const out = await tap({ uid: '04bb' });
      expect(out.status).not.toBe('admin');
      expect(actuation.activateScene).toHaveBeenCalledWith('lock-up');
    });

    it('a phone that is not an admin does not get the admin answer', async () => {
      device = { owner: 'user_1' };
      const out = await tap();
      expect(out.status).not.toBe('admin');
    });

    it('the admin answer is not kept: a retry after a change sees the new state', async () => {
      const first = await tap({ uid: '04cc', tapId: 'tap-same-1' });
      expect(first.admin.state).toBe('unmapped');
      await change();
      const again = await tap({ uid: '04cc', tapId: 'tap-same-1' });
      expect(again.admin).toMatchObject({ state: 'mapped', mapping: { contentId: 'plex:111' } });
    });
  });

  describe('Create and Edit (map)', () => {
    it('maps an inbox tag to content: it moves to books.yml and the live registry sees it at once', async () => {
      const out = await change();
      expect(out).toMatchObject({ ok: true, status: 'mapped', admin: { state: 'mapped', uid: '04cc', mapping: { contentId: 'plex:111', title: 'The Jungle Book' } } });
      expect(books()['04cc']).toEqual({ note: 'The Jungle Book', plex: 111 });
      expect(unsorted()).toEqual({});
      expect(h.registry.nfc.tags['04cc'].global.plex).toBe(111);
    });

    it('maps a stranger (a tag home has never seen)', async () => {
      const out = await change({ uid: '04:FF:00:00:00:00:01' });
      expect(out.status).toBe('mapped');
      expect(books()['04ff0000000001']).toEqual({ note: 'The Jungle Book', plex: 111 });
    });

    it('edits an existing mapping and keeps the note the person typed', async () => {
      const out = await change({ uid: '04aa' });
      expect(out.status).toBe('mapped');
      expect(books()['04aa']).toEqual({ note: 'Dumbo', plex: 111 });
    });

    it('refuses a sticker', async () => {
      const out = await change({ uid: '04bb' });
      expect(out).toMatchObject({ ok: false, status: 'STICKER_TAG' });
      expect(h.disk['triggers/bindings/nfc/stickers']['04bb'].scene).toBe('lock-up');
    });

    it('a retry of the same requestId changes nothing twice', async () => {
      const first = await change({ requestId: 'req-once-1' });
      books()['04cc'].note = 'edited by hand';
      const second = await change({ requestId: 'req-once-1' });
      expect(second).toEqual(first);
      expect(books()['04cc'].note).toBe('edited by hand');
    });
  });

  describe('Remove', () => {
    it('sends the tag back to the inbox as unknown, keeping its note', async () => {
      const out = await change({ op: 'remove', uid: '04aa', contentId: undefined });
      expect(out).toMatchObject({ ok: true, status: 'removed', admin: { state: 'unmapped', uid: '04aa', note: 'Dumbo' } });
      expect(books()['04aa']).toBeUndefined();
      expect(unsorted()['04aa']).toMatchObject({ note: 'Dumbo' });
      expect(unsorted()['04aa'].plex).toBeUndefined();
    });

    it('a tag home has never seen is UNKNOWN_TAG', async () => {
      const out = await change({ op: 'remove', uid: '04ab', contentId: undefined });
      expect(out).toMatchObject({ ok: false, status: 'UNKNOWN_TAG' });
    });

    it('refuses a sticker', async () => {
      expect(await change({ op: 'remove', uid: '04bb', contentId: undefined })).toMatchObject({ status: 'STICKER_TAG' });
    });
  });

  describe('who may change tags', () => {
    it('a phone that is not an admin is refused', async () => {
      device = { owner: 'user_1' };
      expect(await change()).toMatchObject({ ok: false, status: 'NOT_ADMIN' });
      expect(books()['04cc']).toBeUndefined();
    });

    it('an unknown device is refused', async () => {
      expect(await tagAdmin.handle({ deviceId: 'tablet', requestId: 'req-12345678', op: 'map', uid: '04cc', contentId: 'plex:1' })).toMatchObject({ status: 'NOT_ADMIN' });
    });

    it('malformed requests are BAD_REQUEST and write nothing', async () => {
      for (const over of [
        { uid: '' }, { uid: 7 }, { requestId: 'x' }, { op: 'delete' }, { contentId: 'nope' }, { contentId: 'plex:' },
        { contentId: 'action:clear x' }, { lockState: 'maybe' }, { op: 'remove', contentId: 'plex:1' },
      ]) {
        expect(await change(over)).toMatchObject({ ok: false, status: 'BAD_REQUEST' });
      }
      expect(books()['04cc']).toBeUndefined();
    });

    it('a content key that would change what a tag does is refused', async () => {
      for (const contentId of ['action:clear', 'note:hello', 'scene:lock-up', 'target:livingroom-tv']) {
        const out = await change({ contentId });
        expect(out.ok).toBe(false);
        expect(out.status).toBe('BAD_REQUEST');
      }
      expect(h.registry.nfc.tags['04cc'].global.action).toBeUndefined();
    });
  });

  describe('the require gate', () => {
    it('unlock (the default): a locked phone is asked to unlock, the same request then goes through', async () => {
      const first = await change({ requestId: 'req-unlock-1', lockState: 'locked' });
      expect(first).toMatchObject({ ok: false, status: 'UNLOCK_REQUIRED' });
      expect(books()['04cc']).toBeUndefined();
      const retry = await change({ requestId: 'req-unlock-1', lockState: 'unlocked' });
      expect(retry.status).toBe('mapped');
    });

    it('an unknown lock state does not pass unlock', async () => {
      expect((await change({ lockState: undefined })).status).toBe('UNLOCK_REQUIRED');
    });

    it('none: a locked phone may change tags', async () => {
      device = { owner: 'user_1', nfc_admin: true, nfc_admin_require: 'none' };
      expect((await change({ lockState: 'locked' })).status).toBe('mapped');
    });

    describe('biometric', () => {
      beforeEach(() => { device = { owner: 'user_1', nfc_admin: true, nfc_admin_require: 'biometric' }; });
      const subjectOf = (req) => `${req.op}:${req.uid}:${req.contentId ?? '-'}:${req.requestId}`;

      it('asks for a fingerprint, then the signed request goes through, once', async () => {
        const req = { requestId: 'req-bio-0001', op: 'map', uid: '04cc', contentId: 'plex:111' };
        const first = await change(req);
        expect(first).toMatchObject({ ok: false, status: 'CONFIRMATION_REQUIRED', challenge: expect.any(Object) });
        expect(books()['04cc']).toBeUndefined();
        const proof = proofFor(subjectOf(req), first.challenge);
        const done = await change({ ...req, proof });
        expect(done.status).toBe('mapped');
        expect(books()['04cc'].plex).toBe(111);
        const replay = await change({ ...req, proof });
        expect(replay).toMatchObject({ ok: false, status: 'PROOF_REFUSED', code: 'NONCE_USED' });
      });

      it('a proof for one change cannot be used for another', async () => {
        const asked = { requestId: 'req-bio-0002', op: 'map', uid: '04cc', contentId: 'plex:111' };
        const first = await change(asked);
        const proof = proofFor(subjectOf(asked), first.challenge);
        const out = await change({ ...asked, contentId: 'plex:222', proof });
        expect(out).toMatchObject({ ok: false, status: 'PROOF_REFUSED' });
        expect(books()['04cc']).toBeUndefined();
      });

      it('a proof signed for a sticker tap (nfc:tap) is not an admin proof', async () => {
        const req = { requestId: 'req-bio-0003', op: 'remove', uid: '04aa', contentId: undefined };
        const first = await change(req);
        const proof = proofFor(subjectOf(req), first.challenge, { context: 'nfc:tap' });
        const out = await change({ ...req, proof });
        expect(out).toMatchObject({ ok: false, status: 'PROOF_REFUSED' });
        expect(books()['04aa']).toBeDefined();
      });
    });
  });

  it('logs a change with the device, tag and outcome, and never a proof', async () => {
    await change({ requestId: 'req-log-0001' });
    const line = logger.info.mock.calls.find(([e]) => e === 'nfc.phone.admin');
    expect(line[1]).toMatchObject({ deviceId: 'phone', uid: '04cc', op: 'map', status: 'mapped', requestId: 'req-log-0001', contentId: 'plex:111' });
    expect(JSON.stringify(line[1])).not.toMatch(/signature|nonce|proof/i);
  });
});
