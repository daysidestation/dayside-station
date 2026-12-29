// @vitest-environment dayside-dom
import React from 'react';
import {it,expect,vi} from 'vitest';
import {exercise} from './roundTrip.jsx';
import {DeviceStatePublisher,RouteActivity} from '../../../__capabilities/screen-host/browser/publishers/DeviceStatePublisher.jsx';
import {createPlayerSessionBridge} from '../../../__capabilities/playback/browser/sessions/playerSessionBridge.js';
import {AudioLayer} from '../../../__capabilities/playback/browser/player/components/AudioLayer.jsx';
import {MusicBehindLayer} from '../../../__capabilities/playback/browser/player/components/MusicBehindLayer.jsx';
import {MusicBehindHost} from '../../../__app_modules/media/media-library/browser/session/MusicBehindHost.jsx';
import {getLocalPlayerFeatures} from '../../../__app_modules/media/media-library/browser/session/localPlayerFeatures.js';
import {LocalSessionContext} from '../../../__app_modules/media/media-library/browser/session/LocalSessionContext.js';
import {createLocalSessionController} from '../../../__app_modules/media/media-library/browser/session/LocalSessionController.js';
import {keepsScreen} from '../../../shared/contracts/device-activity/moving.mjs';
import {render,act} from '@testing-library/react';
import {ImageFrame} from '../../../__capabilities/playback/browser/player/renderers/ImageFrame.jsx';
import {TitleCardRenderer} from '../../../__capabilities/playback/browser/player/renderers/TitleCardRenderer.jsx';

vi.mock('../../../frontend/src/lib/api.mjs',async original=>({
  ...await original(),
  DaysideAPI:async path=>String(path).includes('birthday') ? {
    items:[{...items[0],relations:{source:{id:'album:other',title:'Other Album'}}},...items.slice(1)],
    audio:{contentId:'album',mode:'hidden',behavior:'duck'},
  } : {items:tracks},
}));
vi.mock('../../../__capabilities/playback/browser/player/Player.jsx',()=>({default:React.forwardRef((props,ref)=><Audio {...props} ref={ref}/>)}));

