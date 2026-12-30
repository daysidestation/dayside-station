// @vitest-environment dayside-dom
import React from 'react';
import { it, expect, vi, afterEach } from 'vitest';
import { act, render, fireEvent, cleanup } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { readSnapshot } from '../../../shared/contracts/device-activity/registry.mjs';
import cases from '../../../shared/contracts/device-activity/reader-cases.json';
import fixtures from '../../../shared/contracts/device-activity/fixtures.json';
import { project, legacySession } from '../../../__backend/src/3_applications/devices/services/DeviceActivityProjection.mjs';
import { exercise } from './roundTrip.jsx';
import { DeviceStatePublisher } from '../../../__capabilities/screen-host/browser/publishers/DeviceStatePublisher.jsx';
import { registerActivity } from '../../../__capabilities/screen-host/browser/publishers/activityStore.js';
import { ActivityView } from '../../../__app_modules/media/media-library/browser/fleet/ActivityView.jsx';
import { FleetContext, useFleetActivities } from '../../../__app_modules/media/media-library/browser/fleet/FleetProvider.jsx';
import { createFleetStore } from '../../../__app_modules/media/media-library/browser/fleet/fleetStore.js';
import { createRemoteSessionController } from '../../../__app_modules/media/media-library/browser/peek/RemoteSessionController.js';
import { createAckRouter } from '../../../__app_modules/media/media-library/browser/peek/ackRouter.js';
import { FleetView } from '../../../__app_modules/media/media-library/browser/shell/FleetView.jsx';
import { FleetIndicator } from '../../../__app_modules/media/media-library/browser/shell/FleetIndicator.jsx';

const getController = vi.fn();
const dispatchToTarget = vi.fn();
vi.mock('../../../__app_modules/media/media-library/browser/cast/useDispatch.js',()=>({useDispatch:()=>({dispatchToTarget})}));
vi.mock('../../../__app_modules/media/media-library/browser/search/useLiveSearch.js',()=>({
  useLiveSearch:()=>({results:[{id:'next',title:'Next song'}],setQuery:vi.fn()}),
}));
vi.mock('../../../__app_modules/media/media-library/browser/peek/usePeek.js',()=>({usePeek:()=>({getController})}));
vi.mock('../../../__app_modules/media/media-library/browser/household/useMoveHere.js',()=>({useMoveHere:()=>vi.fn()}));
vi.mock('../../../__app_modules/media/media-library/browser/shell/NavProvider.jsx',()=>({useNav:()=>({push:vi.fn()})}));
vi.mock('../../../__app_modules/media/media-library/browser/house/HouseQuietControls.jsx',()=>({HouseQuietBar:()=>null}));
vi.mock('../../../__app_modules/media/media-library/browser/house/useHouseSignals.js',()=>({
  useStartStatuses:()=>new Map(),useStartedByAll:()=>new Map(),useStartedBy:()=>null,
}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers();});
const snapshot = (activities,deviceId='tv')=>({version:1,deviceId,revision:2,observedAt:Date.now(),activities});
const workout = {id:'w',schema:'fitness.workout',version:1,label:'Workout',primary:true,
  payload:{sessionId:'ride',participants:[{personId:'a',cadenceRpm:0},{personId:'b'}]},
  audience:{people:[{id:'a',role:'rider',name:'Sam'},{id:'b',role:'rider',guest:true}]}};
const music = {...fixtures.activities['media.playback'].valid,primary:false};
const video = {...music,id:'video',parentId:'w',payload:{...music.payload,sessionId:'video'}};
const studio = {...fixtures.activities['piano.studio'].valid,contexts:[{schema:'future',version:1,payload:{}}]};
function house(store,activities,devices=[{id:'tv',state:'playing'}]) {
  return <MantineProvider><FleetContext.Provider value={{store,devices,activities,connection:'connected',registry:{loaded:true},statesSettled:true}}>
    <FleetIndicator/><FleetView/>
  </FleetContext.Provider></MantineProvider>;
}

