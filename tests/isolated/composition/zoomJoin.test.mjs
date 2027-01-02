import express from 'express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { expect, it, vi, onTestFinished } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { mountInspectableRouter } from '#system/http/inspectableRouterMount.mjs';
import { createApiExplorerRouter } from '#api/v1/routers/apiExplorer.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { workloadResolver } from '#api/middleware/deviceResolver.mjs';
import { mountAdministration, workloadScope } from '../../../__capabilities/iam/server/public.mjs';
import { createPolicyAdministration } from '#composition/access/policyAdministration.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { createAccessFoundation, selectInstalledContracts } from '#composition/access/foundation.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';
import { iamBrowserMounts } from './iamBrowserFixtures.mjs';
import { createDeviceApiRouter } from '#composition/modules/deviceApi.mjs';
import { meetingBody } from '#api/v1/routers/device.mjs';

it.each([false,true])('checks current browser and phone destination grants without NFC activation (enforce=%s)', async enforce => {
  const root = mkdtempSync(join(tmpdir(), 'zoom-access-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const member = { householdId:'home', accountId:'account', personId:'person', storageKey:'user', active:true,
    revision:1, roles:['owner'], ageClass:'adult' };
  const room = 'livingroom-tv';
  const control = { provider:'dayside-android', meetings:{ zoom:true }, host:'10.0.0.6', auth_ref:'control' };
  const devices = { phone:{ owner:'user', content_control:{ provider:'phone-inbox' } },
    [room]:{ type:'shield-tv', device_control:{}, content_control:control } };
  const configService = { getDataDir: () => root, getHouseholdPath: (key,id) => join(root,id,key),
    getAllHouseholdIds: () => ['home'], householdExists: id => id === 'home', getDefaultHouseholdId: () => 'home',
    getHouseholdAuth: () => ({ [room]:{ token:'synthetic' } }), getDeviceConfig:id=>devices[id],
    getHouseholdDevices: () => ({ devices }) };
  const dataService = new DataService({ configService });
  dataService.system.writeAtomic('auth/home-registry', { schema:'dayside-homes/v1', revision:1,
    homes:[{ householdId:'home', primary:true, personIds:['person'] }] });
  const contractRegistry = selectInstalledContracts({ enabled:true, configService, dataService, scopedHouseholds:['home'] });
  const runtime = createAccessFoundation({ configService, dataService, contractRegistry });
  runtime.memberships.write('home',{ householdId:'home', schema:'household-memberships/v1', revision:1, members:[member] });
  runtime.routes = { enabledFor:()=>true, isCurrent:()=>true };
  runtime.eligibilityConflicts = ()=>false;
  let current = true;
  runtime.sessionStore = { resolve:()=>current };
  const actions = ['device.meetings.read','device.meetings.join'];
  const grants = actions.flatMap(action => ['device','person'].map(kind=>({ action,id:action+'.'+kind,
    effect:'allow', scope:'resource', grantee:{ kind,id:kind==='device'?'phone':'person' }, resource:{ type:'device',id:room } })));
  const registry = new ServiceCredentialRegistry({
    repository:new YamlServiceCredentialStore({ dataService, householdIds:()=>['home'] }),
    secrets:new NodeServiceCredentialSecrets(), now:Date.now, runManagementAuthorized:(_req,effect)=>effect(),
    resolveEnrollment:()=>({ kind:'device',id:'phone', usages:['phone-inbox'],ownerPersonId:'person',
      grants:grants.filter(g=>g.grantee.kind==='device') }), resolveMembership:()=>member,
  });
  const issue = await registry.issue({ ctx:{ householdId:'home' }, householdId:'home',credentialId:'key' });
  const administration = createPolicyAdministration({ runtime, dataService,
    browserCutover:{ surface:()=>({ enabledFor:()=>false }) } });
  const active = vi.fn(() => false);
  const snapshot = vi.fn(() => null);
  const post = vi.fn(async()=>({ status:200, data:{ ok:true, launched:true } }));
  const fleet = { state:vi.fn(async()=>({ kind:'ok',state:{ content:{ready:true,kioskInForeground:true}, power:{state:'on'} } })),powerOn:vi.fn() };
  const wakeVolume = { wake: vi.fn(async (_id, powerOn) => ({ power: await powerOn(), volume: Promise.resolve({ ok: true }) })) };
  const capture = await captureExpressAssembly({ Router:express.Router,catalog:runtime.catalog,
    policyRuntime:()=>({runtime,primary:'home',enforce}), assemble:()=>{
      const router = express.Router();
      router.use(meetingBody, express.json(), (req,res,next)=>{
        req.householdId='home';
        if (req.headers.cookie) {
          req.authIdentity={householdId:req.headers.cookie==='other'?'other':'home',membership:member,
            actor:{kind:'account',id:'account'},session:{id:'session'},
            evidence:[{kind:'session',ref:'session',expiresAt:Date.now()+60000}]};
          req.user={sub:'person'};
        }
        next();
      },workloadResolver(registry,workloadScope));
      router.use('/api/v1',permissionGate({requireAdmission:enforce, roles:{},appRoutes:enforce?{media:['device/*']}:{},
        inheritedAdmission:(...args)=>runtime.inheritedAdmission(...args)}));
      router.use('/api/v1/device',createDeviceApiRouter({configService,householdId:'home',shareTargets:[{id:room}],
        deviceServices:{},fleetService:fleet,wakeVolume,sessionControlService:{getSnapshot:snapshot},callControl:{hasActive:active},
        httpClient:{get:vi.fn(),post,delete:vi.fn()},otpRegistry:registry,phoneNfcTokenCheck:(id,key)=>id==='phone'&&key===issue.credential}));
      const access = express.Router();
      mountAdministration(access,administration,{path:'/access'});
      mountInspectableRouter(access,'/api-explorer',createApiExplorerRouter(administration.explorer));
      router.use('/api/v1/admin',access);
      return router;
    } });
  runtime.installContracts(inventory({ ...capture, mounted: [...capture.mounted, ...iamBrowserMounts()] }).rows);
  const activate = grants=>{
    const policy = runtime.policies.read('home');
    runtime.policies.activate('home',policy.revision,{...policy,grants});
  };
  const app = express().use(capture.result);
  const path = '/api/v1/device/'+room+'/meetings/zoom';
  const body = {url:'https://zoom.us/j/123456789?pwd=synthetic',dispatchId:randomUUID()};
  const browser = (p=path)=>request(app).post(p).set('Cookie','current');
  const phone = (id='phone')=>request(app).post(path).set('X-Dayside-Device','fleet:'+id).set('Authorization','Bearer '+issue.credential);
  await request(app).post(path).send(body).expect(401);
  await request(app).post(path).set('Cookie','other').send(body).expect(403);
  await browser().send(body).expect(403);
  activate(grants.filter(g=>g.action===actions[0]));
  await request(app).get(path).set('Cookie','current').expect(200,{available:true,wakeable:true});
  await browser().send(body).expect(403);
  activate(grants.filter(g=>g.grantee.kind==='device'));
  await phone().send(body).expect(403);
  activate(grants.map(g => ({ ...g, scope: 'household', resource: null })));
  await browser().send(body).expect(403);
  await phone().send(body).expect(403);
  activate(grants);
  await phone('other').send(body).expect(403);
  await browser(path+'?debug=true').send(body).expect(400);
  await browser().send({...body,package:'other'}).expect(400);
  await browser().send({...body,dispatchId:[body.dispatchId]}).expect(400);
  await browser(path.replace(room,'other')).send(body).expect(403);
  control.host='8.8.8.8';
  await browser().send(body).expect(422);
  control.host='10.0.0.6';
  control.meetings.zoom = false;
  await browser().send(body).expect(422);
  control.meetings.zoom = true;
  active.mockReturnValueOnce(true);
  await browser().send({ ...body, dispatchId: randomUUID() }).expect(409);
  snapshot.mockReturnValueOnce({ online: true, snapshot: { state: 'playing' } });
  await browser().send({ ...body, dispatchId: randomUUID() }).expect(409);
  fleet.state.mockResolvedValueOnce({ state: { power: { state: 'on' }, content: { ready: false } } });
  fleet.state.mockResolvedValueOnce({ state: { power: { state: 'on' }, content: { ready: false } } });
  await browser().send({ ...body, dispatchId: randomUUID() }).expect(503);
  expect(post).not.toHaveBeenCalled();
  const result=await browser().send(body).expect(200);
  expect(result.body).toEqual({status:'launched',dispatchId:body.dispatchId,observedInFront:null});
  await phone().send(body).expect(200);
  expect(post).toHaveBeenCalledTimes(2);
  const mixed = monitor => ({ kind: 'ok', state: {
    power: { state: 'on', displays: { monitor, projector: 'on' } },
    content: { ready: true, kioskInForeground: true },
  } });
  fleet.state.mockResolvedValueOnce(mixed('off')).mockResolvedValueOnce(mixed('on')).mockResolvedValueOnce(mixed('off'));
  fleet.powerOn.mockResolvedValueOnce({ kind: 'ok' });
  await browser().send({ ...body, dispatchId: randomUUID() }).expect(503);
  expect(fleet.powerOn).toHaveBeenCalledWith(room, 'monitor');
  expect(wakeVolume.wake).toHaveBeenCalledWith(room, expect.any(Function));
  expect(post).toHaveBeenCalledTimes(2);
  const sleeping = { kind: 'ok', state: { power: { state: 'on', displays: { tv: 'off' } } } };
  const awake = { kind: 'ok', state: { power: { state: 'on', displays: { tv: 'on' } },
    content: { ready: true, kioskInForeground: true } } };
  fleet.state.mockResolvedValueOnce(sleeping).mockResolvedValueOnce(awake).mockResolvedValueOnce(awake);
  fleet.powerOn.mockImplementationOnce(async () => {
    activate(grants.filter(g => g.grantee.kind !== 'person'));
    return { kind: 'ok' };
  });
  await phone().send({ ...body, dispatchId: randomUUID() }).expect(403);
  activate(grants);
  expect(fleet.powerOn).toHaveBeenCalledWith(room, 'tv');
  fleet.state.mockResolvedValueOnce(sleeping).mockResolvedValueOnce(awake).mockResolvedValueOnce(awake);
  fleet.powerOn.mockImplementationOnce(async()=>{current=false;return {kind:'ok'};});
  await browser().send({...body,dispatchId:randomUUID()}).expect(403);
  expect(post).toHaveBeenCalledTimes(2);
  current = true;
  post.mockRejectedValueOnce(new Error('timeout'));
  const timeout = await browser().send({ ...body, dispatchId: randomUUID() }).expect(504);
  expect(timeout.body).toMatchObject({ status: 'unconfirmed', reason: 'timeout' });
});
