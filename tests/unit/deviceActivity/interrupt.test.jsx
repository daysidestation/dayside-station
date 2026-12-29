// @vitest-environment dayside-dom
import React from 'react';
import { it, expect, vi } from 'vitest';
import { exercise } from './roundTrip.jsx';
import { DeviceStatePublisher, useDeviceActivity } from '../../../__capabilities/screen-host/browser/publishers.mjs';
import { resolveReturn } from '../../../shared/contracts/device-activity/merge.mjs';
import CameraOverlay from '../../../__app_modules/household/camera/browser/CameraOverlay.jsx';
import { useCallActivity } from '../../../__app_modules/household/homeline/browser/call/useCallController.js';
import { callReducer, initialCallState } from '../../../__app_modules/household/homeline/browser/call/callMachine.js';
import { TVMenu, KeypadMenu } from '../../../__app_modules/media/media-library/browser/menu/Menu.jsx';
import { DeviceStartStatusService } from '../../../__backend/src/3_applications/devices/services/DeviceStartStatusService.mjs';
import { ActivityPublisher } from '../../../__backend/src/3_applications/devices/services/ActivityPublisher.mjs';
import { GarageSpeakerHealthService } from '../../../__app_modules/wellness/fitness/server/application/services/GarageSpeakerHealthService.mjs';
import { PianoBridgeHealthProbeAdapter } from '../../../__app_modules/learning/piano/server/adapters/bridge/PianoBridgeHealthProbeAdapter.mjs';
import CameraFeed from '../../../__app_modules/household/camera/browser/CameraFeed.jsx';
import Webcam from '../../../frontend/src/modules/AppContainer/Apps/Webcam/Webcam.jsx';
import { MenuNavigationProvider } from '../../../__capabilities/screen-host/browser/menu-context.mjs';
import { ScreenOverlayProvider } from '../../../__capabilities/screen-host/browser/overlays.mjs';
import MenuWidget from '../../../frontend/src/composition/screens/widgets/MenuWidget.jsx';
import { MemoryRouter } from 'react-router-dom';
import GameGate from '../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Games/GameGate.jsx';
import PianoMenu from '../../../__app_modules/learning/piano/browser/PianoKiosk/PianoMenu.jsx';
import { createScreenPlayerFeatures } from '../../../__capabilities/screen-host/browser/session/screenPlayerFeatures.js';
import { ScreenBriefSurface } from '../../../frontend/src/composition/screens/session/ScreenPlayerFeaturesHost.jsx';
import { registerActivity } from '../../../__capabilities/screen-host/browser/publishers.mjs';
import { useMenuNavigationContext } from '../../../__capabilities/screen-host/browser/menu-navigation.mjs';

vi.mock('../../../__app_modules/household/camera/browser/CameraRenderer.jsx',()=>({default:()=>null,CameraView:()=>null}));
const screen = children => <><DeviceStatePublisher deviceId="tv"/>{children}</>;
function Programme({id}) {
  useDeviceActivity({id,schema:'app.running',foreground:true,payload:{appId:'movie'}});
  return null;
}
it('interrupt contract',async()=>{
  const movie = {id:'movie'};
  const closeTime = Date.now()+30000;
  const owner = id => screen(<><Programme id={id}/><CameraOverlay cameraId="door" deadline={closeTime}/></>);
  const trace = await exercise(screen(<Programme id={movie.id}/>),[
    ({view})=>view.rerender(owner(movie.id)),
    ({view})=>view.rerender(owner('replacement')),
    ({view})=>view.rerender(screen(<Programme id="replacement"/>)),
  ]);
  const cameraEntry=trace.frames[1].activities.find(e=>e.schema==='camera.live');
  const camera=cameraEntry.payload;
  expect(camera.duration).toBeUndefined();
  expect(camera.deadline).toBe(closeTime);
  const call={id:'call',links:[{kind:'interrupts',deviceId:'tv',activityId:cameraEntry.id}]};
  const nested={returnId:resolveReturn([...trace.frames[1].activities,call],call.id)};
  expect(nested.returnId).toBe(movie.id)
  const remoteTrace=await exercise(screen(<RemoteCall id={call.id}/>),[]);
  const missingRemote={localIds:remoteTrace.frames[0].activities.map(e=>e.id)};
  expect(missingRemote.localIds).toEqual([call.id])
  expect(remoteTrace.frames[0].activities[0].links).toEqual([]);
  const afterReplacement={returnId:resolveReturn(trace.frames[2].activities,cameraEntry.id)};
  expect(afterReplacement.returnId).toBeNull();
  expect(trace.primary.at(-1)).toBe('movie');
  expect(trace.frames.at(-1).activities.map(e=>e.id)).toEqual(['replacement']);
});


