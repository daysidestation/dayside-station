// @vitest-environment dayside-dom
import React from 'react';
import { it, expect, vi } from 'vitest';
import { exercise } from './roundTrip.jsx';
import { DeviceStatePublisher, RouteActivity } from '../../../__capabilities/screen-host/browser/publishers/DeviceStatePublisher.jsx';
import { registerActivity, publishActivities } from '../../../__capabilities/screen-host/browser/publishers/activityStore.js';
import { createLocalSessionController } from '../../../__app_modules/media/media/browser/session/LocalSessionController.js';
import { ScreenSessionPublishers } from '../../../frontend/src/composition/screens/ScreenSessionPublishers.jsx';
import { createRegistrySessionSource, getPlayerSessionRegistry, SessionSourceProvider } from '../../../__capabilities/playback/browser/sessions.mjs';
import { SCREEN_APP_IDS } from '../../../__capabilities/screen-host/portable/appIds.mjs';
import AppContainer from '../../../frontend/src/modules/AppContainer/AppContainer.jsx';

const film = {player:{getState:()=> 'playing'},item:{contentId:'film',format:'video'}};
const owner = <React.StrictMode><DeviceStatePublisher deviceId="tv" appId="app" /></React.StrictMode>;
it('browser contract', async () => {
  let stop;
  const trace = await exercise(owner,[
    ({registry}) => {stop = registry.registerPlayerSession(film);},
    () => stop(),
    ({view}) => view.unmount(),
  ]);
  expect(trace.primary).toEqual(['app','film','app',null])
  expect(trace.reconnectedIds).toEqual(trace.liveIds)
  expect(trace.playingCounts).toEqual([0,1,0,0])
  expect(trace.liveIds).toHaveLength(2);
});

it('retains independent sessions and disposes children once', async () => {
  let music, stop, app;
  const trace = await exercise(owner,[
    ({registry}) => {
      music = registry.registerPlayerSession({...film,item:{contentId:'music',format:'audio'}});
      stop = registry.registerPlayerSession(film);
      app = registerActivity({id:'parent',schema:'app.running',payload:{appId:'piano'}});
      registerActivity({id:'child',parentId:'parent',schema:'piano.studio',focused:true,payload:{recording:false}});
    },
    ({registry}) => {
      expect(registry.getCurrent().item.contentId).toBe('film');
      app.dispose(); app.dispose(); stop();
      expect(registry.getCurrent()).toBeNull();
    },
    () => music(),
  ]);
  expect(trace.frames[1].activities).toHaveLength(5);
  expect(trace.frames[2].activities).toHaveLength(2);
  expect(trace.frames[2].activities.some(e=>e.payload.currentItem?.contentId==='music')).toBe(true);
  expect(trace.playingCounts).toEqual([0,1,0,0]);
});


it('shares the selected screen session with legacy transport across large queue heartbeats', async () => {
  const source = createRegistrySessionSource({ownerId:'tv',registry:getPlayerSessionRegistry()});
  const wsConfig = {publishState:true,guardrails:{device:'tv'}};
  const screen = <SessionSourceProvider source={source}>
    <ScreenSessionPublishers source={source} screenId="office" wsConfig={wsConfig} />
  </SessionSourceProvider>;
  const items = Array.from({length:350},(_,i)=>({...film.item,queueItemId:String(i),title:'A'.repeat(1050)}));
  let stop;
  const trace = await exercise(screen,[
    ({registry})=>{stop = registry.registerPlayerSession({player:film.player,queueController:{
      getQueue:()=>items,getCurrentItem:()=>film.item,getCurrentIndex:()=>0,
    }});},
    ()=>vi.advanceTimersByTimeAsync(5000),
    ()=>stop(),
    ({registry})=>{stop = registry.registerPlayerSession({...film,foreground:false});},
    ()=>stop(),
  ]);
  expect(trace.primary).toEqual(['screen','film','film','screen','screen','screen']);
  expect(trace.frames[4].activities).toHaveLength(2);
  expect(trace.frames[1].activities.find(a=>a.primary).payload.sessionId).toBe(source.sessionId);
  expect(trace.legacy.find(s=>s.currentItem).sessionId).toBe(source.sessionId);
  expect(trace.wire.filter(r=>r.activities.length===2).length).toBeGreaterThanOrEqual(3);
  for (const report of trace.wire) expect(JSON.stringify(report).length).toBeLessThan(8192);
});

