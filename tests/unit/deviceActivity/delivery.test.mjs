import { authorizeDevice, deviceBinding } from '../../../__backend/src/5_composition/access/deviceDispatch.mjs';
import { policyForHttp } from '../../../__backend/src/5_composition/access/routerPolicies.mjs';
import { deviceResolver } from '../../../__backend/src/4_api/middleware/deviceResolver.mjs';
import { loadDeviceActivityRollout } from '../../../__backend/src/5_composition/modules/deviceActivityRollout.mjs';
import { it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import fixtures from '../../../shared/contracts/device-activity/fixtures.json' with {type:'json'};
import { createDeviceRouter } from '../../../__backend/src/4_api/v1/routers/device.mjs';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';
import { WebSocketEventBus } from '../../../__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs';
import { EventBusDeviceTransportGateway } from '../../../__backend/src/1_adapters/devices/EventBusDeviceTransportGateway.mjs';
import { DeviceLivenessService } from '../../../__backend/src/3_applications/devices/services/DeviceLivenessService.mjs';
import { DeviceSessionApiService } from '../../../__backend/src/3_applications/devices/services/DeviceSessionApiService.mjs';
import { project, legacySession } from '../../../__backend/src/3_applications/devices/services/DeviceActivityProjection.mjs';

const bytes = value => Buffer.byteLength(JSON.stringify(value));
const secret = 'restricted-title';
const entry = schema => structuredClone(fixtures.activities[schema].valid);
const household = { canViewItem: () => true, canView: e => e.schema !== 'fitness.workout' };
const privileged = { canView: () => true, canViewPerson: () => true };
const path = '/tv/activities?version=1';
const protocol = 'device-activities.v1';
function router(activityService, access) {
  return express().use(express.json({limit:'1mb'})).use((req,res,next) => {
    req.activityAccess = access;
    next();
  }).use(createDeviceRouter({activityService}));
}

it.each([false,true])('keeps recording seconds on live, wildcard replay and HTTP (activity %s)',async enabled=>{
  const bus = new WebSocketEventBus({logger:{}});
  const gateway = new EventBusDeviceTransportGateway({eventBus:bus});
  const live = new DeviceLivenessService({logger:{},presenceGateway:gateway,scheduler:{after:()=>()=>{}},
    canonicalize:id=>id==='browser:old1'?'tv':id,acceptsPublisher:()=>enabled});
  live.start();
  bus.setLivenessService(live);
  bus._testSetServerAttached();
  const sent = [];
  const ws = {OPEN:1,readyState:1,send:data=>sent.push(JSON.parse(data))};
  const topic = 'device-state:browser:old1';
  bus._testSetClientPool(new Map([['viewer',{ws,meta:{subscriptions:new Set([topic])}}]]));
  const sessionService = new DeviceSessionApiService({activityService:live.activityService,
    sessionControl:{getSnapshot:id=>live.getLastSnapshot(id)}});
  const app = express().use(createDeviceRouter({sessionService}));
  try {
    const snapshot = entry('media.playback').payload;
    snapshot.meta.updatedAt = new Date().toISOString();
    snapshot.position = 2767;
    Object.assign(snapshot.currentItem,{duration:5138,segment:{start:2665,end:2915}});
    // Main's screen publishes a raw snapshot. Re-enter through the new builder too.
    bus.broadcast(topic,{deviceId:'browser:old1',reason:'change',snapshot});
    bus.subscribeClient('viewer','*');
    gateway.publishDeviceState({deviceId:'browser:old1',reason:'heartbeat',snapshot});
    const {body} = await request(app).get('/browser:old1/session?view=remote').expect(200);
    expect(sent.map(s=>[s.topic,s.reason])).toEqual([[topic,'change'],[topic,'initial'],[topic,'heartbeat']]);
    for (const legacy of [...sent.map(s=>s.snapshot),body]) {
      expect(legacy).toMatchObject({position:2767,currentItem:{duration:5138,segment:{start:2665,end:2915}}});
    }
    if (enabled) expect(live.activityService.current('tv').activities[0].payload)
      .toMatchObject({position:102,currentItem:{duration:250},remainingSeconds:148});
    else expect(live.activityService.knownDeviceIds()).toEqual([]);
  } finally { live.stop(); }
});

it('delivery contract', async () => {
  const logs = [];
  const service = new DeviceActivityService({logger:{warn:(...args) => logs.push(args)}});
  const token = service.open({deviceId:'tv',connectionId:'test',slot:'browser'});
  const music = entry('media.playback');
  music.payload.queue.items = Array.from({length:350},(_,i) => ({
    queueItemId:String(i), contentId:'song', title:'音'.repeat(340), extension:secret,
  }));
  music.payload.meta.extension = secret;
  const workout = {...entry('fitness.workout'),focused:true,id:secret,label:secret};
  music.links = [{kind:'controls',deviceId:'tv',activityId:secret}];
  const report = () => ({observedAt:Date.now(),activities:[music,workout]});
  const snapshot = service.replace(token,1,report());
  expect(bytes(snapshot)).toBeGreaterThan(350000);
  const summary = project(snapshot,household,'summary');
  const detail = project(snapshot,household,'detail');
  const extended = project(snapshot,household,'extended');
  expect(bytes(summary)).toBeLessThanOrEqual(8192);
  expect(bytes(detail)).toBeLessThanOrEqual(32768);
  expect(bytes(extended)).toBeLessThanOrEqual(131072);
  expect(summary.activities).toMatchObject([{schema:'media.playback',primary:true,payload:{position:0}}]);
  expect(project(snapshot,{},'summary').activities).toEqual([]);
  expect(project(snapshot,{canView:()=>false},'detail').activities).toEqual([]);
  expect(project(snapshot,privileged,'detail').activities.find(e=>e.primary).id).toBe(secret);
  expect(legacySession(snapshot,'music').queue.items).toHaveLength(350);
  expect(legacySession(snapshot,'wrong')).toBeNull();
  expect(extended.cursor).toBeTruthy();
  let page = extended;
  const items = [];
  do {
    items.push(...page.items);
    page = page.cursor && project(snapshot,household,'extended',page.cursor);
  } while (page);
  expect(items).toHaveLength(350);
  let reader = privileged;
  const app = router(service,async () => reader);
  expect(JSON.stringify((await request(app).get(path).expect(200)).body)).toContain(secret);
  reader = household;
  const afterRevoke = (await request(app).get(path+'&view=detail').expect(200)).body;
  const heartbeat = service.replace(token,2,report());
  expect(project(heartbeat,household,'summary').activities).toEqual(summary.activities);
  const replay = (await request(app).get('/activities?version=1').expect(200)).body;
  expect(replay.devices).toHaveLength(1);
  expect(JSON.stringify([afterRevoke,replay,logs,extended,detail])).not.toContain(secret);
  const stalePage = await request(app).get(path+'&view=extended&revision='+snapshot.revision+'&cursor='+extended.cursor);
  expect(stalePage.status).toBe(409);
});

it('binds replacements to the verified device, credential and producer lifetime', async () => {
  const service = new DeviceActivityService();
  let connectionId = 'a';
  const app = router(service, async () => connectionId && {deviceId:'tv',connectionId});
  const post = body => request(app).post(path).send({protocol,...body});
  const open = instanceId => post({action:'open',instanceId,slot:'browser'});
  const {body:{lease}} = await open('first').expect(200);
  const replace = () => post({action:'replace',lease,revision:1,report:{
    mode:'full',observedAt:Date.now(),activities:[entry('app.running')],
  }});
  connectionId = 'b';
  await replace().expect(403);
  connectionId = 'a';
  await replace().expect(200);
  expect(service.current('tv').activities).toHaveLength(1);
  await replace().expect(409);
  await open('next').expect(200);
  await open('first').expect(409);
  await replace().expect(403);
  connectionId = null;
  await open('other').expect(403);
  await request(app).get(path).expect(403);
});

it('takes a report from a clock that has drifted ahead, and refuses one far ahead', async () => {
  let now = 100_000;
  const service = new DeviceActivityService({clock:{now:() => now}});
  const token = service.open({deviceId:'tv',connectionId:'a',slot:'browser',instanceId:'page',generation:1});
  const workout = at => ({mode:'full',observedAt:at,activities:[{...entry('fitness.workout'),
    payload:{sessionId:'run',participants:[{personId:'kid',heartRateBpm:120,sampledAt:at - 10}]},
    progress:[{key:'elapsed',kind:'elapsed',unit:'seconds',direction:'up',current:5,rate:1,advancing:true,sampledAt:at}]}]});
  now += 5000;
  const [taken] = service.replace(token,1,workout(now + 7)).activities;
  expect(taken.payload.participants[0].sampledAt).toBe(now - 10);
  expect(taken.progress[0].sampledAt).toBe(now);
  now += 1;
  expect(service.replace(token,2,workout(now + 7)).activities).toHaveLength(1);
  expect(() => service.replace(token,3,workout(now + 60_000))).toThrow('Invalid observation');
});

it('tells the time with every answer to a report', async () => {
  const app = router(new DeviceActivityService(), async () => ({deviceId:'tv',connectionId:'a'}));
  const post = body => request(app).post(path).send({protocol,...body});
  const {body:{lease}} = await post({action:'open',instanceId:'page',slot:'browser'}).expect(200);
  const replace = () => post({action:'replace',lease,revision:1,report:{mode:'full',observedAt:Date.now(),activities:[entry('app.running')]}});
  expect((await replace().expect(200)).body.serverTime).toEqual(expect.any(Number));
  expect((await replace().expect(409)).body.serverTime).toEqual(expect.any(Number));
});

it('rechecks grants before releasing a waiting summary', async () => {
  const service = new DeviceActivityService();
  const access = vi.fn().mockResolvedValueOnce(household).mockResolvedValue(null);
  const app = router(service, access);
  const subscribe = service.subscribe.bind(service);
  service.subscribe = listener => {
    const cancel = subscribe(listener);
    queueMicrotask(() => service.contact('tv'));
    return cancel;
  };
  await request(app).get(path+'&since=0').expect(403);
  expect(access).toHaveBeenCalledTimes(2);
});

it('removes hidden current items before selection and drops preview, guest identity and personal observations', () => {
  const music = entry('media.playback');
  music.focused = true;
  music.payload.currentItem.contentId = secret;
  music.label = secret;
  const app = entry('app.running');
  app.audience = {people:[{id:secret,role:'viewer',guest:true}]};
  const snapshot = {version:1,deviceId:'tv',revision:1,activities:[music,app],observedAt:0};
  const child = {canView:()=>true,canViewPerson:()=>true,canViewItem:i => i.contentId !== secret};
  const result = project(snapshot,child,'detail');
  expect(result.activities).toMatchObject([{schema:'app.running',primary:true}]);
  expect(JSON.stringify(result)).not.toContain(secret);
  music.payload.currentItem.contentId = 'song';
  music.label = 'Playback';
  music.payload.upNext = {contentId:secret};
  expect(JSON.stringify(project(snapshot,child,'detail'))).not.toContain(secret);
});

const selfGrants = [['device.write','device','tv']];
const readGrants = [['device.read','fleet','home'],['device.read','device','tv']];
const both = {version:1,publishers:['tv'],readers:['viewer']};
const shortAliasPath = '/browser:old/activities?version=1';
const aliasPath = '/browser:old1/activities?version=1';
function mounted({rollout,actor,grants,canonicalize=id=>id,sessionService,resolve}) {
  const service = new DeviceActivityService({canonicalize});
  const app = express().use(express.json(),deviceResolver());
  const policyRecord = loadDeviceActivityRollout({
    configService:{getDefaultHouseholdId:()=>'home'},
    dataService:{household:{readStrictEntry:()=>({found:true,value:rollout})}},
  });
  let resolved = 0;
  const runtime = {accessService:{
    resolveDataContext:async (_ctx,_action,target,current,check) => {
      resolve?.(++resolved);
      if (target.id === 'hidden' || !await check()) throw Object.assign(Error('denied'),{code:'forbidden'});
      return {policyRevision:1};
    },
    runAuthorized:async ({revalidate},invoke) => (await revalidate()) && invoke(),
  }};
  for (const route of ['/activities','/:deviceId/activities','/:deviceId/session/transport']) {
    app.all(route,(req,res,next) => {
      const full = '/api/v1/device'+route;
      const policy = policyForHttp(req.method,full);
      const rule = {policy,action:policy.id,deviceBinding:deviceBinding(full,policy)};
      req.householdId = 'home';
      if (rollout !== undefined) req.activityRollout = policyRecord;
      req.canonicalActivityDevice = canonicalize;
      if (!actor) req.authIdentity = {session:true};
      req.verifyWorkload = async (action,resource) => {
        if (!actor || !grants.some(([a,type,id])=>a===action && type===resource.type && id===resource.id)) return null;
        return {kind:'device',id:actor,credentialId:'credential',version:1,householdId:'home',
          grants:[{action,resource,scope:'resource',effect:'allow',grantee:{kind:'device',id:actor}}]};
      };
      return authorizeDevice({runtime,primary:'home',req,res,next,rule,invoke:next});
    });
  }
  app.use(createDeviceRouter({activityService:service,sessionService}));
  return {app,service};
}

it('keeps legacy workload control grants independent of activity alias access', async()=>{
  const transport = vi.fn(async()=>({ok:true}));
  const grants = [...readGrants];
  const {app} = mounted({rollout:both,actor:'viewer',grants,canonicalize:id=>id==='browser:new1'?'tv':id,
    sessionService:{configured:()=>true,transport}});
  await request(app).get('/browser:new1/activities?version=1&view=detail').expect(200);
  const pause = id=>request(app).post('/'+id+'/session/transport').send({action:'pause',commandId:'pause'});
  await pause('tv').expect(403);
  grants.push(['device.write','device','tv']);
  await pause('browser:new1').expect(403);
  expect(transport).not.toHaveBeenCalled();
  await pause('tv').expect(200);
  expect(transport).toHaveBeenCalledWith('tv',expect.objectContaining({action:'pause'}));
});

it('runs the mounted HTTP policy for fleet, self reports and fresh device grants', async () => {
  const rollout = {...both,readers:['tv'],publishers:['tv','hidden']};
  const {app,service} = mounted({rollout,actor:'tv',grants:[...selfGrants,...readGrants,['device.read','device','hidden']]});
  service.contact('hidden');
  const other = mounted({rollout,actor:'another',grants:selfGrants});
  const open = app => request(app).post(path).send({protocol,action:'open',slot:'browser',instanceId:'test'});
  await open(other.app).expect(403);
  await open(app).expect(200);
  const response = await request(app).get('/activities?version=1').expect(200);
  expect(response.body.devices.map(d=>d.deviceId)).toEqual(['tv']);
  await request(app).get(path).expect(200);
  await request(app).get('/hidden/activities?version=1').expect(403);
});

it.each([
  [undefined,403,403,403],
  [{version:1,publishers:[],readers:['viewer']},403,403,200],
  [{version:1,publishers:['tv'],readers:[]},200,403,403],
  [{version:1,publishers:['tv'],readers:['viewer']},200,200,200],
])('requires independent publisher and reader membership', async (rollout,write,read,list) => {
  const writer = mounted({rollout,actor:'tv',grants:selfGrants})
  const viewer = mounted({rollout,actor:'viewer',grants:readGrants})
  viewer.service.contact('tv')
  await request(writer.app).post(path).send({protocol,action:'open',slot:'browser',instanceId:'test'}).expect(write)
  await request(viewer.app).get(path).expect(read)
  const fleet = await request(viewer.app).get('/activities?version=1').expect(list)
  if (list===200) expect(fleet.body.devices.map(d=>d.deviceId)).toEqual(read===200 ? ['tv'] : [])
})

it('never treats membership as a grant', async () => {
  for (const options of [
    {actor:'viewer',grants:selfGrants},
    {actor:'tv',grants:[]},
    {actor:'tv',grants:selfGrants,header:'fleet:viewer'},
    {actor:null,grants:[]},
    {actor:'tv',grants:selfGrants,rollout:{...both,publishers:[]}},
    {actor:'tv',grants:selfGrants,canonicalize:id=>id==='browser:old'?'tv':id,url:shortAliasPath},
    {actor:'tv',grants:selfGrants,canonicalize:id=>id==='browser:old1'?'tv':id,url:aliasPath},
  ]) {
    const {app,service} = mounted({rollout:both,...options});
    const calls = ['open','owns','replace','close'].map(method=>vi.spyOn(service,method));
    for (const action of ['open','replace','close']) {
      const post = request(app).post(options.url ?? path);
      if (options.header) post.set('X-Dayside-Device',options.header);
      await post.send({protocol,action,slot:'browser',instanceId:'test'}).expect(403);
    }
    for (const call of calls) expect(call).not.toHaveBeenCalled();
  }
  const fleet = mounted({rollout:both,actor:'viewer',grants:[readGrants[0]]});
  fleet.service.contact('tv');
  expect((await request(fleet.app).get('/activities?version=1').expect(200)).body.devices).toEqual([]);
  await request(fleet.app).get(path).expect(403);
  const device = mounted({rollout:both,actor:'viewer',grants:[readGrants[1]]});
  await request(device.app).get(path).expect(200);
  await request(device.app).get('/activities?version=1').expect(403);
});

it('rechecks canonical access before delivering a waiting response', async () => {
  for (const change of ['revoke','retarget']) {
    let target = 'tv';
    const canonicalize = id=>['browser:old','browser:old1'].includes(id)?target:id;
    const grants = [...readGrants];
    const {app,service} = mounted({rollout:both,actor:'viewer',grants,canonicalize});
    service.contact('tv');
    // Browser tokens must have at least four characters.
    await request(app).get(shortAliasPath).expect(400);
    for (const view of ['summary','detail','extended']) {
      const result = await request(app).get(aliasPath+'&view='+view).expect(200);
      expect(result.body.deviceId).toBe('tv');
    }
    const subscribe = service.subscribe.bind(service);
    const ready = new Promise(resolve=>{
      vi.spyOn(service,'subscribe').mockImplementation(listener=>{
        const cancel = subscribe(listener);
        resolve();
        return cancel;
      });
    });
    const pending = request(app).get(aliasPath+'&since='+service.revision('tv')).then(res=>res);
    await ready;
    if (change==='revoke') grants.pop();
    else target = 'other';
    service.contact('tv');
    const response = await pending;
    expect(response.status).toBe(403);
    expect(response.text).not.toContain('activities');
  }
});

it('rejects a single oversized entry and paginates detail at a stable revision', () => {
  const activities = Array.from({length:8},(_,i)=>({...entry('app.running'),id:String(i),label:'🎹'.repeat(1500)}));
  const snapshot = {version:1,deviceId:'tv',revision:1,observedAt:0,activities};
  const first = project(snapshot,household,'detail');
  expect(first.cursor).toBeTruthy();
  const next = project(snapshot,household,'detail',first.cursor);
  const rows = first.activities.concat(next.activities);
  expect(rows.map(e=>e.id)).toEqual(activities.map(e=>e.id));
  expect(rows.filter(e=>e.primary)).toHaveLength(1);
  activities[0].label = '🎹'.repeat(9000);
  expect(project(snapshot,household,'detail')).toEqual({status:413});
});

it('drops disallowed source metadata and labels on derived playback previews', () => {
  const music = entry('media.playback');
  music.payload.currentItem.source = {contentId:secret,title:secret};
  music.contexts = [{schema:'source',version:1,payload:{contentId:secret}}];
  const snapshot = {version:1,deviceId:'tv',revision:1,observedAt:0,activities:[music]};
  const child = {canView:()=>true,canViewItem:i=>i.contentId !== secret};
  expect(JSON.stringify(project(snapshot,child,'detail'))).not.toContain(secret);
});

it('never exposes original queue position or count to a child who can read only one song', () => {
  const music = entry('media.playback');
  music.progress = [
    {kind:'sequence',key:'queue',unit:'items',direction:'up',current:2,total:3,rate:0,advancing:false},
    {kind:'elapsed',key:'playback',unit:'seconds',direction:'up',current:0,rate:1,advancing:true},
  ];
  music.payload.queue.items = ['restricted','song','private'].map(contentId => ({contentId,queueItemId:contentId}));
  music.payload.queue.currentIndex = 1;
  const snapshot = {version:1,deviceId:'tv',revision:1,observedAt:0,activities:[music]};
  const child = {canView:()=>true,canViewItem:i => i.contentId === 'song'};
  for (const view of ['summary','detail']) {
    const {progress} = project(snapshot,child,view).activities[0];
    expect(progress).toHaveLength(1);
    expect(progress[0]).toMatchObject({kind:'elapsed',unit:'seconds'});
    expect(JSON.stringify(progress)).not.toContain('queue');
  }
  expect(project(snapshot,child,'extended').items.map(i=>i.contentId)).toEqual(['song']);
});

it('checks only revision while waiting and clones no queue on summary or fleet reads', async () => {
  const service = new DeviceActivityService();
  const music = entry('media.playback');
  music.payload.queue.items = [{queueItemId:'q',contentId:'song',title:'音'.repeat(120000)}];
  const lease = service.open({deviceId:'tv',connectionId:'test',slot:'browser'});
  const {revision} = service.replace(lease,1,{observedAt:Date.now(),activities:[music]});
  const subscribe = service.subscribe.bind(service);
  service.subscribe = listener => {
    const cancel = subscribe(listener);
    queueMicrotask(() => service.contact('tv'));
    return cancel;
  };
  const app = router(service,async () => household);
  const fullRead = vi.spyOn(service,'current');
  const clone = vi.spyOn(globalThis,'structuredClone');
  try {
    const response = await request(app).get(path+'&since='+revision).expect(200);
    expect(response.body.activities[0].payload.currentItem.contentId).toBe('song');
    await request(app).get('/activities?version=1').expect(200);
    expect(fullRead.mock.calls.length).toBe(0);
    expect(clone.mock.calls.some(([value]) => value?.activities?.[0]?.payload?.queue?.items?.length)).toBe(false);
  } finally {
    clone.mockRestore();
  }
});

it('leaves out of the fleet read a device whose grant changes mid-read', async () => {
  const service = new DeviceActivityService();
  service.contact('first');
  service.contact('second');
  let revoked = false;
  const app = router(service,async id => {
    if (id === 'second') revoked = true;
    if (id === 'first' && revoked) return null;
    return household;
  });
  const result = await request(app).get('/activities?version=1').expect(200);
  expect(result.body.devices.map(d=>d.deviceId)).toEqual(['second']);
  expect(result.body.withheld).toBe(1);
  expect(result.text).not.toContain('first');
});

it('the batch route leaves out screens the viewer may not see and reports how many', async () => {
  const service = new DeviceActivityService({canonicalize:id=>id==='old-name'?'tv':id});
  for (const id of ['tv','hidden','private']) service.contact(id);
  vi.spyOn(service,'knownDeviceIds').mockReturnValue(['tv','old-name','hidden','private']);
  const app = router(service,async id => ['hidden','private'].includes(id) ? null : household);
  const {body} = await request(app).get('/activities?version=1').expect(200);
  expect(body.devices.map(d=>d.deviceId)).toEqual(['tv']);
  expect(body.withheld).toBe(2);
});

it('discards fleet summaries that span two authority revisions', async () => {
  const service = new DeviceActivityService();
  service.contact('tv');
  let policyRevision = 1;
  const app = router(service,async id => ({...household,policyRevision:id ? ++policyRevision : policyRevision}));
  await request(app).get('/activities?version=1').expect(409);
});

it('binds extended legacy queue reads to the live session, owner, occurrence and queue revision', async()=>{
  let now = Date.now();
  const service = new DeviceActivityService({clock:{now:()=>now}});
  const app = router(service,async()=>household);
  const token = service.open({deviceId:'tv',slot:'browser',connectionId:'client'});
  const snapshot = entry('media.playback').payload;
  const selected = {...snapshot.currentItem,queueItemId:'q'};
  const owner = {ownerInstanceId:'active',sessionId:snapshot.sessionId,queueItemId:'q',
    contentId:selected.contentId,queueRevision:5,playbackRevision:5};
  const payload = {...snapshot,currentItem:selected,meta:{...snapshot.meta,playbackOwner:owner},
    queue:{compact:true,items:[selected],currentIndex:0,upNextCount:0}};
  const publish = revision=>service.replace(token,revision,{observedAt:now,activities:[{...entry('media.playback'),payload}]});
  const extended = async()=> (await request(app).get(path+'&view=extended').expect(200)).body.items;
  publish(1);
  expect(await extended()).toEqual([]);
  let playbackRevision = 5;
  function legacy(overrides) {
    const playbackOwner = {...owner,playbackRevision:++playbackRevision,...overrides};
    const currentItem = {...selected,queueItemId:playbackOwner.queueItemId};
    service.observeLegacy({deviceId:'tv',snapshot:{
      ...snapshot,currentItem,sessionId:playbackOwner.sessionId,
      meta:{...snapshot.meta,updatedAt:new Date(++now).toISOString(),playbackOwner},
      queue:{items:[currentItem,{contentId:'next',queueItemId:'b'}],currentIndex:0,upNextCount:0},
    }});
  }
  for (const mismatch of [{ownerInstanceId:'other'},{queueItemId:'second'},{queueRevision:6}]) {
    legacy(mismatch);
    expect(await extended()).toEqual([]);
  }
  // A new queue revision may never be rolled back. Use the new identity.
  owner.queueRevision = 6;
  owner.playbackRevision = playbackRevision;
  publish(2);
  expect((await extended()).map(i=>i.contentId)).toEqual(['song','next']);
  legacy({sessionId:'other-session'});
  expect((await extended()).some(i=>i.activityId==='media.playback')).toBe(false);
  legacy({});
  expect(await extended()).toHaveLength(2);
  now += 10000;
  owner.playbackRevision = playbackRevision;
  publish(3);
  now += 5000;
  expect(await extended()).toEqual([]);
  expect(service.current('tv').activities).toHaveLength(1);
});

it('requires a canonical resource grant and waits on the canonical subscription',async()=>{
  const service=new DeviceActivityService({canonicalize:id=>id==='alias'?'tv':id});
  const allowed=new Set(['alias']);
  const app=router(service,id=>allowed.has(id)?household:null);
  await request(app).get('/alias/activities?version=1').expect(403);
  allowed.add('tv');
  const subscribe=service.subscribe.bind(service);
  service.subscribe=listener=>{
    const off=subscribe(listener);
    queueMicrotask(()=>service.contact('tv'));
    return off;
  };
  const result=await request(app).get('/alias/activities?version=1&since=0').expect(200);
  expect(result.body).toMatchObject({deviceId:'tv',revision:1});
});

it('sends a control on only while the activity offers it, and one that asks first only once confirmed', async () => {
  const service = new DeviceActivityService();
  const lease = service.open({deviceId:'tv',connectionId:'c',slot:'browser',instanceId:'page',generation:1});
  service.replace(lease,1,{mode:'full',observedAt:Date.now(),activities:[{...entry('app.running'),id:'kite',version:1,primary:true,label:'Kite',
    contexts:[{schema:'controls',version:1,payload:{activityId:'kite',items:[{id:'reel',label:'Reel in'},{id:'cut',label:'Cut',confirm:true,saves:true},{id:'loop',label:'Loop',available:false}]}}]}]});
  let reply = {ok:true};
  const activity = vi.fn(async () => reply);
  const app = express().use(express.json()).use(createDeviceRouter({activityService:service,
    sessionService:new DeviceSessionApiService({sessionControl:{activity},logger:{}})}));
  const send = body => request(app).post('/tv/activity-control').send({commandId:'c1',activityId:'kite',...body});
  await send({action:'reel'}).expect(200);
  expect(activity).toHaveBeenLastCalledWith('tv',expect.objectContaining({activityId:'kite',action:'reel',commandId:'c1'}));
  expect((await send({action:'cut'}).expect(409)).body.code).toBe('CONFIRMATION_REQUIRED');
  for (const body of [{action:'loop'},{action:'fly'},{action:'reel',activityId:'gone'}]) {
    expect((await send(body).expect(409)).body.code).toBe('CONTROL_UNAVAILABLE');
  }
  await send({}).expect(400);
  expect(activity).toHaveBeenCalledTimes(1);
  await send({action:'cut',confirmed:true}).expect(200);
  expect(activity.mock.calls.map(([, { saves }]) => saves)).toEqual([undefined,true]);
  reply = {ok:false,code:'ACTIVITY_ENDED',error:'gone'};
  await send({action:'reel'}).expect(409);
});

it('answers a fault as a fault: 403 is only for a caller who may not', async () => {
  const service = new DeviceActivityService();
  service.contact('tv');
  const broken = async () => { throw new Error('policy file unreadable'); };
  const open = app => request(app).post(path).send({protocol,action:'open',slot:'browser',instanceId:'test'});
  for (const app of [router(undefined,async()=>household), router(service,undefined), router(service,broken)]) {
    await request(app).get(path).expect(503);
    await request(app).get('/activities?version=1').expect(503);
    await open(app).expect(503);
  }
  const refused = router(service,async()=>null);
  await request(refused).get(path).expect(403);
  await open(refused).expect(403);
  // One device that cannot be told of is left out; the others are read.
  service.contact('den');
  const partly = router(service,async id => { if (id === 'den') return broken(); return household; });
  expect((await request(partly).get('/activities?version=1').expect(200)).body).toMatchObject({devices:[{deviceId:'tv'}],withheld:1});
});

it('tells a policy that cannot be read from one that says no', async () => {
  for (const [code,status] of [['forbidden',403],['store_unreadable',503],[undefined,503]]) {
    const {app,service} = mounted({rollout:both,actor:'viewer',grants:readGrants,
      // The first check is the dispatcher's own, before the route.
      resolve:n => { if (n > 1) throw Object.assign(Error('denied'),{code}); }});
    service.contact('tv');
    await request(app).get(path).expect(status);
  }
});