function Call({state}) { useCallActivity(state); return null; }
it('reports call machine transitions and safe media availability',async()=>{
  let state = callReducer(initialCallState,{type:'BOOT_READY'});
  const trace=await exercise(screen(<Call state={state}/>),[
    {type:'START',attemptId:'private'},{type:'RESERVED',session:{callId:'private'}},
    {type:'TV_READY'},{type:'ANSWERED'},{type:'MEDIA_HEALTH',audio:true,video:true},
    {type:'MEDIA_HEALTH',audio:true},{type:'ICE_INTERRUPTED'},{type:'CANCEL'},{type:'ENDED'},
  ].map(event=>({view})=>{
    state=callReducer(state,event);
    view.rerender(screen(<Call state={state}/>));
  }));
  const rows=trace.frames.map(f=>f.activities[0]?.payload);
  expect(rows.map(p=>p?.phase)).toEqual([undefined,'ringing','ringing','negotiating','negotiating',
    'connected','degraded','reconnecting','ended',undefined]);
  expect(rows[6]).toEqual({phase:'degraded',video:false,audio:true});
  expect(rows[7].audio).toBeUndefined();
  expect(JSON.stringify(trace.wire)).not.toContain('private');
  expect(trace.detail[5]).toContain('connected');
});

it('observes browsing and browser identity through replay',async()=>{
  const trace=await exercise(screen(<TVMenu list={{id:'films',items:[]}} depth={1}/>),[
    ({view})=>view.rerender(screen(<KeypadMenu list={{id:'music',items:[]}}/>)),
    ({view})=>view.rerender(screen(null)),
  ]);
  expect(trace.frames.map(f=>f.activities[0]?.payload.collectionId)).toEqual(['films','music',undefined]);
  expect(trace.frames[0].activities[0].payload.depth).toBe(2);
  expect(trace.frames[0].status.browserId).toBeTruthy();
  expect(trace.detail[1]).toBe('Browsing');
});

it('projects startup without displacing the current activity',async()=>{
  let progress, starts;
  const trace=await exercise(screen(<Programme id="existing"/>),[
    ({service})=>{
      starts=new DeviceStartStatusService({activityService:service,logger:{},progressGateway:{
        subscribeWakeProgress:fn=>{progress=fn;},publishStartStatus(){} }});
      starts.start();
      progress('tv',{step:'wake',status:'started',type:'wake-progress'});
    },
    ...[['load','done'],['playback','confirmed'],['load','failed']].map(([step,status])=>
      ()=>progress('tv',{step,status,type:'wake-progress'})),
  ]);
  starts.stop();
  expect(trace.frames.slice(1).map(f=>f.launch.phase)).toEqual(['starting','delivered','started','failed']);
  expect(trace.frames.every(f=>f.activities[0].id==='existing')).toBe(true);
});

vi.mock('../../../__app_modules/learning/piano/browser/ask/AskSession.jsx',()=>({default:()=>null}));

vi.mock('../../../__app_modules/media/media-library/browser/playback.mjs',async orig=>({...await orig(),Player:()=>null}));
vi.mock('../../../frontend/src/modules/Input/Webcam.jsx',()=>({default:()=>null}));
vi.mock('../../../__app_modules/household/camera/browser/useDetections.js',()=>({default:()=>null}));
vi.mock('../../../frontend/src/lib/api.mjs',async orig=>({...await orig(),DaysideAPI:vi.fn(async()=>({id:'films',items:[]}))}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoConfig.jsx',()=>({
  usePianoKioskConfig:()=>({pianoId:'p',basePath:'/piano',config:{}}),usePianoKioskConfigOptional:()=>null,
}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoMidiContext.jsx',()=>({
  usePianoMidi:()=>({}),usePianoMidiNotes:()=>({activeNotes:new Map()}),
}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoUserContext.jsx',()=>({
  usePianoUser:()=>({users:[],currentUser:'guest'}),
}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/LiveKeyboard.jsx',()=>({default:()=>null}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/useSchoolGameAccess.js',()=>({default:()=>({})}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/usePianoLessonGate.js',async orig=>({
  ...await orig(),default:()=>({gated:false,videos:{locked:false}}),
}));

it('follows the screen menu, piano menu, gate, webcam and camera card',async()=>{
  const host=child=>screen(<MemoryRouter future={{v7_startTransition:true,v7_relativeSplatPath:true}}>{child}</MemoryRouter>);
  const trace=await exercise(host(<MenuNavigationProvider><ScreenOverlayProvider>
    <MenuWidget source="films"/>
  </ScreenOverlayProvider></MenuNavigationProvider>),[
    ({view})=>view.rerender(host(<PianoMenu/>)),
    ({view})=>view.rerender(host(<GameGate onPassed={()=>{}} onLeave={()=>{}}/>)),
    ({view})=>view.rerender(host(<Webcam/>)),
    ({view})=>view.rerender(host(<CameraFeed cameraId="door"/>)),
    ({view})=>view.rerender(screen(null)),
  ]);
  expect(trace.frames.map(f=>f.activities[0]?.payload)).toMatchObject([
    {collectionId:'films'},{collectionId:'piano'},{courseId:'piano-game-gate'},{feedId:'local'},{feedId:'door'},undefined,
  ]);
  expect(trace.playingCounts.every(n=>n===0)).toBe(true);
});