it('preserves legacy playback on old servers',async()=>{
  let stop;
  const trace = await exercise(owner,[
    ({registry})=>{stop = registry.registerPlayerSession(film);},
    ()=>stop(),
  ],{status:404});
  expect(trace.wire).toEqual([]);
  expect(trace.playingCounts).toEqual([0,1,0]);
});

it('reads the MediaApp local owner and keeps browser identity',async()=>{
  const local = createLocalSessionController({clientId:'test'});
  const deviceId = 'browser:test';
  const trace = await exercise(<RouteActivity appId="media" deviceId={deviceId} local={local}/>,[
    ()=>{
      local.queue.add({contentId:'plex:movie',format:'video'});
      local.transport.play();
      local.onPlayerStateChange('playing','plex:movie');
    },
    ({view})=>view.unmount(),
  ],{deviceId});
  expect(trace.primary).toEqual(['media','plex:movie',null]);
  expect(trace.legacy).toEqual([]);
  local.disposeRecovery();
});

it('publishes each registered app through its host, removing the previous route',async()=>{
  const route = appId => <RouteActivity key={appId} deviceId="tv" appId={appId} />;
  const trace = await exercise(route('root'),[
    ...SCREEN_APP_IDS.map(id=>({view})=>view.rerender(route(id))),
    ({view})=>view.unmount(),
  ]);
  expect(trace.primary).toEqual(['root',...SCREEN_APP_IDS,null]);
  expect(trace.frames.every(f=>f.activities.length<=1)).toBe(true);
});


it('removes the real embedded launcher on exit and ignores previews',async()=>{
  const host = (open, preview=false) => <>
    <DeviceStatePublisher deviceId="tv" />
    {open && <AppContainer open="keycode/private" clear={()=>{}} preview={preview} />}
  </>;
  const trace = await exercise(host(true),[
    ()=>vi.dynamicImportSettled(),
    ({view})=>view.rerender(host(false)),
    ({view})=>view.rerender(host(true,true)),
  ]);
  expect(trace.primary.slice(1)).toEqual(['keycode',null,null]);
  expect(JSON.stringify(trace.wire)).not.toContain('private');
});

it('samples again after a lost lease, preserving independent background playback on route changes',async()=>{
  let stop;
  const route = name => <RouteActivity key={name} appId={name} deviceId="tv" />;
  const trace = await exercise(route('home'),[
    ({registry})=>{stop=registry.registerPlayerSession({...film,foreground:false});},
    ({view,restart})=>{restart(); view.rerender(route('notes'));},
    ()=>stop(),
  ]);
  expect(trace.primary).toEqual(['home','home','notes','notes']);
  const session = frame => frame.activities.find(a=>a.schema==='media.playback');
  expect(session(trace.frames[2]).id).toBe(session(trace.frames[1]).id);
  expect(trace.frames[2].activities).toHaveLength(2);
});

it('routes actions only to the selected player while a different activity is primary',async()=>{
  let stop, dispose;
  const selected = createRegistrySessionSource({ownerId:'tv',registry:getPlayerSessionRegistry()});
  const trace = await exercise(owner,[
    ({registry})=>{
      stop = registry.registerPlayerSession({player:film.player,foreground:false,
        queueController:{getCurrentItem:()=>film.item,getActionOwner:()=>'movie-controls'}});
      ({dispose}=registerActivity({id:'studio',schema:'piano.studio',focused:true,payload:{recording:false}}));
    },
    ()=>{
      expect(selected.getActionOwner()).toBe('movie-controls');
      dispose();
      stop();
      expect(selected.getActionOwner()).toBeNull();
    },
  ]);
  expect(trace.primary).toEqual(['app','studio','app']);
});

