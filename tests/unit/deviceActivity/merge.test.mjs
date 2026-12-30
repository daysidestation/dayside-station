import { readSnapshot } from '../../../shared/contracts/device-activity/registry.mjs';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import fixtures from '../../../shared/contracts/device-activity/fixtures.json' with { type:'json' };
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';
import DeviceLivenessService from '../../../__backend/src/3_applications/devices/services/DeviceLivenessService.mjs';
import PhoneInboxService from '../../../__backend/src/3_applications/devices/services/PhoneInboxService.mjs';
import { DeviceStartStatusService } from '../../../__backend/src/3_applications/devices/services/DeviceStartStatusService.mjs';

const scheduler = { after(ms, fn) { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); } };
const identity = (slot, extra) => ({deviceId:'tv', connectionId:'socket', slot, ...extra});
const report = (activities, extra) => ({observedAt:Date.now(), activities, ...extra});
const keys = s => s.activities.map(a => a.id).sort();
const primary = s => s.activities.find(a => a.primary)?.id;
const entry = (schema,id,extra) => ({...fixtures.activities[schema].valid,id,...extra});
const music = entry('media.playback','music');
const app = entry('app.running','app',{foreground:true});
const studio = entry('piano.studio','studio',{parentId:'app',focused:true});
let service;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(100000);
  service = new DeviceActivityService({scheduler, canonicalize:id => id === 'alias' ? 'tv' : id});
});
afterEach(() => vi.useRealTimers());

it('merge contract', () => {
  const host = service.open(identity('host'));
  const piano = service.open(identity('piano'));
  service.replace(host,1,report([app]));
  expect(primary(service.replace(piano,1,report([studio])))).toBe('studio');
  const afterFocusLoss = service.replace(piano,4,report([{...studio,focused:false}]));
  expect(primary(afterFocusLoss)).toBe('app');
  const before = service.replace(host,2,report([]));
  expect(() => service.replace(host,1,report([app]))).toThrow();
  const afterLateExit = service.current('tv');
  expect(afterLateExit.activities).toEqual([]);
  const next = service.open(identity('host',{bootEpoch:1}));
  expect(() => service.open(identity('host'))).toThrow();
  expect(() => service.replace(piano,5,report([studio]))).toThrow();
  const reboot = service.replace(next,0,report([app]));
  expect(reboot.revision).toBeGreaterThan(before.revision);
  vi.advanceTimersByTime(10000);
  service.replace(service.open(identity('music',{deviceId:'alias',bootEpoch:1})),1,report([music]));
  vi.advanceTimersByTime(5000);
  service.contact('tv');
  const afterPhonePoll = service.current('tv');
  expect(keys(afterPhonePoll)).toEqual(['music']);
});

it('fences duplicate, partial, delayed, retired and pre-registration observations', () => {
  const old = service.open(identity('screen'));
  const first = report([app]);
  service.replace(old,1,first);
  expect(() => service.replace(old,1,report([]))).toThrow();
  expect(() => service.replace(old,4,report([],{mode:'patch'}))).toThrow();
  vi.advanceTimersByTime(20);
  service.replace(old,3,report([]));
  expect(() => service.replace(old,4,first)).toThrow();
  const fresh = service.open(identity('screen',{generation:1,connectionId:'new'}));
  expect(() => service.replace(old,5,report([app]))).toThrow();
  expect(() => service.open(identity('screen'))).toThrow();
  expect(() => service.replace(fresh,0,first)).toThrow();
  expect(() => service.replace(fresh,0,report([],{deviceId:'other'}))).toThrow();
  service.replace(fresh,0,report([]));
  const restarted = new DeviceActivityService();
  expect(() => restarted.replace(fresh,1,report([app]))).toThrow();
  expect(() => restarted.replace(restarted.open(identity('screen')),0,first)).toThrow();
});