const items = [
  {format:'titlecard',titlecard:{},duration:5,title:'Welcome'},
  {format:'image',duration:5,title:'Beach',thumbnail:'beach.jpg',metadata:{capturedAt:'2020-01-01',people:['Secret']}},
  {format:'image',duration:5,title:'Waves'},
  {format:'video',duration:90,segment:{start:10,end:25},title:'Swim'},
  {format:'titlecard',titlecard:{},duration:3600,title:'Goodnight'},
].map((item,i)=>({...item,queueItemId:'q'+i,contentId:'slide:'+i,priority:'queue'}));
const tracks = ['First','Second'].map(title=>({title,format:'audio',duration:120,queueItemId:title,priority:'queue',contentId:'song:'+title}));
let track;
const Audio = React.forwardRef(function Audio({volume=1},ref){
  const node = React.useRef();
  React.useLayoutEffect(()=>{node.current.volume=volume;});
  React.useImperativeHandle(ref,()=>({
    getPlayerInstanceId:()=> 'music-player',getNowPlaying:()=>({item:tracks[track]}),
    getMediaElement:()=>node.current,getCurrentTime:()=>node.current.currentTime,
    getQueueSnapshot:()=>({items:tracks,currentIndex:track}),getOwnerState:()=> 'playing',
  }));
  return <audio ref={node}/>;
});
function screen(index,mode){
  return <><DeviceStatePublisher deviceId="tv" appId="screen"/>
    {mode==='query' && <AudioLayer ownerId="visual-player" Player={Audio} behavior="duck" contentId="album" currentItemMediaType={items[index].format}/>}
    {mode==='behind' && <MusicBehindLayer contentId="album"/>}</>;
}
const role=(frame,name)=>frame.activities.find(e=>e.contexts?.some(c=>c.schema==='sharedSession' && c.payload.role===name));
async function runShow(mode,reader){
  track=0;
  let index=0,bridge;
  const handle={
    advance:vi.fn(),getPlayerInstanceId:()=> 'visual-player',getNowPlaying:()=>({item:items[index],queueSource:{id:'query:birthday',title:'Birthday'}}),
    getQueueSnapshot:()=>({items,currentIndex:index}),getCurrentTime:()=>index===3?13:1,getOwnerState:()=> 'playing',
  };
  const advance=({view})=>{view.rerender(screen(++index,mode));};
  const settle=()=>vi.advanceTimersByTimeAsync(5000);
  return exercise(screen(index,mode),[
    ({registry})=>{bridge=createPlayerSessionBridge({registry,getPlayerHandle:()=>handle,pollMs:50});bridge.start();},
    advance,settle,advance,settle,
    ({view})=>{track++;const el=view.container.querySelector('audio');if(el){el.currentTime=7;el.dispatchEvent(new Event('playing'));}},
    settle,advance,settle,advance,settle,()=>bridge.stop(),
  ],{reader:reader??{canView:()=>true,canViewItem:()=>true,fullQueue:true,canControl:()=>true}});
}
it('slideshow contract',async()=>{
  const trace=await runShow('query');
  const [,card,,photo,,second,,changed,,video,,closing,exit]=trace.frames;
  const run=card.activities.find(e=>e.schema==='media.slideshow')?.id;
  const primaryIds=[photo,video,closing].map(f=>f.activities.find(e=>e.primary)?.id);
  expect(primaryIds).toEqual([run,run,run])
  const durations=[photo,video,closing].map(f=>role(f,'visual').payload.currentItem.duration);
  expect(durations).toEqual([5,15,3600])
  const song=role(photo,'soundtrack'),songDuringPhotoAdvance=role(second,'soundtrack');
  const visual=role(second,'visual'),visualDuringSongAdvance=role(changed,'visual');
  expect(songDuringPhotoAdvance.id).toBe(song.id)
  expect(visualDuringSongAdvance.id).toBe(visual.id)
  const afterExit={children:exit.activities.filter(e=>e.parentId===run)};
  expect(afterExit.children).toEqual([])
  expect(exit.activities.map(e=>e.schema)).toEqual(['app.running']);
  expect(trace.liveIds).toEqual(trace.reconnectedIds);
  expect(trace.playingCounts[3]).toBe(1);
  expect(trace.compact[9]).toContain('Birthday');
  expect(trace.detail[7]).toContain('Second');
  expect(card.activities[0].payload.phase).toBe('card');
  expect(photo.activities[0].payload).toMatchObject({queryId:'query:birthday',ordinal:2,count:5,photoCount:2,photoOrdinal:1});
  expect(closing.activities[0].payload.etaSeconds).toBeUndefined();
  // One progress: which photo, and how fast they turn. A card or a clip between them keeps the place.
  const at=f=>f.activities[0].progress;
  expect(at(photo)).toEqual([{key:'photos',kind:'sequence',unit:'items',direction:'up',noun:'photo',current:1,total:2,rate:0.2,advancing:true,contentId:'query:birthday'}]);
  expect(at(second)[0]).toMatchObject({current:2,total:2});
  expect(at(video)[0]).toMatchObject({current:2,total:2,advancing:false});
  expect(card.activities[0].progress).toBeUndefined();
  expect(keepsScreen(photo.activities)).toBe(false);
  expect(JSON.stringify(photo)).not.toContain('Secret');
  expect(role(photo,'visual').payload).toMatchObject({currentItem:{capturedAt:'2020-01-01',thumbnail:'beach.jpg',queueItemId:'q1'},upNext:{title:'Waves'}});
  expect(role(video,'visual').payload.position).toBe(3);
  expect(role(video,'visual').contexts.find(c=>c.schema==='segment')?.payload).toMatchObject({startSeconds:10,endSeconds:25});
  expect(song.parentId).toBe(run);
  expect(visual.parentId).toBe(run);
  expect(visual.payload.sessionId).toBe(trace.legacy.find(s=>s.currentItem)?.sessionId);
  expect(song.payload.upNext.title).toBe('Second');
  expect(visualDuringSongAdvance.payload.currentItem.queueItemId).toBe(visual.payload.currentItem.queueItemId);
  expect(songDuringPhotoAdvance.payload.currentItem.title).toBe('First');
  expect(role(changed,'soundtrack').payload.position).toBe(7);
  expect(role(video,'soundtrack').payload).toMatchObject({state:'playing',hiddenControls:true,volumePercent:15,ducked:true});
  expect(role(closing,'soundtrack').payload).toMatchObject({volumePercent:100,ducked:false});
  expect(visual.contexts.find(c=>c.schema==='controlTarget')?.payload).toMatchObject({activityId:visual.id,actions:expect.arrayContaining(['skipNext','skipPrev'])});
  expect(song.contexts.some(c=>c.schema==='controlTarget')).toBe(false);
  expect(song.contexts.some(c=>c.schema==='outputs')).toBe(true);
});
it.each(['silent','behind'])('reports %s playback',async mode=>{
  const trace=await runShow(mode);
  expect(trace.compact[3]).toContain('Birthday');
  const music = role(trace.frames[3],'soundtrack');
  expect(Boolean(music)).toBe(mode==='behind');
  if (music) expect(role(trace.frames[3],'visual').contexts).toContainEqual({
    schema:'controlTarget',version:1,payload:{activityId:music.id,deviceId:'tv',actions:['music-behind']},
  });
});