it('clears the live set on page exit and resamples on history restore',async()=>{
  const trace = await exercise(owner,[
    ()=>window.dispatchEvent(new Event('pagehide')),
    ()=>window.dispatchEvent(new Event('pageshow')),
  ]);
  expect(trace.primary).toEqual(['app',null,'app']);
  expect(trace.frames[2].activities[0].id).toBe(trace.frames[0].activities[0].id);
});

it('replays authorized compact previews and joins only the matching selected owner queue on extended reads',async()=>{
  let stop;
  const items = [
    {contentId:'film',queueItemId:'one',format:'video'},
    {contentId:'private',queueItemId:'break',title:'Private',queueRole:'break'},
    {contentId:'episode',queueItemId:'next',title:'Next episode',thumbnail:'x'.repeat(3000),description:'x'.repeat(350000)},
  ];
  const reader = {canView:()=>true,canViewItem:i=>i.contentId!=='private'};
  const { project } = await import('../../../__backend/src/3_applications/devices/services/DeviceActivityProjection.mjs');
  let queueRevision = 1;
  const trace = await exercise(owner,[
    ({registry})=>{
      stop = registry.registerPlayerSession({player:film.player,queueController:{
        capture:sessionId=>({
          state:'playing',position:0,currentItem:items[0],queue:{items,currentIndex:0,upNextCount:0},
          identity:{ownerInstanceId:'owner',sessionId,playbackRevision:1,queueRevision,contentId:'film',queueItemId:'one'},
        }),
      }});
    },
    ({trace,service})=>{
      const payload = trace.wire.at(-1).activities.find(e=>e.schema==='media.playback')?.payload;
      expect(payload?.meta.playbackOwner.queueRevision).toBe(1);
      expect(JSON.stringify(trace.wire.at(-1)).length).toBeLessThan(8192);
      const detail = project(service.current('tv'),reader,'detail').activities.find(e=>e.primary);
      expect(detail.payload.upNext).toBeUndefined();
      expect(detail.payload.nextFeatured).toEqual({contentId:'episode',queueItemId:'next',title:'Next episode'});
      expect(service.extended('tv',reader).items.map(i=>i.contentId)).toEqual(['film','episode']);
      queueRevision++;
      window.dispatchEvent(new Event('online'));
    },
    ({service})=>{
      expect(service.extended('tv',reader).items).toEqual([]);
      stop();
    },
  ]);
  expect(trace.frames[1].activities.find(e=>e.primary).payload.upNext.contentId).toBe('private');
});

