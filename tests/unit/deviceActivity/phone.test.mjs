import { recordReplay } from './replayEvidence.mjs';
import {it,expect,vi,afterEach} from 'vitest';
import express from 'express';
import request from 'supertest';
import {createDeviceRouter} from '../../../__backend/src/4_api/v1/routers/device.mjs';
import {readFileSync} from 'node:fs';
import PhoneInboxService from '../../../__backend/src/3_applications/devices/services/PhoneInboxService.mjs';
import {DeviceSessionApiService} from '../../../__backend/src/3_applications/devices/services/DeviceSessionApiService.mjs';
import {DeviceActivityService} from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';
import {legacySession} from '../../../__backend/src/3_applications/devices/services/DeviceActivityProjection.mjs';
import {createPlayerSessionRegistry} from '../../../__capabilities/playback/browser/sessions/playerSessionRegistry.js';
import {readSnapshot} from '../../../shared/contracts/device-activity/registry.mjs';

afterEach(() => vi.useRealTimers());
it('repeated state-bearing HTTP polls cannot renew or resurrect an observation', async () => {
  vi.useFakeTimers({toFake:['Date']});
  const phone = new PhoneInboxService({scheduler:{after:vi.fn()},logger:{}});
  const events = [];
  phone.connect({serves:id => id === 'mobile', authorize:(_,token) => token === 'test',
    publish:event => events.push(event.snapshot)});
  const api = express().use(createDeviceRouter({phoneInbox:phone}));
  const poll = async (at,state='playing') => {
    vi.setSystemTime(at);
    await request(api).get('/mobile/commands').query({wait:0,state,contentId:'song'})
      .set('Authorization','Bearer test').expect(204);
    return events.at(-1);
  };
  const first = await poll(100000);
  expect(first.state).toBe('playing');
  expect((await poll(110000)).meta.updatedAt).toBe(first.meta.updatedAt);
  for (const at of [115000,125000,145000]) {
    const start = events.length;
    expect((await poll(at)).state).toBe('idle');
    expect(events.slice(start).every(e => e.state === 'idle')).toBe(true);
  }
  expect((await poll(146000,'paused')).state).toBe('paused');
});

it('phone contract', async () => {
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(100000);
  const service = new DeviceActivityService();
  const phone = new PhoneInboxService({scheduler:{after:vi.fn()},logger:{}});
  const events = [];
  phone.connect({publish:event => {events.push(event); service.observeLegacy(event);}});
  phone.report('mobile',{contentId:'song',playing:true});
  const first = service.current('mobile');
  vi.setSystemTime(101000);
  await phone.poll('mobile',0);
  const cached = service.current('mobile');
  expect(first.observedAt).toBe(100000);
  expect(cached.observedAt).toBe(first.observedAt);
  vi.setSystemTime(116000);
  await phone.poll('mobile',0);
  expect(events.at(-1).snapshot.state).toBe('idle');

  // Captured by DeviceActivitiesTest from the native HTTP boundary.
  const [open,replace,clear] = JSON.parse(readFileSync(new URL('./phone-wire.json',import.meta.url)));
  const api = express().use(express.json()).use((req,res,next) => {
    req.activityAccess = () => ({deviceId:'mobile',connectionId:'http',canView:()=>true,canViewItem:()=>true});
    next();
  }).use(createDeviceRouter({activityService:service}));
  const path = '/mobile/activities?version=1';
  vi.setSystemTime(200000);
  const {body:{lease}} = await request(api).post(path).send(open).expect(200);
  vi.setSystemTime(replace.report.observedAt);
  await request(api).post(path).send({...replace,lease}).expect(200);
  const registry = createPlayerSessionRegistry();
  const native = replace.report.activities[0];
  const film = structuredClone(native);
  film.id = film.payload.sessionId = 'film';
  film.payload.currentItem.contentId = 'movie';
  film.foreground = true;
  const browser = service.open({deviceId:'mobile',connectionId:'screen',slot:'browser'});
  service.replace(browser,1,{observedAt:Date.now(),activities:[film]});
  const disposeFilm = registry.registerPlayerSession({player:film.payload});
  const disposeMusic = registry.registerPlayerSession({player:native.payload,foreground:false});
  const replay = readSnapshot((await request(api).get(path+'&view=detail').expect(200)).body);
  expect(replay.activities.find(e => e.primary).payload.sessionId).toBe('film');
  const legacy = {selectedId:legacySession(replay,registry.getCurrent().player.sessionId).sessionId};
  expect(legacy.selectedId).toBe('music');
  disposeMusic();
  disposeFilm();
  service.close(browser);
  vi.setSystemTime(clear.report.observedAt);
  await request(api).post(path).send({...clear,lease}).expect(200);
  expect(service.current('mobile').activities).toEqual([]);
  await request(api).post(path).send({...replace,lease}).expect(409);

  // An active player lost without sending its exit must still time out during polls.
  const again = {...replace,lease,revision:3,report:{...replace.report,observedAt:Date.now()}};
  await request(api).post(path).send(again).expect(200);
  expect(service.current('mobile').activities).toHaveLength(1);
  vi.setSystemTime(Date.now()+15001);
  await phone.poll('mobile',0);
  const afterExpiry = {live:service.current('mobile').activities.length > 0};
  expect(afterExpiry.live).toBe(false);
  expect(service.current('mobile').activities).toEqual([]);
});

