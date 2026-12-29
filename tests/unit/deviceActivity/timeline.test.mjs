// @vitest-environment dayside-dom
import { it, expect } from 'vitest';
import { playbackTimeline } from '../../../__capabilities/playback/browser/timeline.mjs';
import { itemWindow, effectiveSession, toSourceSeconds, rendererSeek, playbackContexts } from '../../../shared/contracts/media/effectiveSession.mjs';
import { createIdleSessionSnapshot, validateSessionSnapshot } from '../../../shared/contracts/media/shapes.mjs';
import { buildDeviceStateBroadcast } from '../../../shared/contracts/media/envelopes.mjs';
import { createPlayerSessionBridge } from '../../../__capabilities/playback/browser/sessions/playerSessionBridge.js';
import { createSessionSource } from '../../../__capabilities/playback/browser/sessions/SessionSource.js';
import { DeviceSessionApiService } from '../../../__backend/src/3_applications/devices/services/DeviceSessionApiService.mjs';

const item = { contentId:'plex:1', format:'video', title:'The Story Goes On', duration:5138,
  description:'Concert synopsis', artist:'Artist', thumbnail:'art', showId:'plex:show',
  segment:{start:2665,end:2915}, queueItemId:'a' };
const raw = { ...createIdleSessionSnapshot({sessionId:'s',ownerId:'test'}), state:'playing',
  currentItem:item, position:2767, audience:{activity:'video',people:[{id:'guest',guest:true,role:'viewer'}]} };
const project = (position,start,end) => effectiveSession({...raw,position,currentItem:{...item,segment:{start,end}}});
const clock = s => [s.position,s.currentItem.duration,s.remainingSeconds];

it('agrees on recording, clip and rebased renderer coordinates', () => {
  const clip = playbackTimeline({...item, segment:itemWindow(item)})
  expect(clock(effectiveSession(raw))).toEqual([102,250,148])
  expect(clip.recordingTime(30)).toBe(2695)
  expect(rendererSeek(item,30)).toBe(2695)
  expect(rendererSeek({...item,contentTimeline:{rendererStartSeconds:0,contentStartSeconds:2665}},30)).toBe(30)
  const next = {...item,segment:{start:3000,end:3020}}
  expect(clock(effectiveSession({...raw,currentItem:next,position:3000}))).toEqual([0,20,20])
})

it('timeline contract', () => {
  const projected = effectiveSession(raw);
  const seek = seconds => toSourceSeconds(projected.currentItem,seconds);
  const next = project(2915,2915,3000).currentItem;
  const projectAgain = effectiveSession(JSON.parse(JSON.stringify(projected)));
  expect(clock(project(2767,2665,2915))).toEqual([102,250,148])
  expect(seek(30)).toBe(2695)
  expect(seek(999)).toBe(2915)
  expect(next.description).toBeUndefined()
  expect(projectAgain).toEqual(projected)
  expect(clock(project(2920,2665,2915))).toEqual([250,250,0]);
  expect(projected.currentItem.source).toMatchObject({positionSeconds:2767,durationSeconds:5138,description:'Concert synopsis',artist:'Artist',art:'art'});
  expect(validateSessionSnapshot(projected).errors).toEqual([]);
  expect(playbackContexts(projected).map(c=>c.schema)).toEqual(['source','segment','episode','audience']);
  expect(raw.position).toBe(2767);
});

it('keeps full works, chapter markers and invalid bounds on the recording clock', () => {
  for (const segment of [undefined,{start:1,end:1},{start:-1,end:2},{start:4,end:3},{start:0,end:5139},{start:NaN,end:4},{start:3,end:Infinity}]) {
    const full = effectiveSession({...raw,currentItem:{...item,chapter:item.segment,segment}});
    expect(clock(full)).toEqual([2767,5138,2371]);
    expect(full.currentItem.description).toBe(item.description);
  }
  const unknown = effectiveSession({...raw,state:'paused',currentItem:{...item,duration:null,segment:null},audience:null,filter:null});
  expect(unknown.remainingSeconds).toBeUndefined();
  expect(unknown.etaSeconds).toBeUndefined();
  expect(unknown.audience).toBeUndefined();
  expect(unknown.filter).toBeUndefined();
  const paused = effectiveSession({...raw,state:'paused',etaSeconds:12,
    filter:{contentId:item.contentId,level:'none',on:false},
    audience:{activity:'video',people:[{...raw.audience.people[0],name:'Hidden'}]}});
  expect(paused.etaSeconds).toBeUndefined();
  expect(paused.filter.on).toBe(false);
  expect(paused.audience.people[0].name).toBeUndefined();
  const legacy = buildDeviceStateBroadcast({snapshot:{...raw,
    audience:{...raw.audience,people:[{...raw.audience.people[0],name:'Hidden'}]}}}).snapshot;
  expect(legacy.audience.people).toEqual(raw.audience.people);
  expect(legacy.position).toBe(2767);
  const clip = effectiveSession({...raw,currentItem:{...item,duration:undefined}});
  expect(clip.currentItem.source.durationSeconds).toBeUndefined();
  expect(toSourceSeconds(clip.currentItem,30)).toBe(2695);
});