it('keeps the prior report and the same lease when the authorized router rejects an observation',async()=>{
  const {default:express} = await import('express');
  const {default:request} = await import('supertest');
  const {authorizeDevice,deviceBinding} = await import('../../../__backend/src/5_composition/access/deviceDispatch.mjs');
  const {policyForHttp} = await import('../../../__backend/src/5_composition/access/routerPolicies.mjs');
  const {deviceResolver} = await import('../../../__backend/src/4_api/middleware/deviceResolver.mjs');
  const {createDeviceRouter} = await import('../../../__backend/src/4_api/v1/routers/device.mjs');
  const {DeviceActivityService} = await import('../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs');
  const {loadDeviceActivityRollout} = await import('../../../__backend/src/5_composition/modules/deviceActivityRollout.mjs');
  const rollout = loadDeviceActivityRollout({
    configService:{getDefaultHouseholdId:()=>'home'},
    dataService:{household:{readStrictEntry:()=>({found:true,value:{version:1,publishers:['tv'],readers:['tv']}})}},
  });
  const service = new DeviceActivityService();
  const app = express().use(express.json(),deviceResolver());
  const route = '/api/v1/device/:deviceId/activities';
  const runtime = {accessService:{
    runAuthorized:async ({revalidate},invoke)=>(await revalidate()) && invoke(),
    resolveDataContext:async()=>({policyRevision:1}),
  }};
  app.all(route,(req,res,next)=>{
    const policy = policyForHttp(req.method,route);
    const rule = {policy,action:policy.id,deviceBinding:deviceBinding(route,policy)};
    req.householdId = 'home';
    req.activityRollout = rollout;
    req.verifyWorkload = async (action,resource)=>({kind:'device',id:'tv',credentialId:'credential',
      version:1,householdId:'home',grants:[{action,resource,scope:'resource',effect:'allow',grantee:{kind:'device',id:'tv'}}]});
    return authorizeDevice({runtime,primary:'home',req,res,next,rule,invoke:next});
  });
  app.use('/api/v1/device',createDeviceRouter({activityService:service}));
  const responses = [];
  vi.stubGlobal('fetch',async (url,{headers,body})=>{
    const {pathname,search} = new URL(url);
    const res = await request(app).post(pathname+search).set(headers).send(body);
    responses.push([JSON.parse(body).action,res.status]);
    return {ok:res.ok,status:res.status,json:async()=>res.body};
  });
  const read = async()=> (await request(app).get('/api/v1/device/tv/activities?version=1')
    .set('X-Dayside-Device','fleet:tv').expect(200)).body;
  const appEntry = registerActivity({schema:'app.running',payload:{appId:'test'}});
  const stop = publishActivities('tv');
  let invalid;
  try {
    await vi.waitFor(()=>expect(responses).toEqual([['open',200],['replace',200]]));
    const prior = await read();
    expect(prior.activities).toHaveLength(1);
    invalid = registerActivity({schema:'fitness.workout',payload:{sessionId:'workout',
      participants:[{personId:'test',sampledAt:Date.now()+60000}]}});
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(()=>expect(responses[2]).toEqual(['replace',409]));
    expect(await read()).toEqual(prior);
    invalid.dispose();
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(()=>expect(responses[3]).toEqual(['replace',200]));
  } finally {
    invalid?.dispose();
    appEntry.dispose();
    stop();
    await vi.waitFor(()=>expect(service.current('tv').activities).toEqual([]));
    vi.unstubAllGlobals();
  }
});

it('uses the enrolled fleet name for a browser route without overriding a different named identity',async()=>{
  vi.stubGlobal('__DAYSIDE_DEVICE_ID','tv');
  try {
    expect(publishActivities('different')).toBeUndefined();
    const trace = await exercise(<RouteActivity appId="media" deviceId="browser:test" />,[]);
    expect(trace.frames[0]).toMatchObject({deviceId:'tv',activities:[{payload:{appId:'media'}}]});
  } finally {
    vi.unstubAllGlobals();
  }
});

