/**
 * The phone as a tag administrator, end to end in process: the real tap ingress, the real
 * tag admin, the real YamlTriggerConfigRepository (in-memory disk), the real trigger
 * dispatch and the real device-trust proofs (fake key store and clock, real ECDSA).
 */
import { ResolverRegistry } from '../../../__capabilities/device-dispatch/server/domain/services/ResolverRegistry.mjs';
import * as guard from '../../../__capabilities/device-dispatch/server/application/guards/authorize.mjs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPhoneNfcTapIngress, createPhoneNfcTagAdmin } from '../../../__capabilities/device-dispatch/server/composition/phoneNfcTaps.mjs';
import { TriggerDispatchService } from '../../../__capabilities/device-dispatch/server/application/TriggerDispatchService.mjs';
import { createDeviceTrustModule } from '../../../__capabilities/device-trust/server/public.mjs';
import { MemoryKeyStore } from '../../../__capabilities/device-trust/server/application/usecases/fixtures/testPorts.mjs';

import { NOW, bioKey, build, signedAdminProof } from './phoneNfcFixtures.mjs';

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
      userService:{getHouseholdRoster:()=>[{id:'a',name:'Ana'},{id:'b',name:'Bob'}]},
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
  const proofFor = (subject, challenge, { context = 'nfc:admin' } = {}) =>
    signedAdminProof(subject, challenge, { context, now });

  describe('a tap on an admin phone', () => {
    it('ordinaryPhoneScans', async () => {
      make({files:{'triggers/bindings/nfc/cards':{'04dd':{school_learner:'a',plex:3}}}});
      const normalDispatchKinds=[];
      for (const [uid,kind] of [['04aa','content'],['04cc','unmapped'],['04dd','person'],['04bb','action']]) {
        const result=await tap({uid});
        if (result.status === 'triggered') normalDispatchKinds.push(kind);
        else expect(result.admin.kind).toBe(kind);
      }
      expect(normalDispatchKinds).toEqual(['action']);
      expect(actuation.activateScene).toHaveBeenCalledOnce();
    });

    it('gates Run by the current action revision and deduplicates retries',async()=>{
      const {admin:{revision}}=await tap({uid:'04bb',edit:true});
      const req={uid:'04bb',runRevision:revision,tapId:'run-0001'};
      expect((await tap({...req,runRevision:'0'.repeat(32)})).status).toBe('STALE_REVISION');
      await tap(req);
      await tap(req);
      expect(actuation.activateScene).toHaveBeenCalledOnce();
    });

    it('pins ordinary admin trigger resolution during authorization', async () => {
      await h.repo.setNfcAction('04cc', {action:'scene', scene:'first'});
      const authorize = vi.spyOn(guard, 'authorize').mockImplementationOnce(async () => {
        await h.repo.replaceAssignment('04cc', {kind:'content', contentId:'plex:12'});
        return {approved:true};
      });
      try {
        expect((await tap({uid:'04cc'})).status).toBe('STALE_REVISION');
        expect(actuation.activateScene).not.toHaveBeenCalled();
        expect((await tap({uid:'04cc'})).admin.kind).toBe('content');
      } finally { authorize.mockRestore(); }
    });

    it('never consults the short UID registry before a write-only phone has read access', async () => {
      const lookup = vi.spyOn(h.repo, 'hasNfcTag');
      const denied = Object.assign(new Error('Denied'), { accessDecision: { effect: 'deny' } });
      const authorize = (_, run) => run({
        grants: () => ({ canRead: false, canMap: true }),
        authorizeAdditional: async action => {
          expect(action).toBe('nfc.tags.read');
          throw denied;
        },
      });
      for (const uid of ['04cc', '1001']) {
        expect(await change({ uid, authorize })).toMatchObject({ code: 'READ_REQUIRED' });
        await expect(change({ uid, authorize, revision: '0'.repeat(32) })).rejects.toBe(denied);
      }
      expect(lookup).not.toHaveBeenCalled();
    });

    it('allows a short physical scan but refuses new partial explicit reads and legacy writes', async () => {
      const uid = '1001';
      expect((await change({uid})).status).toBe('BAD_REQUEST');
      expect((await change({uid, op:'read',contentId:undefined})).status).toBe('BAD_REQUEST');
      expect((await tap({uid})).admin.state).toBe('unmapped');
      expect(h.observed[0][0]).toBe(uid);
      expect((await change({uid})).status).toBe('mapped');
    });

    it('rejects Run if the action changes while dispatch authorization is pending', async () => {
      await h.repo.setNfcAction('04cc', {action:'scene', scene:'first'});
      const runRevision = h.repo.revisionFor('04cc');
      const authorize = vi.spyOn(guard, 'authorize').mockImplementationOnce(async () => {
        await h.repo.setNfcAction('04cc', {action:'scene', scene:'second'});
        return {approved:true};
      });
      try {
        expect((await tap({uid:'04cc', runRevision})).status).toBe('STALE_REVISION');
        expect(actuation.activateScene).not.toHaveBeenCalled();
        expect((await tap({uid:'04cc', runRevision:h.repo.revisionFor('04cc')})).status).toBe('triggered');
        expect(actuation.activateScene).toHaveBeenCalledWith('scene.second');
      } finally { authorize.mockRestore(); }
    });

    it('checks Run again when resolution retries after refresh', async () => {
      await h.repo.setNfcAction('04cc', {action:'scene', scene:'first'});
      const runRevision = h.repo.revisionFor('04cc');
      const resolver = vi.spyOn(ResolverRegistry, 'resolve').mockReturnValueOnce(null);
      vi.spyOn(h.repo, 'refreshNfcTags').mockImplementationOnce(async () => {
        await h.repo.setNfcAction('04cc', {action:'scene', scene:'second'});
        return {updated:1};
      });
      try {
        expect((await tap({uid:'04cc', runRevision})).status).toBe('STALE_REVISION');
        expect(resolver).toHaveBeenCalledOnce();
        expect(actuation.activateScene).not.toHaveBeenCalled();
      } finally { resolver.mockRestore(); }
    });

    it('inspectionNeverDispatches', async () => {
      expect((await tap({uid:'04bb',edit:true})).admin.state).toBe('action');
      device.nfc_admin=false;
      await tap({uid:'04bb',edit:true});
      const inspectionDispatches=actuation.activateScene.mock.calls;
      expect(inspectionDispatches).toHaveLength(0);
    });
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

    it('describing an unknown tag leaves observation to tap submission', async () => {
      const view = await tagAdmin.describe({ deviceId: 'phone', uid: '04eeee' });
      expect(view.state).toBe('unmapped');
      expect(h.observed).toEqual([]);
    });

    it('an inbox tag is unmapped, and not recorded again', async () => {
      const out = await tap({ uid: '04cc' });
      expect(out.admin).toMatchObject({ state: 'unmapped', uid: '04cc' });
    });

    it('a sticker still fires', async () => {
      const out = await tap({ uid: '04bb' });
      expect(out.status).not.toBe('admin');
      expect(actuation.activateScene).toHaveBeenCalledWith('lock-up');
      expect(JSON.stringify(logger.info.mock.calls)).not.toContain('04bb');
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

    it.each([[true,true],[false,false],[true,false],[false,true]])(
      'serializes conflicting simultaneous request IDs (typed %s and %s)', async (first, second) => {
        const request = (uid, typed) => change({
          uid, requestId:'req-conflict', revision:typed ? h.repo.revisionFor(uid) : undefined,
        });
        const [accepted, refused] = await Promise.all([request('04cc', first), request('04aa', second)]);
        expect(accepted.ok).toBe(true);
        expect(refused.status).toBe('BAD_REQUEST');
        expect(books()['04cc'].plex).toBe(111);
        expect(books()['04aa'].plex).toBe(620669);
      },
    );

    it('reauthorizes queued retries before returning a cached write', async () => {
      const requestId = 'request-queued';
      const authorize = vi.fn(() => {
        expect(books()['04cc'].plex).toBe(111);
        throw new Error('revoked');
      });
      const [first, retry] = await Promise.allSettled([change({requestId}), change({requestId,authorize})]);
      expect(first.value.ok).toBe(true);
      expect(retry.reason.message).toBe('revoked');
      expect(authorize).toHaveBeenCalledOnce();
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
      const out = await change({ op: 'remove', uid: '04ab1122', contentId: undefined });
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

      it.each([
        [{personId:'a'},{personId:'b'}],
        [{trigger:{action:'ha-service',service:'light.toggle',data:{level:2,name:'é'}}},
         {trigger:{action:'ha-service',service:'light.toggle',data:{level:3,name:'é'}}}],
      ])('binds signed mutations to the complete value',async (original,altered)=>{
        const revision=h.repo.revisionFor('04cc');
        const req={requestId:'req-bio-typed',contentId:undefined,revision,...original};
        const first=await change(req);
        const proof=proofFor(first.challenge.subject,first.challenge);
        expect((await change({...req,...altered,proof})).status).toBe('PROOF_REFUSED');
        expect(h.repo.revisionFor('04cc')).toBe(revision);
        const fresh=await change(req);
        const accepted=await change({...req,proof:proofFor(fresh.challenge.subject,fresh.challenge)});
        expect(accepted.admin.mapping).toMatchObject(original);
      });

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

  it('logs a change with the device and outcome without tag or proof material', async () => {
    await change({ requestId: 'req-log-0001' });
    const line = logger.info.mock.calls.find(([e]) => e === 'nfc.phone.admin');
    expect(line[1]).toMatchObject({ deviceId: 'phone', op: 'map', status: 'mapped', requestId: 'req-log-0001' });
    expect(JSON.stringify(line[1])).not.toMatch(/signature|nonce|proof|04cc|plex:111/i);
  });
});