it('keeps activation stable and expires samples and independent status owners on schedule', () => {
  const a = service.open(identity('a'));
  const b = service.open(identity('b'));
  const workout = entry('fitness.workout','z',{payload:{sessionId:'run',participants:[
    {personId:'test',heartRateBpm:0,sampledAt:Date.now()}]}});
  service.replace(a,1,report([workout],{status:{display:{brightness:0},ready:false}}));
  const art = entry('art.display','a');
  const current = service.replace(b,1,report([art],{status:{audio:{volume:0},capabilities:['wake']}}));
  expect(primary(current)).toBe('a');
  expect(current.status).toMatchObject({display:{brightness:0},audio:{volume:0},ready:false});
  expect(current.activities.find(e=>e.id==='z').payload.participants[0].heartRateBpm).toBe(0);
  vi.advanceTimersByTime(10000);
  const again = service.replace(a,2,report([workout]));
  expect(primary(again)).toBe('a');
  expect(JSON.stringify(again)).not.toContain('heartRateBpm');
  vi.advanceTimersByTime(5000);
  expect(primary(service.current('tv'))).toBe('z');
  vi.advanceTimersByTime(10000);
  expect(service.current('tv')).toMatchObject({activities:[],status:{reachable:false},lastContactAt:110000});
});

it('keeps outputs independent and rejects cycles across slots atomically', () => {
  const left = service.open(identity('screens',{outputId:'left',hardwareId:'hub'}));
  const right = service.open(identity('screens',{outputId:'right',hardwareId:'hub'}));
  service.replace(left,1,report([app]));
  service.replace(right,1,report([studio]));
  expect(() => service.replace(left,2,report([{...app,parentId:'studio'}]))).toThrow();
  expect(keys(service.current('tv'))).toEqual(['app','studio']);
  service.close(left);
  expect(keys(service.current('tv'))).toEqual([]);
  expect(() => service.replace(left,3,report([app]))).toThrow();
});

it('merges real legacy presence, cached phone age and failed start without resurrecting playback', () => {
  let publish, progress;
  const presenceGateway = {subscribeDeviceStates:fn => {publish=fn;}, publishDeviceState:s=>publish(s)};
  const live = new DeviceLivenessService({scheduler,presenceGateway,logger:{},activityService:service});
  live.start();
  const phone = new PhoneInboxService({scheduler});
  phone.connect({publish});
  phone.report('tv',{contentId:'stale',playing:true});
  vi.advanceTimersByTime(16000);
  phone.heartbeat('tv');
  expect(service.current('tv')).toMatchObject({observedAt:100000,lastContactAt:116000,activities:[]});
  publish({deviceId:'tv',reason:'change',snapshot:{...music.payload,meta:{ownerId:'legacy',updatedAt:new Date().toISOString()}}});
  expect(service.current('tv').activities).toHaveLength(1);
  const lease = service.open(identity('browser'));
  expect(keys(service.replace(lease,1,report([music])))).toEqual(['music']);
  const starts = new DeviceStartStatusService({activityService:service,logger:{},progressGateway:{
    subscribeWakeProgress:fn=>{progress=fn;},publishStartStatus(){} }});
  starts.start();
  progress('tv',{type:'wake-progress',status:'failed'});
  expect(service.current('tv').launch.phase).toBe('failed');
  expect(keys(service.current('tv'))).toEqual(['music']);
  expect(keys(service.replace(lease,2,report([])))).toEqual([]);
  live.stop();
  starts.stop();
});

it('preserves independent queue and playback revisions and fences legacy replays after exit', () => {
  const lease = service.open(identity('music'));
  function playback(playbackRevision,queueRevision) {
    const item = structuredClone(music);
    item.payload.meta.playbackOwner = {ownerInstanceId:'instance',sessionId:'music',
      contentId:null,queueItemId:null,playbackRevision,queueRevision};
    return item;
  }
  service.replace(lease,1,report([playback(4,9)]));
  expect(() => service.replace(lease,2,report([playback(5,8)]))).toThrow();
  expect(() => service.replace(lease,2,report([playback(3,10)]))).toThrow();
  service.replace(lease,2,report([playback(4,10)]));
  vi.advanceTimersByTime(100);
  service.replace(lease,3,report([]));
  const snapshot = structuredClone(music.payload);
  snapshot.meta.updatedAt = new Date().toISOString();
  vi.advanceTimersByTime(1000);
  service.observeLegacy({deviceId:'tv',snapshot});
  expect(service.current('tv').activities).toEqual([]);
});

it('keeps configured wake capability while offline without inferring power or readiness', () => {
  const devices = new DeviceActivityService({scheduler,capabilitiesFor:()=>['wake']});
  devices.replace(devices.open(identity('host')),1,report([app],{status:{ready:true}}));
  vi.advanceTimersByTime(15000);
  expect(devices.current('tv').status).toEqual({reachable:false,capabilities:['wake']});
});