it('fleet contract',async()=>{
  const frame = readSnapshot(snapshot([workout,video,music]));
  const view = render(<ActivityView snapshot={frame} compact/>);
  const compact = view.container.textContent;
  expect(compact).toBe('Workout · 2 riders')
  view.rerender(<ActivityView snapshot={frame}/>);
  const detail = {sessionIds:Array.from(view.container.querySelectorAll('[data-session-id]'),n=>n.dataset.sessionId)};
  expect(detail.sessionIds).toEqual(['video','music'])
  expect(view.container.querySelector('[data-activity-id="w"] [data-session-id="video"]')).toBeTruthy();
  expect(view.container.textContent).toContain('0 rpm');
  expect(view.container.textContent).toContain('Sam');
  expect(view.container.querySelector('[data-session-id="video"]').textContent).not.toContain('Sam');
  view.rerender(<ActivityView snapshot={readSnapshot(snapshot([{...workout,version:9,label:'New activity'}]))}/>);
  const unknown = view.container;
  expect(unknown.textContent).toBe('New activity')

  const store = createFleetStore();
  const screen = readSnapshot(snapshot([studio,music]));
  const selected = legacySession(screen,'music');
  store.receive({deviceId:'tv',snapshot:selected});
  let command;
  const ackRouter = createAckRouter();
  const controller = createRemoteSessionController({
    deviceId:'tv',fleetStore:store,ackRouter,randomUuid:()=>'pause-song',
    http:async(path,body)=>{
      // The transport endpoint resolves its target from the selected legacy session.
      const id = path.split('/')[3];
      command = {...body,sessionId:store.getEntry(id)?.snapshot.sessionId};
      ackRouter.resolve({commandId:body.commandId,ok:true});
      return {ok:true};
    },
  });
  getController.mockReturnValue(controller);
  view.rerender(house(store,new Map([['tv',screen]])));
  expect(view.getByTestId('house-indicator').textContent).toContain('Studio');
  await act(async()=>{fireEvent.click(view.getByTestId('fleet-pause-tv'));});
  controller.destroy();
  expect(command.action).toBe('pause');
  expect(command.sessionId).toBe('music')
  view.rerender(house(store,new Map()));
  expect(view.getByTestId('house-indicator').querySelector('.media-house-long').textContent).toBe('1 playing');
  expect(view.queryByText('Studio')).toBeNull();
});

it('renders real browser replacements through replay, including legacy fallback',async()=>{
  const owner = <DeviceStatePublisher deviceId="tv" appId="fitness"/>;
  let ride;
  const trace = await exercise(owner,[()=>{ride=registerActivity({schema:'fitness.workout',focused:true,payload:{sessionId:'x'}});},()=>ride.dispose()]);
  expect(trace.compact[1]).toBe('Workout');
  expect(trace.detail[2]).not.toContain('Workout');
  const legacy = await exercise(owner,[({registry})=>{ride=registry.registerPlayerSession({player:{getState:()=> 'playing'},item:{contentId:'song',format:'audio'}});},()=>ride()],{status:403});
  expect(legacy.detail[1]).toContain('song');
});

it('groups visible shared matches once and retains both cards, filtering hidden references',()=>{
  const board = {...fixtures.activities['game.session'].valid,id:'board',contexts:[fixtures.contexts.sharedSession.valid]};
  const reader = {canView:e=>e.id==='board'};
  const frame = id=>readSnapshot(project(snapshot([board],id),reader,'detail'));
  const view = render(house(createFleetStore(),new Map(['a','b'].map(id=>[id,frame(id)])),[{id:'a'},{id:'b'}]));
  expect(view.getAllByText('Shared match')).toHaveLength(1);
  for (const id of ['a','b']) expect(view.getByTestId('fleet-card-'+id).textContent).toContain(board.payload.title);
  const other = {...board,id:'other'};
  expect(JSON.stringify(project(snapshot([other,board]),{canView:e=>e.id==='other'},'detail'))).not.toContain('match');
});

it('restarts detail after conflict, joins pages, and clears on subscription denial',async()=>{
  vi.useFakeTimers();
  const paths = [];
  const replies = [snapshot([studio]),409,snapshot([studio]),{...snapshot([studio]),cursor:'1'},snapshot([music]),403];
  vi.stubGlobal('fetch',async url=>{
    paths.push(new URL(url).search);
    const data = replies.shift();
    return {ok:typeof data==='object',status:typeof data==='number'?data:200,json:async()=>data};
  });
  function Reader(){
    const activities = useFleetActivities([{id:'tv'}],true);
    return activities.has('tv') ? <ActivityView snapshot={activities.get('tv')}/> : 'legacy';
  }
  const view = render(<Reader/>);
  await act(async()=>vi.advanceTimersByTimeAsync(150));
  expect(view.container.textContent).toContain('Studio');
  expect(view.container.querySelector('[data-session-id="music"]')).toBeTruthy();
  expect(paths[2]).toBe('?version=1');
  expect(paths[4]).toContain('revision=2&cursor=1');
  await act(async()=>vi.advanceTimersByTimeAsync(5000));
  expect(paths[5]).toContain('since=2');
  expect(view.container.textContent).toBe('legacy');
});