it('maps renderer origins once across capture, broadcast, read and handoff', () => {
  const meta = {...item,contentTimeline:{rendererStartSeconds:10,contentStartSeconds:2665,expectedEndSeconds:5138}};
  const handle = {getNowPlaying:()=>({item:meta}),getCurrentTime:()=>112,getOwnerState:()=>'playing',
    getQueueSnapshot:()=>({items:[meta],currentIndex:0})};
  const bridge = createPlayerSessionBridge({registry:{registerPlayerSession(){}},getPlayerHandle:()=>handle});
  const source = createSessionSource({...bridge,ownerId:'screen'});
  const snapshot = source.capture().snapshot;
  const published = buildDeviceStateBroadcast({deviceId:'screen',snapshot}).snapshot;
  expect(published).toMatchObject({position:2767,currentItem:{duration:5138}});
  expect(clock(effectiveSession(published))).toEqual([102,250,148]);
  expect(source.capture().snapshot.position).toBe(2767);
  for (const input of [snapshot,published,effectiveSession(snapshot)]) {
    const service = new DeviceSessionApiService({sessionControl:{getSnapshot:()=>({snapshot:input})}});
    const legacy = service.snapshot('screen').snapshot;
    expect(legacy).toMatchObject({position:2767,currentItem:{duration:5138}});
    expect(clock(effectiveSession(legacy))).toEqual([102,250,148]);
  }
  expect(rendererSeek(meta,30)).toBe(40);
  expect(rendererSeek(meta,-999,112)).toBe(10);
  expect(rendererSeek(meta,999,112)).toBe(260);
});

it('uses occurrence metadata and execution order through breaks, repeat and stop', () => {
  const b = {...item,queueItemId:'b',title:'Next',segment:{start:2915,end:3000,description:'Track'}};
  const ad = {contentId:'ad',queueItemId:'break',queueRole:'break',priority:'upNext'};
  const queue = {items:[item,b,ad],currentIndex:0,executionOrder:['a','break','b'],upNextCount:1};
  const session = {...raw,queue,config:{...raw.config,shuffle:true}};
  expect(effectiveSession(session)).toMatchObject({upNext:{contentId:'ad'},nextFeatured:{title:'Next'}});
  expect(effectiveSession({...raw,queue:{...queue,executionOrder:undefined}}).upNext.contentId).toBe('ad');
  expect(effectiveSession({...session,controls:{stopAfterCurrent:true}}).upNext).toBeUndefined();
  expect(effectiveSession({...session,config:{repeat:'one'}}).upNext.queueItemId).toBe('a');
  expect(effectiveSession({...session,config:{repeat:'all'},queue:{...queue,currentIndex:1,executionOrder:['b']},currentItem:b}).upNext.queueItemId).toBe('a');
  const next = effectiveSession({...session,currentItem:b,position:2915,queue:{...queue,currentIndex:1,executionOrder:['b']}});
  expect(clock(next)).toEqual([0,85,85]);
  expect(next.currentItem.description).toBe('Track');
});