it('binds lease to connection and retires old instance credentials on replacement', () => {
  const old = service.open(identity('browser',{instanceId:'tab1'}));
  expect(service.owns(old,'different')).toBe(false);
  expect(service.owns(old,'socket')).toBe(true);
  service.open(identity('browser',{instanceId:'tab2',connectionId:'new',generation:1}));
  expect(service.owns(old,'socket')).toBe(false);
  expect(() => service.open(identity('browser',{instanceId:'tab1',generation:2}))).toThrow();
});

it('says how long ago a device was last heard on its own clock, to every reader', () => {
  const lease = service.open(identity('screens',{hardwareId:'hub'}));
  service.replace(lease,1,report([app]));
  const at = service.current('tv').lastContactAt;
  vi.advanceTimersByTime(7000);
  expect(service.current('tv')).toMatchObject({lastContactAt:at,lastContactAgoMs:7000});
  const reader = {canView:() => true,canViewItem:() => true};
  expect(service.summary('tv',reader)).toMatchObject({lastContactAt:at,lastContactAgoMs:7000});
  expect(service.current('never-seen')).not.toHaveProperty('lastContactAgoMs');
});

it('preserves phone reachability for three 10 second polls independently of playback age', () => {
  const phone = new PhoneInboxService({scheduler});
  phone.connect({publish:message => service.observeLegacy(message)});
  phone.report('phone',{playing:true,contentId:'song'});
  vi.advanceTimersByTime(29000);
  expect(service.current('phone').status.reachable).toBe(true);
  vi.advanceTimersByTime(1000);
  expect(service.current('phone').status.reachable).toBe(false);
});


function legacy(revision,state='playing',sessionId='music') {
  const snapshot = structuredClone(music.payload);
  snapshot.state = state;
  snapshot.sessionId = sessionId;
  if (state === 'idle') snapshot.currentItem = null;
  snapshot.meta.updatedAt = new Date().toISOString();
  snapshot.meta.playbackOwner = {ownerInstanceId:'renderer',sessionId,contentId:null,queueItemId:null,
    playbackRevision:revision,queueRevision:0};
  return {deviceId:'tv',snapshot};
}

it('retires legacy observations by hardware epoch, including before late replay', () => {
  const delayed = legacy(3);
  service.observeLegacy(legacy(1));
  service.observeLegacy({...legacy(2,'playing','speaker'),hardwareId:'hub',outputId:'room'});
  expect(keys(service.current('tv'))).toEqual(['legacy:music','legacy:speaker']);
  vi.advanceTimersByTime(10);
  const lease = service.open(identity('host',{bootEpoch:1}));
  service.replace(lease,0,report([]));
  expect(keys(service.current('tv'))).toEqual(['legacy:speaker']);
  const replay = [readSnapshot(service.current('tv'))];
  const unsubscribe = service.subscribe(id => replay.push(readSnapshot(service.current(id))));
  service.observeLegacy(delayed);
  service.observeLegacy({...legacy(4),bootEpoch:0});
  service.contact('tv');
  unsubscribe();
  expect(replay.length).toBeGreaterThan(1);
  for (const snapshot of replay) expect(keys(snapshot)).toEqual(['legacy:speaker']);
  vi.advanceTimersByTime(1);
  service.observeLegacy(legacy(0));
  expect(keys(service.current('tv'))).toEqual(['legacy:music','legacy:speaker']);
});

it.each([false,true])('orders play and stop at the same time, reversed=%s', reversed => {
  const events = [legacy(1),legacy(2,'idle')];
  if (reversed) events.reverse();
  for (const event of events) service.observeLegacy(event);
  expect(service.current('tv').activities).toEqual([]);
  service.observeLegacy(legacy(3));
  expect(keys(service.current('tv'))).toEqual(['legacy:music']);
});

it('omits unknown observation time and retains a real epoch-zero observation', () => {
  vi.setSystemTime(0);
  for (const snapshot of [service.current('new'),service.current('tv')]) {
    expect(snapshot).not.toHaveProperty('observedAt');
    expect(readSnapshot(snapshot)).not.toHaveProperty('observedAt');
  }
  service.contact('tv');
  expect(service.current('tv')).not.toHaveProperty('observedAt');
  expect(service.current('tv').lastContactAt).toBe(0);
  const observed = service.replace(service.open(identity('host')),0,report([]));
  expect(readSnapshot(observed).observedAt).toBe(0);
});