it('recaptures the target when an overlay reopens before the next read',async()=>{
  let camera,app;
  const show=()=>registerActivity({id:'cam',schema:'camera.live',focused:true,payload:{feedId:'door',returnCondition:'dismissed'}});
  const trace=await exercise(screen(null),[
    ()=>{app=registerActivity({id:'a',schema:'app.running',foreground:true,payload:{appId:'one'}});camera=show();},
    ()=>{camera.dispose();app.dispose();app=registerActivity({id:'b',schema:'app.running',foreground:true,payload:{appId:'two'}});camera=show();},
    ()=>{camera.dispose();app.dispose();},
  ]);
  expect(resolveReturn(trace.frames[1].activities,'cam')).toBe('a');
  expect(resolveReturn(trace.frames[2].activities,'cam')).toBe('b');
});

it('reports physical speaker garage readings through expiry without creating playback',async()=>{
  let garage;
  const trace=await exercise(screen(null),[
    ({service})=>{
      const publisher=ActivityPublisher(service,{deviceId:'tv',slot:'speaker'});
      const observeSpeaker=reachable=>publisher.replace([],{speaker:{reachable}});
      garage=new GarageSpeakerHealthService({observeSpeaker});
      garage.record({event:'dropout'});
    },
    ()=>garage.record({event:'recovered'}),

    ()=>vi.advanceTimersByTimeAsync(15001),
  ]);
  expect(trace.frames.map(f=>f.status.speaker?.reachable)).toEqual([undefined,false,true,undefined]);
  expect(trace.frames.every(f=>!f.activities.length)).toBe(true);
});

it('reports physical speaker piano readings through expiry',async()=>{
  const trace=await exercise(screen(null),[
    ({service})=>{
      const publisher=ActivityPublisher(service,{deviceId:'tv',slot:'piano-speaker'});
      const observeSpeaker=reachable=>publisher.replace([],{speaker:{reachable}});
      return new PianoBridgeHealthProbeAdapter({bridgeUrl:'https://test',observeSpeaker,
        fetchImpl:async()=>({ok:true,json:async()=>({outVerified:true,speaker:{connected:false}})})}).readHealth();
    },
    ()=>vi.advanceTimersByTimeAsync(15001),
  ]);
  expect(trace.frames.map(f=>f.status.speaker?.reachable)).toEqual([undefined,false,undefined]);
});

function RemoteCall({id}) {
  useDeviceActivity({id,schema:'call.session',focused:true,payload:{phase:'ringing'},
    links:[{kind:'mirrors',deviceId:'remote',activityId:'gone'}]});
  return null;
}


it('times out a real camera brief without restoring a replaced registration',async()=>{
  let dispose,deadline;
  const features=createScreenPlayerFeatures({ownerId:'tv',ports:{
    getSnapshot:()=>({state:'paused',currentItem:{contentId:'film'}}),
  }});
  const film=contentId=>({player:{getState:()=> 'paused'},item:{contentId,format:'video'}});
  const trace=await exercise(screen(<ScreenBriefSurface features={features}/>),[
    ({registry})=>{ dispose=registry.registerPlayerSession(film('film')); },
    ()=>{
      deadline=Date.now()+3000;
      features.beginBrief({kind:'camera',cameraId:'door',seconds:3});
    },
    ({registry})=>{ dispose(); dispose=registry.registerPlayerSession(film('next')); },
    ()=>vi.advanceTimersByTimeAsync(3000),
    ()=>dispose(),
  ]);
  const overlay=trace.frames[2].activities.find(e=>e.schema==='camera.live');
  expect(overlay.payload.deadline).toBe(deadline);
  expect(resolveReturn(trace.frames[2].activities,overlay.id)).toBe(trace.frames[1].activities[0].id);
  expect(resolveReturn(trace.frames[3].activities,overlay.id)).toBeNull();
  expect(trace.primary[4]).toBe('next');
  expect(trace.frames[5].activities).toEqual([]);
});