it('carries the recording through the catalog and queue and isolates adjacent visits', async () => {
  const { QueryAdapter } = await import('../../../__capabilities/content-catalog/server/adapters/providers/query/QueryAdapter.mjs');
  const { toQueueItem } = await import('../../../__capabilities/playback/server/api/queue.mjs');
  const { validate } = await import('../../../shared/contracts/device-activity/registry.mjs');
  const query = new QueryAdapter({
    savedQueryService:{getQuery:()=>({items:[{source:'surround-segments'}]})},
    registry:{resolve:()=>({adapter:{getItem:()=>({...item,id:item.contentId,title:'Concert',mediaType:'video'})}})},
    surroundSegments:{read:()=>[{contentId:item.contentId,segments:[
      {n:1,name:item.title,start:2665,end:2915,description:'Track synopsis'},
      {n:2,name:'Encore',start:30,end:90},
    ]}]},
    random:()=>0.99,
  });
  const items = (await query.resolvePlayables('query:concert')).map(toQueueItem)
    .map((entry,i)=>({...entry,queueItemId:String(i)}));
  let currentIndex = 0;
  const handle = {getNowPlaying:()=>({item:items[0]}),getContentTime:()=>2767,getOwnerState:()=>'playing',
    getQueueSnapshot:()=>({items,currentIndex})};
  const bridge = createPlayerSessionBridge({registry:{registerPlayerSession(){}},getPlayerHandle:()=>handle});
  const source = createSessionSource({...bridge,ownerId:'screen'});
  const session = effectiveSession({...source.getSnapshot(),audience:raw.audience});
  expect(session.currentItem).toMatchObject({title:item.title,description:'Track synopsis',
    source:{title:'Concert',description:item.description,contentId:item.contentId}});
  expect(validate({id:'track',schema:'media.playback',version:1,label:'Track',primary:true,
    payload:session,contexts:playbackContexts(session)})).toBe(true);
  currentIndex = 1;
  const next = effectiveSession(source.getSnapshot());
  expect(next.currentItem.title).toBe('Encore');
  expect(next.currentItem.description).toBeUndefined();
  expect(next.position).toBe(0);
});

it('reads legacy snapshots with bounds only on the matching queue occurrence', () => {
  const currentItem = {...item,segment:undefined};
  const queue = {items:[item],currentIndex:0,upNextCount:0};
  expect(clock(effectiveSession({...raw,currentItem,queue}))).toEqual([102,250,148]);
  expect(effectiveSession({...raw,currentItem:{...currentItem,queueItemId:'different'},queue}).position).toBe(2767);
});

it('restores source coordinates for a move from an extrapolated fleet snapshot exactly once', async () => {
  const { createMoveRequest } = await import('../../../__app_modules/media/media-library/browser/cast/movePlayback.js');
  const move = snapshot => createMoveRequest({operationId:'m',destinationId:'screen',snapshot}).snapshot;
  const published = effectiveSession({...raw,meta:{...raw.meta,playbackOwner:{ownerInstanceId:'screen',playbackRevision:1}}});
  const moved = move({...published,position:104});
  expect(moved.position).toBe(2769);
  expect(moved.currentItem.duration).toBe(5138);
  expect(move(moved)).toEqual(moved);
  expect(clock(effectiveSession(moved))).toEqual([104,250,146]);
});

it.each([0,2665])('routes recording seeks through Player with recording offset %i', async origin => {
  const React = await import('react');
  const { render, act, waitFor } = await import('@testing-library/react/pure');
  const { default: Player } = await import('../../../__capabilities/playback/browser/player/Player.jsx');
  const { getPlayerQueueOpRegistry } = await import('../../../__capabilities/playback/browser/player/lib/queueOpRegistry.js');
  const ref = React.createRef();
  const contentTimeline = {rendererStartSeconds:0,contentStartSeconds:origin,expectedEndSeconds:5138};
  const mounted = render(React.createElement(Player,{ref,play:{...item,contentTimeline,mediaType:'video',mediaUrl:'/stream'},clear:()=>{}}));
  try {
    await waitFor(()=>expect(ref.current?.getMediaElement()).toBeTruthy());
    const el = ref.current.getMediaElement();
    const dispatch = (op,value) => act(()=>{getPlayerQueueOpRegistry().dispatch({op,value,commandId:'seek'});});
    dispatch('seek-abs',2695);
    expect(el.currentTime).toBe(2695-origin);
    dispatch('seek-rel',10);
    expect(el.currentTime).toBe(2705-origin);
    dispatch('seek-rel',999);
    expect(el.currentTime).toBe(2915-origin);
    dispatch('seek-rel',-999);
    expect(el.currentTime).toBe(2665-origin);
    act(()=>ref.current.seek(2695));
    expect(el.currentTime).toBe(2695-origin);
  } finally {
    mounted.unmount();
  }
});