it('waits for reconnect after open refusal and replaces only the current item',async()=>{
  vi.useFakeTimers();
  const actions = [];
  const reports = [];
  let enabled = false;
  vi.stubGlobal('fetch',async (_url,{body})=>{
    const {action,report} = JSON.parse(body);
    actions.push(action);
    if (report) reports.push(report);
    return {ok:enabled,status:enabled?200:403,json:async()=>enabled?{lease:'test',serverTime:Date.now()}:{}};
  });
  const registry = getPlayerSessionRegistry();
  let remove = registry.registerPlayerSession(film);
  const stop = publishActivities('tv');
  try {
    await vi.advanceTimersByTimeAsync(0);
    remove();
    remove = registry.registerPlayerSession({...film,item:{contentId:'current',format:'audio'}});
    await vi.advanceTimersByTimeAsync(10000);
    expect(actions).toEqual(['open']);
    enabled = true;
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(actions).toEqual(['open','open','replace']);
    expect(reports).toMatchObject([{activities:[{payload:{currentItem:{contentId:'current'}}}]}]);
  } finally {
    remove();
    stop();
    await vi.advanceTimersByTimeAsync(0);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it.each([401,403,404,405])('stops replacing after HTTP %i until reconnect and samples again',async status=>{
  vi.useFakeTimers();
  const sent = [];
  let denied = false;
  vi.stubGlobal('fetch',async (_url,{body})=>{
    sent.push(JSON.parse(body));
    return {ok:!denied,status:denied?status:200,json:async()=>denied?{}:{lease:'lease-'+sent.length,serverTime:Date.now()}};
  });
  const workout = registerActivity({schema:'fitness.workout',payload:{sessionId:'workout'}});
  const stop = publishActivities('tv');
  let app;
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(sent[1].report.activities[0].schema).toBe('fitness.workout');
    denied = true;
    await vi.advanceTimersByTimeAsync(5000);
    workout.dispose();
    app = registerActivity({schema:'app.running',payload:{appId:'current'}});
    await vi.advanceTimersByTimeAsync(10000);
    expect(sent.map(s=>s.action)).toEqual(['open','replace','replace']);
    denied = false;
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map(s=>s.action)).toEqual(['open','replace','replace','open','replace']);
    expect(sent.at(-1)).toMatchObject({lease:'lease-4',report:{activities:[{payload:{appId:'current'}}]}});
  } finally {
    workout.dispose();
    app?.dispose();
    stop();
    await vi.advanceTimersByTimeAsync(0);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it.each([401,403,404])('reports again within a minute after a starting station refused it with %s', async refusal => {
  const trace = await exercise(owner,[
    ({registry}) => { registry.registerPlayerSession(film); },
    async ({restart,answer}) => { restart(); answer(refusal); await vi.advanceTimersByTimeAsync(5000); answer(200); },
    // The connection has stayed open all along: nothing but time brings it back.
    async () => { await vi.advanceTimersByTimeAsync(65_000); },
  ]);
  expect(trace.frames.at(-2).activities.filter(e => !e.id.startsWith('legacy:'))).toEqual([]);
  expect(trace.frames.at(-1).activities.some(e => e.schema === 'app.running')).toBe(true);
});

it('sends a change within half a second while a clock ticks, and leaves the clock alone to the heartbeat',async()=>{
  vi.useFakeTimers();
  const sent = [];
  vi.stubGlobal('fetch',async (_url,{body})=>{
    const {report} = JSON.parse(body);
    if (report) sent.push({at:Date.now(),report});
    return {ok:true,status:200,json:async()=>({lease:'test',serverTime:Date.now()})};
  });
  const page = current => ({id:'book',schema:'reading.session',focused:true,payload:{workId:'komga:1'},
    progress:[{key:'page',kind:'pages',direction:'up',unit:'pages',current,to:current,total:128,rate:0,advancing:false}]});
  const clock = current => ({id:'clock',schema:'app.running',payload:{appId:'timer'},
    progress:[{key:'time',kind:'elapsed',unit:'seconds',direction:'up',current,rate:1,advancing:true,sampledAt:Date.now()}]});
  const book = registerActivity(page(91));
  const timer = registerActivity(clock(0));
  const stop = publishActivities('tv');
  const tick = async (ms,from) => {
    for (let t = 0; t < ms; t += 400) { timer.update(clock((from+t)/1000)); await vi.advanceTimersByTimeAsync(400); }
  };
  const pageOf = ({report}) => report.activities.find(({id})=>id==='book').progress[0].current;
  try {
    await vi.advanceTimersByTimeAsync(0);
    const start = Date.now();
    await tick(4800,0);
    expect(sent).toHaveLength(1);
    await tick(1200,4800);
    expect(sent.map(({at})=>at-start)).toEqual([0,5000]);
    const turned = Date.now();
    book.update(page(92));
    await tick(1200,6000);
    expect(sent.map(pageOf)).toEqual([91,91,92]);
    expect(sent[2].at-turned).toBeLessThanOrEqual(500);
    // Changes that keep coming go out at most twice a second.
    const many = Date.now();
    for (let n = 93; n < 123; n++) { book.update(page(n)); await vi.advanceTimersByTimeAsync(100); }
    const during = sent.filter(({at})=>at>=many);
    expect(during.length).toBeGreaterThanOrEqual(4);
    expect(during.length).toBeLessThanOrEqual(7);
  } finally {
    book.dispose(); timer.dispose(); stop();
    await vi.advanceTimersByTimeAsync(0);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