it('keeps only directed, visible and unexpired links',async()=>{
  const kinds=['resumes','accompanies','controls','mirrors','supersedes','transferredFrom'];
  function Related({expiresAt}) {
    useDeviceActivity({schema:'app.running',id:'source',payload:{appId:'source'},links:[
      ...kinds.map(kind=>({kind,activityId:'target',deviceId:'tv',expiresAt})),
      {kind:'accompanies',sessionId:'shared',deviceId:'tv',expiresAt},
    ]});
    useDeviceActivity({schema:'app.running',id:'target',payload:{appId:'target'},
      contexts:[{schema:'sharedSession',version:1,payload:{activityId:'target',sessionId:'shared',role:'host'}}]});
    return null;
  }
  const trace=await exercise(screen(<Related expiresAt={Date.now()+2000}/>),[
    ()=>vi.advanceTimersByTimeAsync(2001),
  ],{reader:{canView:()=>true,canControl:()=>true}});
  const links=trace.frames.map(f=>f.activities.find(e=>e.id==='source').links);
  expect(links[0].map(l=>l.kind)).toEqual([...kinds,'accompanies']);
  expect(links[1]).toEqual([]);
});

it('replaces a timed clip with a camera over the same live film',async()=>{
  const features=createScreenPlayerFeatures({ownerId:'tv',ports:{
    getSnapshot:()=>({state:'paused',currentItem:{contentId:'film'}}),
  }});
  let dispose;
  const trace=await exercise(screen(<ScreenBriefSurface features={features}/>),[
    ({registry})=>{ dispose=registry.registerPlayerSession({player:{getState:()=> 'paused'},item:{contentId:'film',format:'video'}}); },
    ()=>features.beginBrief({kind:'clip',contentId:'private',seconds:10}),
    ()=>features.beginBrief({kind:'camera',cameraId:'door'}),
    ()=>features.endBrief('closed'),
    ()=>dispose(),
  ]);
  const [film,clip,camera,resumed]=trace.frames.slice(1).map(f=>f.activities.find(e=>e.primary));
  expect(clip.payload).toMatchObject({sceneId:'brief',returnCondition:'timeout-or-dismiss'});
  expect(camera.payload).toEqual({feedId:'door',returnCondition:'dismissed'});
  expect(resolveReturn(trace.frames[3].activities,camera.id)).toBe(film.id);
  expect(resumed.id).toBe(film.id);
  expect(JSON.stringify(trace.wire)).not.toContain('private');
});


it('never targets a replacement between presentation and the first debounced publish',async()=>{
  let first,second,call;
  const start = contentId => ({player:{getState:()=> 'playing'},item:{contentId,format:'video'}});
  const trace=await exercise(screen(null),[
    ({registry})=>{ first=registry.registerPlayerSession(start('A')); },
    ({registry})=>{
      call=registerActivity({id:'ring',schema:'call.session',focused:true,payload:{phase:'ringing'}});
      first();
      second=registry.registerPlayerSession(start('B'));
    },
    ()=>{ call.dispose(); second(); },
  ]);
  expect(trace.primary[1]).toBe('A');
  expect(trace.frames[2].activities.some(e=>e.payload.currentItem?.contentId==='B')).toBe(true);
  expect(resolveReturn(trace.frames[2].activities,'ring')).toBeNull();
});

it.each([
  ['art.display',key=>({artworkId:key})],
  ['scene.display',key=>({sceneId:key})],
  ['game.session',key=>({gameId:'same',title:'Game',phase:'playing',runId:key})],
])('cancels return when a stable %s registration changes occurrence',async(schema,payload)=>{
  let owner,camera;
  const entry=key=>({schema,id:'same',focused:true,payload:payload(key)});
  const trace=await exercise(screen(null),[
    ()=>{owner=registerActivity(entry('first'));},
    ()=>{camera=registerActivity({schema:'camera.live',id:'cam',focused:true,payload:{feedId:'door',returnCondition:'dismissed'}});},
    ()=>owner.update(entry('second')),
    ()=>{camera.dispose();owner.dispose();},
  ]);
  expect(resolveReturn(trace.frames[2].activities,'cam')).toBe('same');
  expect(resolveReturn(trace.frames[3].activities,'cam')).toBeNull();
});

it('tracks the Plex collection and depth across push, back and exit',async()=>{
  let nav;
  function Navigation(){ nav=useMenuNavigationContext(); return null; }
  const trace=await exercise(screen(<MenuNavigationProvider><ScreenOverlayProvider>
    <Navigation/><MenuWidget source="films"/>
  </ScreenOverlayProvider></MenuNavigationProvider>),[
    ()=>nav.push({type:'plex-menu',props:{list:{plex:'42'}}}),
    ()=>nav.pop(),
    ({view})=>view.rerender(screen(null)),
  ]);
  expect(trace.frames.map(f=>f.activities.map(e=>e.payload))).toEqual([
    [{collectionId:'films',depth:1}],[{collectionId:'plex:42',depth:2}],[{collectionId:'films',depth:1}],[],
  ]);
});