it('distinguishes idle and offline with age',()=>{
  const view = render(<ActivityView snapshot={snapshot([])}/>);
  expect(view.container.textContent).toBe('Idle');
  view.rerender(<ActivityView snapshot={{...snapshot([]),status:{reachable:false},lastContactAt:Date.now()-30000}}/>);
  expect(view.container.textContent).toContain('Offline · 30 s ago');
});

it('expires authorized measurements independently of audience names',async()=>{
  vi.useFakeTimers();
  const entry = {...workout,payload:{sessionId:'ride',participants:[{personId:'a',sampledAt:Date.now(),heartRateBpm:120}]}};
  const view = render(<ActivityView snapshot={readSnapshot(snapshot([entry]))}/>);
  expect(view.container.textContent).toContain('120 bpm');
  await act(async()=>vi.advanceTimersByTimeAsync(10001));
  expect(view.container.textContent).not.toContain('120 bpm');
  expect(view.container.textContent).toContain('Sam');
});

it('expires each rider from counts and rings while the next poll is pending',async()=>{
  vi.useFakeTimers();
  const frame = readSnapshot(snapshot([{...workout,payload:{sessionId:'ride',participants:[
    {personId:'a',sampledAt:Date.now()-4000,rings:3},
    {personId:'b',sampledAt:Date.now(),rings:0},
  ]}}]));
  const compact = render(<ActivityView snapshot={frame} compact/>).container;
  const detail = render(<ActivityView snapshot={frame}/>).container;
  expect(compact.textContent).toBe('Workout · 2 riders');
  expect(detail.textContent).toContain('3 rings');
  await act(async()=>vi.advanceTimersByTimeAsync(6000));
  expect(compact.textContent).toBe('Workout · 1 rider');
  expect(detail.textContent).not.toContain('3 rings');
  expect(detail.textContent).toContain('0 rings');
  await act(async()=>vi.advanceTimersByTimeAsync(4001));
  expect(compact.textContent).toBe('Workout · 0 riders');
  expect(detail.textContent).toContain('Workout · 0 riders');
  expect(detail.textContent).not.toContain('rings');
  expect(detail.textContent).toContain('Sam');
  expect(detail.textContent).toContain('Guest');
});

it('ignores undated measurements without disabling expiry for timed riders',async()=>{
  vi.useFakeTimers();
  const frame = {activities:[{...workout,payload:{sessionId:'ride',participants:[
    {personId:'a',rings:8},
    {personId:'b',sampledAt:Date.now(),heartRateBpm:125},
  ]}}]};
  const view = render(<ActivityView snapshot={frame}/>).container;
  expect(view.textContent).not.toContain('8 rings');
  expect(view.textContent).toContain('Workout · 1 rider');
  expect(view.textContent).toContain('125 bpm');
  await act(async()=>vi.advanceTimersByTimeAsync(10001));
  expect(view.textContent).toContain('Workout · 0 riders');
  expect(view.textContent).not.toContain('125 bpm');
  expect(view.textContent).toContain('Sam');
});

it('keeps a separately delivered phone item until an authoritative report, including filtered empty results',()=>{
  const store=createFleetStore();
  store.receive({deviceId:'tv',snapshot:music.payload});
  const card=frame=>house(store,new Map([['tv',frame]]));
  const view=render(card({...snapshot([]),revision:0}));
  expect(view.getByTestId('fleet-card-tv').textContent).toContain('song');
  view.rerender(card(readSnapshot({...snapshot([]),contactOnly:true})));
  expect(view.getByTestId('fleet-card-tv').textContent).toContain('song');
  const restricted=readSnapshot(project(snapshot([music]),{canView:()=>false},'detail'));
  view.rerender(card(restricted));
  expect(view.getByTestId('fleet-card-tv').textContent).not.toContain('song');
});

it('ages the contact indicator while a network read stalls',async()=>{
  vi.useFakeTimers();
  const view=render(<ActivityView snapshot={{...snapshot([]),lastContactAt:Date.now()}}/>);
  await act(async()=>vi.advanceTimersByTimeAsync(15000));
  expect(view.container.textContent).toContain('Out of date · 15 s ago');
  await act(async()=>vi.advanceTimersByTimeAsync(1000));
  expect(view.container.textContent).toContain('16 s ago');
});

