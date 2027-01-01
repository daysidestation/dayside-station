import { recordReplay } from './replayEvidence.mjs';
import React from 'react';
import { ActivityView } from '../../../__app_modules/media/media-library/browser/fleet/ActivityView.jsx';
import { readSnapshot } from '../../../shared/contracts/device-activity/registry.mjs';
import { act, fireEvent, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GamePlayer from '../../../__app_modules/games/emulator/browser/player/GamePlayer.jsx';
import StandaloneGamePage from '../../../__app_modules/games/emulator/browser/player/StandaloneGamePage.jsx';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';
import { project } from '../../../__backend/src/3_applications/devices/services/DeviceActivityProjection.mjs';
import { WebSocketEventBus } from '../../../__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs';
import { createArcadeGameSessionTracking } from '../../../__app_modules/games/arcade/server/composition/arcadeGameSessions.mjs';
import { RetroArchArcadeGameObservationSource } from '../../../__app_modules/games/arcade/server/adapters/RetroArchArcadeGameObservationSource.mjs';
import { createArcadeGameSessionReporter } from '../../../__app_modules/games/emulator/browser/player/arcadeGameSessionReporter.js';
import { mapHubStatus } from '../../../__app_modules/media/media-library/server/adapters/playback-hub/HttpPlaybackHubAdapter.mjs';
import { HubStatusBroadcaster } from '../../../__app_modules/media/media-library/server/application/playback-hub/runtime/HubStatusBroadcaster.mjs';
import { createHubFleetBridge, stopHubFleetBridge } from '../../../__app_modules/media/media-library/server/composition/hubFleetBridge.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const viewer = { canView:()=>true, canViewItem:()=>true, canViewPerson:()=>true };
const content = { contentId:'arcade:gb/pond', title:'Pond', console:'gb', consoleLabel:'Game Boy' };
let root, activityService, eventBus, tracker, legacy;
const replay = (id, principal=viewer) => project(activityService.current(id),principal,'detail');

beforeEach(() => {
  vi.useFakeTimers();
  root = mkdtempSync(join(tmpdir(),'arcade-external-'));
  activityService = new DeviceActivityService();
  eventBus = new WebSocketEventBus({logger});
  legacy = [];
  for (const deviceId of ['tv','embedded','standalone','speaker-blue']) {
    eventBus.subscribe('device-state:'+deviceId, event => {
      legacy.push(event.snapshot);
      activityService.observeLegacy({deviceId,snapshot:event.snapshot});
    });
  }
  tracker = createArcadeGameSessionTracking({activityService,eventBus,logger,devicesConfig:{},
    gamesConfig:{},scheduler:{after:()=>()=>{}},newSessionId:()=> 'run-1',
    configService:{getHouseholdPath:path=>join(root,path),getHouseholdAuth:()=>null}});
});
afterEach(() => {
  tracker.stop();
  stopHubFleetBridge();
  vi.useRealTimers();
  rmSync(root,{recursive:true,force:true});
});

it('external contract', async () => {
  let ticks = 1, foreground = 'retro';
  const source = new RetroArchArcadeGameObservationSource({packageName:'retro',
    kioskClient:{readForeground:async()=>({ok:true,data:{foreground}})},
    adbAdapter:{shell:async cmd=>({ok:true,output:cmd.startsWith('pidof') ? '4' : '0 '.repeat(13)+ticks+' 0'})}});
  const observe = async () => {
    vi.advanceTimersByTime(1000);
    const observation = await source.observe('tv',{expectedContent:content});
    await tracker.recordObservation.execute({deviceId:'tv',surface:'console-emulator',observation});
    return replay('tv').activities;
  };
  const onLaunch = {confirmed:(await observe()).some(e=>e.payload.phase==='playing')};
  expect(onLaunch.confirmed).toBe(false);
  ticks += 10;
  await observe();
  ticks += 10;
  await observe();
  const runId = 'run-1';
  const gameIds = replay('tv').activities.map(e=>e.id);
  expect(gameIds).toEqual([runId]);
  const view = render(<ActivityView snapshot={readSnapshot(replay('tv'))}/>);
  expect(view.container.textContent).toContain('Pond');
  recordReplay(readSnapshot(replay('tv')));
  view.unmount();
  expect(replay('tv').activities[0].payload).toMatchObject({runtime:'RetroArch',systemId:'gb',playSeconds:1});
  expect(legacy.at(-1).currentItem.format).toBe('game');
  const music = {...legacy.at(-1),sessionId:'music',currentItem:{format:'audio',contentId:'plex:2'},
    meta:{ownerId:'tv',updatedAt:new Date().toISOString()}};
  eventBus.broadcast('device-state:tv',{reason:'heartbeat',snapshot:{state:'idle'}});
  expect(legacy.at(-1).currentItem.format).toBe('game');
  eventBus.broadcast('device-state:tv',{snapshot:music});
  expect(replay('tv').activities).toHaveLength(2);
  expect(replay('tv').activities.find(e=>e.primary).id).toBe(runId);
  eventBus.broadcast('device-state:tv',{snapshot:{...music,state:'idle',currentItem:null}});
  expect(replay('tv').activities.find(e=>e.primary).id).toBe(runId);
  foreground = 'home';
  const uncertain = (await observe()).find(e=>e.id===runId).payload;
  expect(uncertain.phase).not.toBe('paused');
  expect((await observe()).some(e=>e.id===runId)).toBe(false);

  createHubFleetBridge({activityService,eventBus,logger});
  let devices = [{slot:1,color:'blue',bt_connected:true,paused:false,playing:true,volume:0,
    muted:false,channels:['music'],browser_id:'tab-a',move_id:'move-1',dispatch_id:'d1',dispatch_phase:'started'}];
  const hub = new HubStatusBroadcaster({gateway:{getStatus:async()=>devices.map(mapHubStatus)},
    eventPublisher:{publish:event=>eventBus.publish(event.topic,event)},sleepFn:vi.fn(),logger});
  await hub.refreshNow();
  const lane = replay('speaker-blue');
  expect(lane.status.audio).toMatchObject({volume:0,muted:false,channels:['music']});
  expect(lane.activities).toHaveLength(1);
  recordReplay(readSnapshot(lane));
  expect(lane.activities[0].contexts).toContainEqual({schema:'origin',version:1,payload:{kind:'inherited',moveId:'move-1',dispatchId:'d1'}});
  devices[0].bt_connected = false;
  await hub.refreshNow();
  const onDisconnect = replay('speaker-blue').status;
  expect(onDisconnect.speaker.reachable).toBe(false);
  expect(onDisconnect.hub.reachable).toBe(true);
  expect(onDisconnect.browserId).toBe('tab-a');
  expect(replay('speaker-blue').activities[0].contexts).toContainEqual({
    schema:'outputs',version:1,payload:{deviceId:'speaker-blue',kind:'audio',available:false},
  });
  devices = [];
  await hub.refreshNow();
  expect(replay('speaker-blue').activities).toEqual([]);
});

it.each(['standalone','embedded'])('reports %s EmulatorJS lifecycle without starting the meter on load', async deviceId=>{
  const posts = [];
  const reporter = createArcadeGameSessionReporter({deviceId,post:body=>{ posts.push(body); }});
  const deliver = async () => {
    await tracker.recordObservation.execute(posts.shift());
    vi.advanceTimersByTime(1000);
    return replay(deviceId).activities;
  };
  reporter.started({state:'paused',loadId:'pond:private-person:1',content});
  const [loaded] = await deliver();
  expect(JSON.stringify(loaded)).not.toContain('private-person');
  expect(loaded.payload).toMatchObject({phase:'paused',runtime:'EmulatorJS',playSeconds:0});
  expect(await tracker.sessions.findOpenForDevice(deviceId)).toBeNull();
  reporter.resumed();
  posts.push(posts[0]);
  expect(await deliver()).toHaveLength(1);
  expect((await deliver())[0].id).toBe(loaded.id);
  reporter.updateIdentity('player-a');
  const [playing] = await deliver();
  expect(playing.audience.people).toEqual([{id:'player-a',role:'player'}]);
  expect(replay(deviceId,{...viewer,canViewPerson:()=>false}).activities[0].audience).toBeUndefined();
  expect(playing.payload.playSeconds).toBe(2);
  recordReplay({activities:[playing]});
  reporter.updateIdentity(null);
  expect((await deliver())[0].audience).toBeUndefined();
  reporter.paused();
  expect((await deliver())[0].payload.phase).toBe('paused');
  reporter.ended();
  expect(await deliver()).toEqual([]);
});

it('requires independent CPU activity before projecting RetroArch or arming a countdown', async () => {
  const requests = [];
  const httpClient = {
    get:async()=>({status:200,data:{ok:true}}),
    post:async(url,body)=>{ requests.push(body.url); return {status:200,data:{ok:true,kind:'web'}}; },
    delete:vi.fn(),
  };
  const withFilm = createArcadeGameSessionTracking({activityService,eventBus,logger,httpClient,
    gamesConfig:{launch:{package:'retro'}},daysideHost:'http://fixture',
    devicesConfig:{tv:{arcade_session_observation:true,arcade_session_overlay:true,
      content_control:{provider:'dayside-android',host:'fixture',auth_ref:'fixture'}}},
    configService:{getHouseholdPath:path=>join(root,path),getHouseholdAuth:()=>({tv:{token:'synthetic'}})},
    scheduler:{after:()=>()=>{}}});
  const observe = async evidence => {
    vi.advanceTimersByTime(1000);
    await withFilm.recordObservation.execute({deviceId:'tv',surface:'console-emulator',userId:'payer',
      observation:{state:'playing',loaded:true,content,observedAt:new Date().toISOString(),...evidence}});
  };
  try {
    await observe({degraded:true,channel:'kiosk'});
    expect(requests).toEqual([]);
    expect(replay('tv').activities).toEqual([]);
    await observe({channel:'adb',cpuDelta:20});
    expect(requests).toEqual(['http://fixture/arcade-film.html?device=tv']);
    expect(replay('tv').activities).toHaveLength(1);
    expect(replay('tv').activities[0].audience).toBeUndefined();
    const session = await withFilm.sessions.findOpenForDevice('tv');
    session.addParticipant('actual-player');
    await withFilm.sessions.save(session);
    await observe({channel:'adb',cpuDelta:25});
    expect(replay('tv').activities[0].audience.people).toEqual([{id:'actual-player',role:'player'}]);
    await observe({state:'paused',loaded:false});
    expect(requests.at(-1)).toBe('');
    expect(replay('tv').activities).toEqual([]);
  } finally { withFilm.stop(); }
});

it('drops late queue results after lane removal and expires a silent hub', async()=>{
  let finish;
  const {hubFleetBridge} = createHubFleetBridge({activityService,eventBus,logger});
  hubFleetBridge.attachQueueSource({getQueue:()=>new Promise(resolve=>{finish=resolve;})});
  const tick = devices=>eventBus.publish('playback-hub:status',{data:{devices}});
  const blue = {color:'blue',position:1,playing:true,bt_connected:true};
  tick([blue,{color:'red',bt_connected:false}]);
  expect(replay('speaker-red').status.speaker.reachable).toBe(false);
  expect(replay('speaker-blue').status.audio.volume).toBeUndefined();
  tick([]);
  finish({ok:true,items:[{index:0,title:'Late'}]});
  await Promise.resolve();
  await Promise.resolve();
  expect(replay('speaker-blue').activities).toEqual([]);
  tick([blue]);
  expect(replay('speaker-blue').activities).toHaveLength(1);
  vi.advanceTimersByTime(15001);
  finish({ok:true,items:[{index:0,title:'Silent'}]});
  await Promise.resolve();
  await Promise.resolve();
  expect(replay('speaker-blue').activities).toEqual([]);
});

it('keeps the lane deadline when queue and credits resolve at second 14', async()=>{
  const {hubFleetBridge} = createHubFleetBridge({activityService,eventBus,logger});
  const later = result => new Promise(resolve => setTimeout(()=>resolve(result),14000));
  hubFleetBridge.attachQueueSource({getQueue:()=>later({ok:true,current:0,items:[{index:0,title:'River',plexId:'123'}]})});
  hubFleetBridge.attachTrackCredits(()=>later({artist:'Singer'}));
  const at = Date.now();
  eventBus.publish('playback-hub:status',{data:{devices:[
    {color:'blue',position:1,playing:true,trackId:'123',bt_connected:true},
  ]}});
  await vi.advanceTimersByTimeAsync(14000);
  const view = render(<ActivityView snapshot={readSnapshot(replay('speaker-blue'))}/>);
  expect(view.container.textContent).toContain('River');
  expect(activityService.current('speaker-blue').activities[0].payload.currentItem.artist).toBe('Singer');
  await vi.advanceTimersByTimeAsync(1000);
  const expired = replay('speaker-blue');
  expect(expired.activities).toEqual([]);
  expect(expired.status.reachable).toBe(false);
  expect(expired.lastContactAt).toBe(at);
  view.rerender(<ActivityView snapshot={readSnapshot(expired)}/>);
  expect(view.container.textContent).not.toContain('River');
  view.unmount();
});

const api = vi.hoisted(()=>vi.fn());
vi.mock('../../../frontend/src/lib/api.mjs',async original=>({...await original(),DaysideAPI:api,DaysideMediaPath:p=>p}));
vi.mock('../../../frontend/src/lib/logging/Logger.js',()=>({default:()=>({child:()=>logger})}));
vi.mock('../../../frontend/src/services/WebSocketService.js',()=>({wsService:{subscribe:()=>()=>{}}}));
vi.mock('../../../frontend/src/modules/Auth/LoginScreen.jsx',()=>({default:()=>null}));
vi.mock('../../../__app_modules/games/emulator/browser/EmulatorConsole.jsx',()=>({
  EmulatorConsole:props=><button onClick={()=>props.onArcadeGameSessionStateChange('playing')}>Resume</button>,
}));

it.each(['standalone','embedded'])('mounts the %s game host and clears its observation on unmount',async deviceId=>{
  const game = {system:'gb',id:'pond',title:'Pond',saveMode:'none'};
  const posts = [];
  api.mockImplementation((path,body)=>{
    if (path==='api/v1/emulator/library') return Promise.resolve({systems:{gb:{core:'gb'}},
      consoles:[{system:'gb',label:'Game Boy'}],games:[game],input:{}});
    if (path==='api/v1/arcade-game-sessions/observations') posts.push(body);
    return Promise.resolve({});
  });
  window.history.replaceState(null,'','/?device='+deviceId);
  const element = deviceId==='standalone'
    ? <MemoryRouter initialEntries={['/gb/pond']}><Routes><Route path="/:system/:game" element={<StandaloneGamePage/>}/></Routes></MemoryRouter>
    : <GamePlayer host={{deviceId}} renderShell={({onSelectGame})=><button onClick={()=>onSelectGame(game)}>Play</button>}/>;
  let ui;
  await act(async()=>{ui=render(element);});
  if (deviceId==='embedded') await act(async()=>{fireEvent.click(ui.getByText('Play'));});
  await tracker.recordObservation.execute(posts.shift());
  expect(replay(deviceId).activities[0].payload.phase).toBe('paused');
  vi.advanceTimersByTime(100);
  await act(async()=>{fireEvent.click(ui.getByText('Resume'));});
  await tracker.recordObservation.execute(posts.shift());
  expect(activityService.summary(deviceId,viewer).activities[0].payload.phase).toBe('playing');
  ui.unmount();
  await tracker.recordObservation.execute(posts.shift());
  expect(replay(deviceId).activities).toEqual([]);
});