it.each([false,true])('records post-boot phone contact independently of a cached observation (cached=%s)', cached => {
  const phone = new PhoneInboxService({scheduler});
  if (cached) phone.report('tv',{playing:true,contentId:'old-song'});
  vi.advanceTimersByTime(100);
  service.open(identity('host',{bootEpoch:1}));
  phone.connect({publish:event => service.observeLegacy(event)});
  for (let n = 0; n < 4; n++) {
    vi.advanceTimersByTime(10000);
    phone.heartbeat('tv');
    const current = service.current('tv');
    expect(current).toMatchObject({lastContactAt:Date.now(),status:{reachable:true},activities:[]});
    expect(current).not.toHaveProperty('observedAt');
  }
  vi.advanceTimersByTime(30000);
  phone.connect({publish:event => service.observeLegacy({...event,bootEpoch:0})});
  phone.heartbeat('tv');
  expect(service.current('tv').status.reachable).toBe(false);
});

it('expires a probed speaker after three configured intervals without renewing on unknown or duplicate data',async()=>{
  const {ActivityPublisher}=await import('../../../__backend/src/3_applications/devices/services/ActivityPublisher.mjs');
  const {PianoBridgeHealthProbeAdapter}=await import('../../../__app_modules/learning/piano/server/adapters/bridge/PianoBridgeHealthProbeAdapter.mjs');
  const publisher=ActivityPublisher(service,{deviceId:'tv',slot:'piano-speaker',intervalMs:25000});
  const samples=[false,null,undefined];
  const probe=new PianoBridgeHealthProbeAdapter({bridgeUrl:'http://test',observeSpeaker:reachable=>publisher.replace([],{speaker:{reachable}}),
    fetchImpl:async()=>({ok:true,json:async()=>({outVerified:true,speaker:{connected:samples.shift()}})})});
  const replay=()=>readSnapshot(service.summary('tv',{canView:()=>true})).status;
  service.contact("tv");
  await probe.readHealth();
  const sampledAt=Date.now();
  await vi.advanceTimersByTimeAsync(25000);
  await probe.readHealth();
  publisher.replace([],{speaker:{reachable:false}},sampledAt);
  expect(replay().speaker).toEqual({reachable:false});
  await vi.advanceTimersByTimeAsync(25000);
  await probe.readHealth();
  await vi.advanceTimersByTimeAsync(24999);
  expect(replay()).toMatchObject({reachable:false,speaker:{reachable:false}});
  expect(service.current('tv').lastContactAt).toBe(sampledAt);
  await vi.advanceTimersByTimeAsync(1);
  expect(replay().speaker).toBeUndefined();
  expect(replay().reachable).toBe(false);
});

it('keeps old null and guest audiences isolated at the compatibility boundary',()=>{
  for (const audience of [null,{activity:'music',people:[{id:'g',guest:true,name:'Private',role:'viewer'}]}]) {
    const packet=legacy(audience ? 2 : 1);
    packet.snapshot.audience=audience;
    service.observeLegacy(packet);
    const [row]=service.current('tv').activities;
    expect(row?.schema).toBe('media.playback');
    expect(JSON.stringify(row)).not.toContain('Private');
    if (audience) expect(row.payload.audience.people).toEqual([{id:'g',guest:true,role:'viewer'}]);
    expect(packet.snapshot.audience).toEqual(audience);
  }
});

it('keeps disabled internal publishers inert',async()=>{
  const {ActivityPublisher}=await import('../../../__backend/src/3_applications/devices/services/ActivityPublisher.mjs');
  const service = new DeviceActivityService({acceptsPublisher:()=>false});
  for (const slot of ['garage-speaker','piano-speaker','hub','arcade']) {
    const pub = ActivityPublisher(service,{deviceId:'tv',slot});
    expect(() => { pub.replace([]); pub.dispose(); pub.dispose() }).not.toThrow();
  }
  expect(() => service.open(identity('native'))).toThrow();
  service.contact('tv');
  service.recordLaunch('tv',{phase:'starting',updatedAt:1});
  expect(service.knownDeviceIds()).toEqual([]);
});