it('reports LibraryApp music only while the actual local feature is active',async()=>{
  const local=createLocalSessionController({clientId:'slideshow'});
  track=0;
  const owner=<RouteActivity deviceId="tv" appId="media" local={local}>
    <LocalSessionContext.Provider value={{controller:local}}><MusicBehindHost/></LocalSessionContext.Provider>
  </RouteActivity>;
  const features=getLocalPlayerFeatures();
  const trace=await exercise(owner,[
    ()=>{
      for (const item of items.slice(1,3)) local.queue.add({...item,containerTitle:'Holiday',containerContentId:'photos:holiday'});
      local.transport.play();
      local.onPlayerStateChange('playing','slide:1');
    },
    async()=>{expect(await features.musicBehind('start',{contentId:'album'})).toMatchObject({ok:true});},
    ()=>vi.advanceTimersByTimeAsync(5000),
    ()=>features.musicBehind('stop'),
  ]);
  local.disposeRecovery();
  expect(trace.compact[3]).toContain('Holiday');
  expect(trace.detail[3]).toContain('First');
  expect(trace.detail[4]).not.toContain('First');
  expect(trace.legacy).toEqual([]);
});

it('removes sequence counts and actions for restricted readers',async()=>{
  const trace=await runShow('query',{canView:()=>true,canViewItem:item=>item.contentId!=='slide:2'});
  const photo=trace.frames[3];
  expect(photo.activities[0].payload.count).toBeUndefined();
  expect(photo.activities[0].progress ?? []).toEqual([]);
  expect(role(photo,'visual').payload.upNext).toBeUndefined();
  expect(JSON.stringify(photo)).not.toContain('controlTarget');
});

vi.mock('../../../__capabilities/playback/browser/player/components/SinglePlayer.jsx',()=>({
  SinglePlayer({onRegisterMediaAccess}){
    const el=React.useRef();
    React.useEffect(()=>{onRegisterMediaAccess?.({getMediaEl:()=>el.current});},[onRegisterMediaAccess]);
    return <audio ref={el}/>;
  },
}));
it('follows the mounted query Player and its own nested Player across a real advance',async()=>{
  const {default:Player}=await vi.importActual('../../../__capabilities/playback/browser/player/Player.jsx');
  const ref=React.createRef();
  let bridge;
  const trace=await exercise(<><DeviceStatePublisher deviceId="tv" appId="screen"/>
    <Player ref={ref} queue={{contentId:'query:birthday',title:'Birthday'}}/></>,[
    ({registry})=>{bridge=createPlayerSessionBridge({registry,getPlayerHandle:()=>ref.current,pollMs:50});bridge.start();},
    ()=>vi.advanceTimersByTimeAsync(5000),
    ()=>{ref.current.advance(1);},
    ()=>vi.advanceTimersByTimeAsync(5000),
    ()=>bridge.stop(),
  ]);
  expect(trace.frames[2].activities[0].payload).toMatchObject({queryId:'query:birthday',title:'Birthday'});
  expect(trace.compact[2]).toContain('Birthday');
  expect(role(trace.frames[2],'visual').payload.currentItem.title).toBe('Welcome');
  expect(role(trace.frames[4],'visual').payload.currentItem.title).toBe('Beach');
  const song=role(trace.frames[2],'soundtrack');
  expect(song.payload.currentItem.format).toBe('audio');
  expect(role(trace.frames[4],'soundtrack').payload.currentItem.contentId).toBe(song.payload.currentItem.contentId);
});


it('reads image and terminal card timers, including actual pause and resume',()=>{
  vi.useFakeTimers();
  let access;
  const bridge={onRegisterMediaAccess:a=>{access=a;}};
  const advance=vi.fn();
  const view=render(<ImageFrame media={{id:'photo',mediaUrl:'/photo.png',slideshow:{duration:5,effect:'none'}}}
    resilienceBridge={bridge} advance={advance}/>);
  try {
    act(()=>view.container.querySelector('img[src="/photo.png"]').dispatchEvent(new Event('load')));
    act(()=>vi.advanceTimersByTime(1000));
    access.getMediaEl().pause();
    act(()=>vi.advanceTimersByTime(1000));
    expect(access.getSlideClock()).toMatchObject({contentId:'photo',position:1,state:'paused'});
    access.getMediaEl().play();
    act(()=>vi.advanceTimersByTime(1000));
    expect(access.getSlideClock().position).toBe(2);
    view.rerender(<TitleCardRenderer media={{id:'close',slideshow:{duration:3600}}} advance={advance} resilienceBridge={bridge}/>);
    act(()=>vi.advanceTimersByTime(123000));
    expect(access.getSlideClock()).toMatchObject({contentId:'close',position:123,state:'playing'});
    expect(advance).not.toHaveBeenCalled();
  } finally {view.unmount();vi.useRealTimers();}
});