it('keeps native foreground windows independent of native playback',async()=>{
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(200000);
  const service = new DeviceActivityService();
  const api = express().use(express.json()).use((req,res,next)=>{
    req.activityAccess=()=>({deviceId:'mobile',connectionId:'phone',canView:()=>true,canViewItem:()=>true});
    next();
  }).use(createDeviceRouter({activityService:service}));
  const path='/mobile/activities?version=1';
  const start=async file=>{
    const [open,...frames]=JSON.parse(readFileSync(new URL(file,import.meta.url)));
    const {body:{lease}}=await request(api).post(path).send(open).expect(200);
    return async()=>{
      const frame=frames.shift();
      vi.setSystemTime(frame.report.observedAt);
      await request(api).post(path).send({...frame,lease}).expect(200);
      return readSnapshot((await request(api).get(path+'&view=detail').expect(200)).body).activities;
    };
  };
  const player=await start('./phone-wire.json');
  const window=await start('./window-wire.json');
  await player();
  const states=[];
  for(let i=0;i<8;i++){
    const entries=await window();
    expect(entries.some(e=>e.schema==='media.playback')).toBe(true);
    recordReplay({activities:entries});
    states.push(entries.find(e=>e.schema!=='media.playback')?.label);
  }
  expect(states).toEqual(['Clock','Dayside','Dayside','Dayside',undefined,'Car actions',undefined,undefined]);
});

it('counts a continuously sampled native session after the legacy cached heartbeat expires',async()=>{
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(200000);
  const activityService = new DeviceActivityService();
  const phone = new PhoneInboxService({scheduler:{after:vi.fn()},logger:{}});
  let selected;
  phone.connect({publish:event=>{selected=event.snapshot;activityService.observeLegacy(event);}});
  phone.report('mobile',{contentId:'song',playing:true},{commandId:'selected'});
  const sessionControl = {knownDeviceIds:()=>['mobile'],getSnapshot:()=>({online:true,snapshot:selected})};
  const sessionService = new DeviceSessionApiService({activityService,sessionControl});
  const api = express().use(createDeviceRouter({sessionService}));
  const [,sample] = JSON.parse(readFileSync(new URL('./phone-wire.json',import.meta.url)));
  const lease = activityService.open({deviceId:'mobile',slot:'native',connectionId:'phone'});
  for (let revision=1;revision<=6;revision++) {
    vi.setSystemTime(200000+revision*5000);
    activityService.replace(lease,revision,{...sample.report,observedAt:Date.now()});
    phone.heartbeat('mobile');
    expect((await request(api).get('/playing').expect(200)).body.devices).toEqual(['mobile']);
    expect(sessionService.snapshot('mobile').snapshot).toMatchObject({sessionId:'phone-selected',state:'playing'});
  }
  selected={sessionId:'other',state:'paused'};
  expect(sessionService.snapshot('mobile').snapshot.sessionId).toBe('other');
  activityService.replace(lease,7,{observedAt:Date.now(),activities:[]});
  phone.heartbeat('mobile');
  await request(api).get('/mobile/session').expect(204);
  activityService.replace(lease,8,{...sample.report,observedAt:Date.now()});
  vi.setSystemTime(245000);
  phone.heartbeat('mobile');
  expect(sessionService.playing()).toEqual([]);
});