function selectedAlias() {
  const store = createFleetStore();
  const selectedSessionId = 'selected';
  store.receive({deviceId:'browser:old1',snapshot:{state:'idle',sessionId:'other'}});
  store.receive({deviceId:'browser:new1',snapshot:{...music.payload,currentItem:{...music.payload.currentItem,title:'Current song'},state:'playing',sessionId:selectedSessionId}});
  const ackRouter = createAckRouter();
  let command, controller;
  getController.mockImplementation(id => controller ??= createRemoteSessionController({
    deviceId:id,fleetStore:store,ackRouter,randomUuid:()=>'pause-alias',
    http:async(path,body)=>{
      expect(path.split('/')[3]).toBe('browser:new1');
      command = {...body,path,sessionId:store.getEntry(path.split('/')[3])?.snapshot.sessionId};
      ackRouter.resolve({commandId:body.commandId,ok:true});
      return {ok:true};
    },
  }));
  return {store,selectedSessionId,get command(){return command;},destroy(){
    controller?.destroy();
    getController.mockReset();
  }};
}

it('clears activity on denial while independent playback remains controllable',async()=>{
  vi.useFakeTimers();
  const alias = selectedAlias();
  const {store,selectedSessionId} = alias;
  const devices = [{id:'tv',sourceId:'browser:new1',name:'Den',state:'playing'}];
  const reads = [];
  vi.stubGlobal('fetch',async url=>{
    reads.push(new URL(url));
    if (reads.length>2) return {ok:false,status:403};
    return {ok:true,status:200,json:async()=>snapshot([studio])};
  });
  let activities;
  function Reader(){
    activities = useFleetActivities(devices,true);
    return house(store,activities,devices);
  }
  try {
    const view = render(<Reader/>);
    await act(async()=>vi.advanceTimersByTimeAsync(0));
    expect(view.container.textContent).toContain('Studio');
    await act(async()=>vi.advanceTimersByTimeAsync(100));
    expect(reads[2].search).toContain('since=2');
    expect(activities.has('tv')).toBe(false);
    expect(view.container.textContent).not.toContain('Studio');
    expect(view.container.textContent).toContain('Current song');
    await act(async()=>{fireEvent.click(view.getByTestId('fleet-pause-tv'));});
    const {command} = alias;
    expect(command.action).toBe('pause');
    expect(command.sessionId).toBe(selectedSessionId);
    // Summary, detail, then the refused long poll. Playback remains
    // usable, but neither a command nor the old minute timer retries it.
    await act(async()=>vi.advanceTimersByTimeAsync(120000));
    expect(reads.map(url=>url.pathname)).toEqual(Array(3).fill('/api/v1/device/tv/activities'));
  } finally {
    alias.destroy();
  }
});

it('routes Pause and Play to the selected alias from the canonical card', async () => {
  const alias = selectedAlias();
  const {store,selectedSessionId} = alias;
  try {
    const view = render(house(store,new Map(),[{id:'browser:old1',sourceId:'browser:new1',name:'Den',state:'playing'}]));
    expect(view.getByTestId('fleet-card-browser:old1').textContent).toContain('song');
    await act(async()=>{fireEvent.click(view.getByTestId('fleet-pause-browser:old1'));});
    expect(alias.command.sessionId).toBe(selectedSessionId);
    fireEvent.click(view.getByTestId('fleet-play-browser:old1'));
    expect(view.getByTestId('fleet-play-input-browser:old1').placeholder).toBe('Play on Den…');
    expect(view.getByTestId('fleet-play-busy-browser:old1').textContent).toContain('Playing Current song — this will replace it');
    fireEvent.click(view.getByTestId('fleet-play-result-next'));
    expect(dispatchToTarget).toHaveBeenCalledWith(expect.objectContaining({targetIds:['browser:new1'],play:'next'}));
  } finally {
    alias.destroy();
  }
});

it('lists a slideshow by its name and photo, not also the file its player has up',()=>{
  const show = cases.find(c=>c.name.startsWith('a slideshow is worked by')).snapshot;
  const view = render(<ActivityView snapshot={{...readSnapshot(show),status:{},lastContactAt:Date.now()}}/>);
  expect(view.container.textContent).toBe('Summer · Photo 3 of 40');
});

it('lists an open document once, and still the sound of one that is read aloud',()=>{
  const {snapshot:open} = cases.find(c=>c.name.startsWith('every viewer describes a magazine'));
  const text = activities => render(<ActivityView snapshot={{...readSnapshot({...open,activities}),status:{},lastContactAt:Date.now()}}/>).container.textContent;
  expect(text(open.activities)).toBe('August 2010 · Pages 90–91 of 128 · KazirangaUp next · Lost Giants');
  const [doc,player] = open.activities;
  const sound = {...player,payload:{...player.payload,currentItem:{...player.payload.currentItem,duration:600}}};
  expect(text([doc,sound])).toContain('August 2010 · paused');
});