it('keeps a mounted run on reorder and removal, then retires it on another query launch',async()=>{
  const {default:Player}=await vi.importActual('../../../__capabilities/playback/browser/player/Player.jsx');
  const ref=React.createRef();
  const screenFor=id=><><DeviceStatePublisher deviceId="tv" appId="screen"/>
    <Player ref={ref} queue={{contentId:id,title:'Birthday'}}/></>;
  let bridge;
  const settle=()=>vi.advanceTimersByTimeAsync(5000);
  const edit=transform=>{
    const queue=ref.current.getQueueSnapshot();
    const current=queue.items[queue.currentIndex];
    queue.items=transform(queue.items);
    queue.currentIndex=queue.items.indexOf(current);
    ref.current.applyQueueSnapshot(queue);
  };
  const trace=await exercise(screenFor('query:birthday'),[
    ({registry})=>{bridge=createPlayerSessionBridge({registry,getPlayerHandle:()=>ref.current,pollMs:50});bridge.start();},
    ()=>{ref.current.advance(1);},settle,
    ()=>edit(([first,second,third,...rest])=>[third,second,first,...rest]),settle,
    ()=>edit(rows=>rows.slice(1)),settle,
    ({view})=>view.rerender(screenFor('query:birthday-next')),settle,
    ()=>bridge.stop(),
  ]);
  const [start,reordered,removed,replaced]=[3,5,7,9].map(i=>trace.frames[i].activities[0].payload);
  expect(reordered.runId).toBe(start.runId);
  expect(removed.runId).toBe(start.runId);
  expect(replaced.queryId).toBe('query:birthday-next');
  expect(replaced.runId).not.toBe(start.runId);
});

it('retains the local launch across edits and renews it on replay of the same album',async()=>{
  const local=createLocalSessionController({clientId:'local-edit'});
  const launch=()=>{
    local.queue.playNow({...items[1],containerTitle:'Holiday',containerContentId:'photos:holiday'},{clearRest:true});
    local.queue.add(items[2]);
    local.queue.add({...items[2],contentId:'another',queueItemId:'q9'});
    local.onPlayerStateChange('playing','slide:1');
  };
  const trace=await exercise(<RouteActivity deviceId="tv" appId="media" local={local}/>,[
    launch,()=>local.queue.reorder({items:['q2','q1','q9']}),()=>local.queue.remove('q2'),
    ()=>local.queue.remove('q1'),launch,
  ]);
  local.disposeRecovery();
  const [start,reordered,removed,last,replayed]=trace.frames.slice(1).map(frame=>frame.activities[0].payload);
  expect(start.queryId).toBe('photos:holiday');
  expect(reordered).toMatchObject({runId:start.runId,queryId:start.queryId,title:'Holiday'});
  expect(removed.runId).toBe(start.runId);
  expect(last.runId).toBe(start.runId);
  expect(replayed.runId).not.toBe(start.runId);
});

it.each(['single','album image','mixed'])('keeps %s playback primary when music behind starts and stops',async kind=>{
  const local=createLocalSessionController({clientId:'picture'});
  track=0;
  const features=getLocalPlayerFeatures();
  const owner=<RouteActivity deviceId="tv" appId="media" local={local}>
    <LocalSessionContext.Provider value={{controller:local}}><MusicBehindHost/></LocalSessionContext.Provider>
  </RouteActivity>;
  const trace=await exercise(owner,[
    ()=>{
      local.queue.add({...items[1],...(kind==='album image' && {containerContentId:'album:other'})});
      if (kind==='mixed') local.queue.add(tracks[0]);
      local.transport.play();
      local.onPlayerStateChange('playing','slide:1');
    },
    async()=>{expect(await features.musicBehind('start',{contentId:'album'})).toMatchObject({ok:true});},
    ()=>vi.advanceTimersByTimeAsync(5000),
    async()=>{expect(await features.musicBehind('stop')).toMatchObject({ok:true});},
  ]);
  local.disposeRecovery();
  expect(trace.primary.slice(1)).toEqual(Array(4).fill('slide:1'));
  for(const frame of trace.frames) expect(frame.activities.some(e=>e.schema==='media.slideshow')).toBe(false);
});