it('requires positive evidence for a new clip or a return to a full work', () => {
  let mounted = item;
  let entry = {...item,queueItemId:'b',title:'Second',segment:{start:2600,end:2850}};
  const handle = {getNowPlaying:()=>({item:mounted}),getContentTime:()=>2767,getMountedContentId:()=>item.contentId,
    getQueueSnapshot:()=>({items:[item,entry],currentIndex:1})};
  const bridge = createPlayerSessionBridge({registry:{registerPlayerSession(){}},getPlayerHandle:()=>handle});
  const capture = () => bridge.queueController.capture('s');
  for (mounted of [null,{contentId:item.contentId},item]) {
    expect(capture().position).toBe(0);
    expect(capture().currentItem.title).toBe('Second');
  }
  mounted = {...entry,queueItemId:undefined};
  expect(capture().position).toBe(2767);
  entry = {...entry,segment:undefined,title:'Full concert',queueItemId:'full'};
  expect(capture().position).toBe(0);
  expect(capture().currentItem.segment).toBeUndefined();
  expect(capture().currentItem.title).toBe('Full concert');
  mounted = entry;
  expect(capture().position).toBe(2767);
});

it('uses a timeline-only window on midpoint click before another durationchange', async () => {
  const { renderHook, act } = await import('@testing-library/react/pure');
  const { useCommonMediaController } = await import('../../../__capabilities/playback/browser/player/hooks/useCommonMediaController.js');
  const el = document.createElement('video');
  Object.defineProperty(el,'duration',{value:5138});
  const meta = {assetId:item.contentId,mediaType:'video',duration:5138};
  const view = renderHook(info=>{
    const api = useCommonMediaController({meta:info,isVideo:true});
    api.containerRef.current = el;
    return api;
  },{initialProps:meta});
  try {
    act(()=>el.dispatchEvent(new Event('durationchange')));
    view.rerender({...meta,contentTimeline:{clipStartSeconds:2665,clipEndSeconds:2915,
      contentStartSeconds:2665,rendererStartSeconds:10,expectedEndSeconds:5138}});
    act(()=>view.result.current.handleProgressClick({clientX:50,currentTarget:{getBoundingClientRect:()=>({left:0,width:100})}}));
    expect(el.currentTime).toBe(135);
  } finally { view.unmount(); }
});

it('carries the station break classification through real queue presentation and visit order', async () => {
  const { sequenceQueue } = await import('../../../__capabilities/content-catalog/server/domain/utils/stationSequence.mjs');
  const { toQueueItem } = await import('../../../__capabilities/playback/server/api/queue.mjs');
  const full = {id:'plex:full',title:'Full work',duration:500};
  const ad = {id:'plex:ad',title:'Break',segment:{start:0,end:30},duration:300};
  const station = await sequenceQueue({items:[{...item,id:item.contentId},full],
    sequence:{head:0,idents:{every:[1,1],pool:[ad.id]}},orderRest:async songs=>songs,
    resolveIds:async()=>new Map([[ad.id,ad]]),random:()=>0});
  const visits = station.items.map(toQueueItem).map(entry=>({...entry,queueItemId:entry.id}));
  const queue = {items:[visits[0],visits[2],visits[1]],currentIndex:0,executionOrder:visits.map(v=>v.id)};
  expect(effectiveSession({...raw,queue})).toMatchObject({upNext:{title:'Break'},nextFeatured:{title:'Full work'}});
});

it('distinguishes videoRules display duration from known recording bounds', () => {
  const video = {...item, source:'immich',contentId:'immich:video',duration:300,
    segment:{start:4000,end:4300,index:0,total:2}};
  const capture = currentItem => effectiveSession({...raw,currentItem,position:4150});
  const legacy = capture(video);
  expect(clock(legacy)).toEqual([150,300,150]);
  expect(legacy.currentItem.source.durationSeconds).toBeUndefined();
  expect(toSourceSeconds(legacy.currentItem,30)).toBe(4030);
  const recording = capture({...video,clipSource:{contentId:'immich:original',duration:5000}});
  expect(recording.currentItem.source.durationSeconds).toBe(5000);
  expect(capture({...video,clipSource:{contentId:'immich:original',duration:4200}}).position).toBe(4150);
  expect(capture({...video,contentTimeline:{expectedEndSeconds:4200}}).position).toBe(4150);
  expect(capture({...video,segment:{start:4000,end:4300}}).position).toBe(4150);
});