it.each(['absent','missing','enabled'])('resolves trusted registry aliases before production aggregation, notification and counting (%s)',async mode=>{
  const enabled = mode === 'enabled';
  const {loadDeviceActivityRollout}=await import('../../../__backend/src/5_composition/modules/deviceActivityRollout.mjs');
  const {createDeviceLivenessService,stopDeviceLivenessService} = await import('../../../__backend/src/5_composition/modules/deviceLiveness.mjs');
  const {DeviceSessionApiService} = await import('../../../__backend/src/3_applications/devices/services/DeviceSessionApiService.mjs');
  const readStrictEntry=vi.fn(path=>path === 'hardware/device-activity'
    ? {found:enabled,value:{version:1,publishers:['tv'],readers:[]}}
    : {value:{aliases:{'browser:old1':{into:'fleet:tv'}}}});
  const configService={getDefaultHouseholdId:()=>'home'};
  const dataService={household:{readStrictEntry}};
  const activityRollout=mode === 'absent' ? undefined : loadDeviceActivityRollout({configService,dataService});
  let publish;
  const {livenessService:live}=createDeviceLivenessService({eventBus:{},logger:{},
    presenceGateway:{subscribeDeviceStates:fn=>{publish=fn;},publishDeviceState:()=>{}},
    configService,dataService,activityRollout});
  try {
    const activityService=live.activityService;
    const changed=vi.fn();
    activityService.subscribe(changed);
    publish({...legacy(1),deviceId:'browser:old1'});
    publish({...legacy(2),deviceId:'fleet:tv'});
    expect(readStrictEntry).toHaveBeenCalledWith('media/screens','home');
    expect(activityService.knownDeviceIds()).toEqual(enabled ? ['tv'] : []);
    expect(changed).toHaveBeenCalledTimes(enabled ? 2 : 0);
    if (enabled) {
      expect(changed.mock.calls).toEqual([['tv'],['tv']]);
      expect(activityService.current('tv').activities).toHaveLength(1);
    }
    expect(live.knownDeviceIds()).toEqual(['browser:old1','fleet:tv']);
    expect(live.getLastSnapshot('browser:old1').snapshot.meta.playbackOwner.playbackRevision).toBe(1);
    expect(live.getLastSnapshot('fleet:tv').snapshot.meta.playbackOwner.playbackRevision).toBe(2);
    const sessionControl={knownDeviceIds:()=>live.knownDeviceIds(),getSnapshot:id=>live.getLastSnapshot(id)};
    expect(new DeviceSessionApiService({activityService,sessionControl}).playing()).toEqual(['tv']);
  } finally { stopDeviceLivenessService(); }
});

it.each([[false,false],[false,true],[true,false],[true,true]])(
  'keeps alias transport sessions and expiry independent (enabled %s, idle first %s)', async(enabled,idleFirst)=>{
    const {DeviceSessionApiService} = await import('../../../__backend/src/3_applications/devices/services/DeviceSessionApiService.mjs');
    let publish;
    const offline = vi.fn();
    // The 15s window is this test's clock, not the production default.
    const live = new DeviceLivenessService({scheduler,logger:{},offlineTimeoutMs:15000,acceptsPublisher:()=>enabled,
      canonicalize:id=>id==='browser:old1'?'tv':id,
      presenceGateway:{subscribeDeviceStates:fn=>{publish=fn;},publishDeviceState:offline}});
    live.start();
    try {
      const api = new DeviceSessionApiService({activityService:live.activityService,
        sessionControl:{knownDeviceIds:()=>live.knownDeviceIds(),getSnapshot:id=>live.getLastSnapshot(id)}});
      const playing = {...legacy(1),deviceId:'browser:old1'};
      const idle = legacy(2,'idle','idle');
      const [first,second] = idleFirst ? [idle,playing] : [playing,idle];
      publish(first);
      vi.advanceTimersByTime(5000);
      publish(second);
      expect(api.playing()).toEqual(['tv']);
      expect(api.snapshot('browser:old1').snapshot.sessionId).toBe('music');
      expect(api.snapshot('tv').snapshot.state).toBe('idle');
      expect(live.activityService.knownDeviceIds()).toEqual(enabled ? ['tv'] : []);
      vi.advanceTimersByTime(10000);
      expect(live.isOnline(first.deviceId)).toBe(false);
      expect(live.isOnline(second.deviceId)).toBe(true);
      expect(api.playing()).toEqual(idleFirst ? ['tv'] : []);
      vi.advanceTimersByTime(5000);
      expect(offline.mock.calls.map(([state])=>[state.deviceId,state.reason])).toEqual([
        [first.deviceId,'offline'],[second.deviceId,'offline'],
      ]);
      expect(api.playing()).toEqual([]);
    } finally { live.stop(); }
  });
