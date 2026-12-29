// @vitest-environment dayside-dom
import React from 'react';
import { createPlayerSessionBridge } from '../../../__capabilities/playback/browser/sessions/playerSessionBridge.js';
import { it, expect, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { exercise } from './roundTrip.jsx';
import { controlsOf } from '../../../shared/contracts/device-activity/contexts.mjs';
import { entries } from '../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
import { registerActivity, DeviceStatePublisher } from '../../../__capabilities/screen-host/browser/publishers.mjs';
import Screensaver from '../../../__capabilities/playback/browser/player/components/visuals/Screensaver.jsx';
import { ScreenScreensaver } from '../../../frontend/src/composition/screens/ScreenScreensaver.jsx';
import ArtMode from '../../../frontend/src/composition/screens/widgets/ArtMode.jsx';
import { DaysideAPI } from '../../../frontend/src/lib/api.mjs';
import { getGameIds, getGameEntry } from '../../../__app_modules/learning/piano/browser/gameRegistry.js';
import { PianoGameHost } from '../../../__app_modules/learning/piano/browser/game-platform/host/PianoGameHost.jsx';
import { PianoActivity, PianoGameContext } from '../../../__app_modules/learning/piano/browser/PianoActivity.jsx';
import { CardGameActivity } from '../../../__app_modules/learning/piano/browser/PianoCardGame/CardGame.jsx';
import ExerciseRun from '../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Exercises/ExerciseRun.jsx';
import { createNoteStore } from '../../../__app_modules/learning/piano/browser/PianoKiosk/noteStore.js';
import ScorePlayer from '../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/ScorePlayer.jsx';
import Studio from '../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Studio/Studio.jsx';

vi.mock('../../../frontend/src/lib/api.mjs', async original => ({...await original(),DaysideAPI:vi.fn()}));
vi.mock('../../../frontend/src/hooks/useWebSocket.js',()=>({useWebSocketSubscription:()=>{}}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoUserContext.jsx',()=>({usePianoUser:()=>({currentUser:player})}));
let player='sam';
const listeners = new Set();
const midi = {
  activeNotes:new Map(),connected:true,notes:createNoteStore(),
  subscribe:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);},
  subscribeRaw:()=>()=>{},releaseNote:vi.fn(),sendNoteAt:vi.fn(),sendNoteOffAt:vi.fn(),sendPanic:vi.fn(),
};
const scoreConfig = { keyboard:{startNote:21,endNote:108},sheetmusic:{
  defaultMode:'listen',learn:{roadmap:false},learners:{guest:{perform:'guided'}},
}};
let crumbs;
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoConfig.jsx',()=>({
  usePianoKioskConfig:()=>({config:scoreConfig}),usePianoKioskConfigOptional:()=>({config:scoreConfig}),
}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/usePianoPlayback.js',()=>({usePianoPlayback:()=>({setPlaying:()=>{}})}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoBreadcrumbContext.jsx',()=>({usePianoBreadcrumb:value=>{crumbs=value;}}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/useReloadGuard.js',()=>({default:()=>{}}));
// Supply the engraver geometry. ScorePlayer owns transport and MIDI matching.
vi.mock('../../../__capabilities/music-notation/browser/renderers/MusicXmlRenderer.jsx',()=>({
  MusicXmlRenderer:({onLayout,onReady,scale,transpose=0,children})=>{
    React.useEffect(()=>{
      const events=[60,62,64].map((midi,onsetQuarter)=>({midi,onsetQuarter,x:100+60*onsetQuarter,top:10,bottom:100,system:0}));
      const notes=events.map(e=>({...e,durationQuarters:1,staff:0}));
      const steps=notes.map(note=>({onsetQuarter:note.onsetQuarter,notes:[note]}));
      onLayout({width:800,height:400,tempoEntries:[{onsetQuarter:0,bpm:60}],flow:'wrapped',scale,transpose,
        staffBoxes:[{system:0,staff:0,top:10,left:40,right:300,lineSpacing:10}],events,notes,steps});
      onReady?.();
    },[onLayout,onReady,scale,transpose]);
    return <div>{children}</div>;
  },
}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoMidiContext.jsx',()=>({
  usePianoMidi:()=>midi,usePianoMidiNotes:()=>({isPlaying:false,activeNotes:midi.activeNotes}),
}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Studio/StudioPlay.jsx',()=>({default:()=>null}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Studio/StudioRecordings.jsx',()=>({default:()=>null}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Studio/useStudioRecorder.js',()=>({
  useStudioRecorder:()=>{
    const [recording,set] = React.useState(false);
    return {recording,available:true,start:()=>set(true),stop:()=>{set(false);return {events:[],durationMs:1000};}};
  },
}));

const screen = children => <><DeviceStatePublisher deviceId="tv"/>{children}</>;
const activity = (frame,schema) => frame.activities.find(a=>a.schema===schema);
const exit = ({view})=>view.rerender(screen(null));
it('pianoArt contract',async()=>{
  DaysideAPI.mockResolvedValue({takes:[]});
  const trace = await exercise(screen(<PianoActivity mode="studio"><MemoryRouter initialEntries={['/studio']}>
    <Routes><Route path="/studio/*" element={<Studio/>}/></Routes>
  </MemoryRouter></PianoActivity>),[
    ({view})=>fireEvent.click(view.getByText('Recordings')),
    ({view})=>fireEvent.click(view.container.querySelector('.piano-studio__record')),
    ()=>vi.advanceTimersByTimeAsync(1000),
    ({view})=>fireEvent.click(view.container.querySelector('.piano-studio__record')),exit,
  ]);
  const [studio,acrossTabs,record,elapsed,stopped,end] = trace.frames.map(f=>activity(f,'piano.studio'));
  expect(studio.payload.recording).toBe(false)
  expect(acrossTabs.id).toBe(studio.id)
  expect(studio.parentId).toBe(activity(trace.frames[0],'app.running').id);
  expect(studio.primary).toBe(true);
  expect(record.payload.recording).toBe(true);
  expect(elapsed.progress[0].current).toBeGreaterThan(0);
  expect(stopped.payload).toEqual({recording:false});
  expect(end).toBeUndefined();
  expect(trace.compact[2]).toContain('Recording');
});

it('keeps visible art during preload, rotates on paint and clears on dismissal',async()=>{
  const artData = id=>({mode:'single',match:{artId:id},panels:[{image:'/a.jpg',meta:{title:id,width:100,height:100}}]});
  DaysideAPI.mockResolvedValueOnce(artData('first')).mockResolvedValueOnce(artData('second'));
  const paint = ({view})=>fireEvent.load([...view.getAllByTestId('artmode-image')].at(-1));
  const trace = await exercise(screen(<ArtMode transition="crossfade" measureText={()=>1}/>),[
    paint,()=>fireEvent.keyDown(window,{key:'ArrowRight'}),paint,exit,
  ]);
  const [initial,visible,preload,rotated,end] = trace.frames.map(f=>{
    const entry=activity(f,'art.display');
    return entry && {artId:entry.payload.artworkId,id:entry.id};
  });
  const art={playingCount:trace.playingCounts[1]};
  expect(initial).toBeUndefined();
  expect(activity(trace.frames[1],'scene.display').payload).toMatchObject({rotation:'hold',paused:false});
  expect(activity(trace.frames.at(-1),'scene.display')).toBeUndefined();
  expect(visible.artId).toBe('first');
  expect(preload.artId).toBe(visible.artId)
  expect(art.playingCount).toBe(0)
  expect(rotated).toEqual({...visible,artId:'second'});
  expect(trace.compact[3]).toContain('second');
  expect(end).toBeUndefined();
});

it('cancels an interrupted art return only after a new painting becomes visible',async()=>{
  const artData = id=>({mode:'single',match:{artId:id},panels:[{image:'/a.jpg',meta:{title:id,width:100,height:100}}]});
  DaysideAPI.mockResolvedValueOnce(artData('first')).mockResolvedValueOnce(artData('second'));
  const paint = ({view})=>fireEvent.load([...view.getAllByTestId('artmode-image')].at(-1));
  let camera;
  const trace = await exercise(screen(<ArtMode transition="crossfade" measureText={()=>1}/>),[
    paint,
    ()=>{camera=registerActivity({schema:'camera.live',focused:true,payload:{feedId:'door',returnCondition:'dismissed'}});},
    ()=>fireEvent.keyDown(window,{key:'ArrowRight'}),paint,()=>camera.dispose(),exit,
  ]);
  const original=activity(trace.frames[1],'art.display');
  expect(activity(trace.frames[3],'camera.live').links[0].activityId).toBe(original.id);
  expect(activity(trace.frames[4],'art.display').id).toBe(original.id);
  expect(activity(trace.frames[4],'camera.live').links).toBeUndefined();
  expect(trace.compact[5]).toContain('second');
});

it('follows registered runs through direct host, result, rematch and exit',async()=>{
  const registeredGames=getGameIds();
  const testedGames=[];
  for(const gameId of registeredGames){
    if (gameId==='sheet-music') {
      await exerciseSheetMusic();
      testedGames.push(gameId);
      continue;
    }
    const host=phase=>{
      if (gameId==='card-game') return screen(<CardGameActivity session={{status:{playing:'active',result:'complete'}[phase]}}/>);
      return screen(<PianoGameHost gameId={gameId} phase={phase}/>);
    };
    const step=phase=>({view})=>view.rerender(host(phase));
    const trace=await exercise(host('ready'),[step('playing'),step('result'),step('playing'),exit]);
    const [ready,game,result,next,end]=trace.frames.map(f=>activity(f,'game.session'));
    expect(ready).toBeUndefined();
    expect(game.payload).toMatchObject({gameId,title:getGameEntry(gameId).label,phase:'playing'});
    expect(game.parentId).toBe(activity(trace.frames[0],'app.running').id);
    expect(result.id).toBe(game.id);
    expect(next.id).not.toBe(game.id);
    expect(end).toBeUndefined();
    expect(trace.compact[1]).toContain(game.payload.title);
    testedGames.push(game.payload.gameId);
  }
  expect(testedGames.sort()).toEqual(registeredGames.sort())
});

async function exerciseSheetMusic(){
  DaysideAPI.mockResolvedValue({});
  player='guest';
  const score={id:'files:scale.musicxml',musicXml:'<score/>',title:'Scale'};
  const openModes=()=>crumbs.at(-1).onClick();
  const select=label=>({view})=>fireEvent.click(view.getByText(label));
  const play=note=>()=>[...listeners].forEach(fn=>fn({type:'note_on',note,velocity:80}));
  const trace=await exercise(screen(<PianoActivity mode="sheetmusic"><MemoryRouter initialEntries={['/?mode=listen']}>
    <ScorePlayer score={score}/>
  </MemoryRouter></PianoActivity>),[
    ({view})=>fireEvent.click(view.getByRole('button',{name:'Play'})),
    ({view})=>{expect(view.getByRole('button',{name:'Pause'})).toBeTruthy();openModes();},
    select('Learn'),play(60),play(62),play(64),
    openModes,select('Perform'),play(60),play(62),play(64),exit,
  ]);
  player='sam';
  const entries=trace.frames.map(frame=>activity(frame,'piano.practice'));
  expect(entries.map(e=>e?.payload.performing)).toEqual([
    false,false,false,false,true,true,false,false,false,true,true,false,undefined,
  ]);
  expect(new Set(entries.slice(0,-1).map(e=>e.id)).size).toBe(1);
  expect(trace.compact[4]).toContain('Performing');
  expect(trace.frames.every(frame=>!activity(frame,'game.session'))).toBe(true);
}

it('uses live keys for unguided Perform and clears the score on exit',async()=>{
  DaysideAPI.mockResolvedValue({});
  const score={id:'files:solo.musicxml',musicXml:'<score/>',title:'Solo'};
  const trace=await exercise(screen(<PianoActivity mode="sheetmusic">
    <MemoryRouter initialEntries={['/?mode=perform']}><ScorePlayer score={score}/></MemoryRouter>
  </PianoActivity>),[
    ()=>midi.notes.noteOn(60,80,Date.now()),
    ()=>midi.notes.noteOff(60,Date.now()),exit,
  ]);
  expect(trace.frames.map(f=>activity(f,'piano.practice')?.payload.performing)).toEqual([false,true,false,undefined]);
});

it('keeps the kiosk across menu, gate and live chess, clears the player on return',async()=>{
  const kiosk=(phase,profile)=>screen(<PianoActivity mode={phase ? 'games':'menu'} profile={profile}>
    {phase && <PianoGameContext.Provider value="chess-live">
      <PianoGameHost gameId="chess" phase={phase}/>
    </PianoGameContext.Provider>}
  </PianoActivity>);
  const step=(phase,profile)=>({view})=>view.rerender(kiosk(phase,profile));
  const trace=await exercise(kiosk(),[
    step('opening'),step('playing',{id:'guest',name:'Hidden'}),
    step('paused',{id:'sam',name:'Sam'}),step('result'),step(),exit,
  ]);
  const [menu,gate,playing,paused,result,back,end]=trace.frames;
  const parent=activity(menu,'app.running');
  expect(gate.activities).toHaveLength(1);
  expect(gate.activities[0].payload.mode).toBe('games');
  const game=activity(playing,'game.session');
  expect(game).toMatchObject({primary:true,parentId:parent.id,payload:{gameId:'chess-live'}});
  expect(game.audience).toBeUndefined();
  // The replay principal has no permission for personal data.
  expect(activity(paused,'game.session').audience).toBeUndefined();
  const reports=trace.wire.map(f=>activity(f,'game.session')).filter(Boolean);
  expect(reports.find(g=>g.payload.phase==='paused').audience.people[0].name).toBe('Sam');
  expect(reports.at(-1).audience).toBeUndefined();
  expect(activity(result,'game.session')).toMatchObject({id:game.id,payload:{phase:'result'}});
  expect(back.activities).toHaveLength(1);
  expect(back.activities[0].id).toBe(parent.id);
  expect(trace.detail[5]).not.toContain('Sam');
  expect(end.activities).toEqual([]);
});

it('reports voice and active practice independently of playback',async()=>{
  const scale={id:'Scale',title:'Scale',form:'scale',ordering:'strict',key:'C',meter:'4/4',
    tempo:{start_bpm:90},level:{free:1},events:[60,62,64].map(note=>({
      id:String(note),value:'quarter',notes:[{midi:note,hand:'right'}],
    }))};
  const desk=voice=>screen(<PianoActivity mode="exercises" voice={voice}>
    <ExerciseRun instance={scale} score={null} persistAssessment={false} hideNotation keyboard={false}/>
  </PianoActivity>);
  const trace=await exercise(desk('Grand'),[
    ({view})=>{
      midi.activeNotes=new Map([[60,{velocity:1}]]);
      view.rerender(desk('Strings'));
    },exit,
  ]);
  const [start,live]=trace.frames.map(frame=>activity(frame,'piano.practice'));
  expect(start.payload).toEqual({instrument:'Piano',voice:'Grand',exercise:'Scale',performing:false});
  expect(live).toMatchObject({id:start.id,primary:true,payload:{voice:'Strings',performing:true}});
  midi.activeNotes=new Map();
  expect(trace.compact[1]).toContain('Strings');
  expect(trace.playingCounts).toEqual([0,0,0]);
});

function playSong(registry) {
  const handle = {getOwnerState:()=> 'playing',getNowPlaying:()=>({item:{contentId:'song',format:'audio'}})};
  const bridge = createPlayerSessionBridge({getPlayerHandle:()=>handle,registry});
  bridge.start();
  return ()=>bridge.stop();
}

it('shows triggered art without metadata and keeps it across music changes',async()=>{
  DaysideAPI.mockResolvedValue({mode:'single',panels:[{image:'/scene.jpg',meta:{}}]});
  let stop;
  const trace=await exercise(screen(<ArtMode sceneRef="wall" measureText={()=>1} curtainMinMs={0}/>),[
    ({view})=>fireEvent.load(view.getByTestId('artmode-image')),()=>{},
    ({registry})=>{stop=playSong(registry);},
    ()=>stop(),exit,
  ]);
  const ids=trace.frames.map(f=>activity(f,'art.display')?.id);
  expect(ids[2]).toBeTruthy();
  expect(ids.slice(3)).toEqual([ids[2],ids[2],undefined]);
  expect(trace.compact.slice(2,4)).toEqual(['Art Mode','Art Mode']);
  expect(activity(trace.frames[3],'art.display').primary).toBe(true);
  expect(trace.playingCounts).toEqual([0,0,0,1,0,0]);
});

it('keeps the same song playing when art is dismissed',async()=>{
  DaysideAPI.mockResolvedValue({mode:'single',panels:[{image:'/scene.jpg',meta:{}}]});
  let stop;
  const trace=await exercise(screen(<ArtMode sceneRef="wall" measureText={()=>1} curtainMinMs={0}/>),[
    ({view})=>fireEvent.load(view.getByTestId('artmode-image')),()=>{},
    ({registry})=>{stop=playSong(registry);},
    ({view})=>view.rerender(screen(null)),()=>stop(),exit,
  ]);
  const ids=trace.frames.map(f=>activity(f,'art.display')?.id);
  expect(ids[2]).toBeTruthy();
  expect(ids.slice(3)).toEqual([ids[2],undefined,undefined,undefined]);
  const song=activity(trace.frames[3],'media.playback');
  expect(activity(trace.frames[4],'media.playback')).toMatchObject({id:song.id,primary:true});
  expect(trace.primary[4]).toBe('song');
  expect(trace.compact.slice(2,4)).toEqual(['Art Mode','Art Mode']);
  expect(activity(trace.frames[3],'art.display').primary).toBe(true);
  expect(trace.playingCounts).toEqual([0,0,0,1,1,0,0]);
});

const overlay = {};
vi.mock('../../../__capabilities/screen-host/browser/overlays.mjs',()=>({useScreenOverlay:()=>overlay}));
vi.mock('../../../__capabilities/screen-host/browser/menu-navigation.mjs',()=>({useMenuNavigationContext:()=>({})}));
vi.mock('../../../__capabilities/screen-host/browser/public.mjs',()=>({getWidgetRegistry:()=>({get:()=>ArtMode})}));
function IdleScreen(){
  const [scene,setScene]=React.useState(null);
  Object.assign(overlay,React.useMemo(()=>({
    showOverlay:(Widget,props)=>setScene(<Widget {...props} measureText={()=>1}/>),
    dismissOverlay:()=>setScene(null),
  }),[]));
  return <><ScreenScreensaver config={{widget:'art',idle:1,props:{transition:'crossfade'}}}/>{scene}</>;
}

it('waits for the idle timer and clears on wake',async()=>{
  DaysideAPI.mockResolvedValue({mode:'single',panels:[{image:'/wall.jpg',meta:{}}]});
  const trace=await exercise(screen(<IdleScreen/>),[
    ()=>{},({view})=>fireEvent.load(view.getByTestId('artmode-image')),
    ()=>fireEvent.keyDown(window,{key:'a'}),
  ]);
  expect(trace.compact).toEqual(['Idle','Idle','Art Mode','Idle']);
});

it('reports a passive visual only for its mounted lifetime',async()=>{
  const trace=await exercise(screen(<Screensaver/>),[exit]);
  expect(trace.compact).toEqual(['Screensaver','Idle']);
  expect(trace.playingCounts).toEqual([0,0]);
});

it('updates visible view mode without replacing the scene',async()=>{
  DaysideAPI.mockResolvedValue({mode:'single',panels:[{image:'/wall.jpg',meta:{}}]});
  const trace=await exercise(screen(<ArtMode transition="crossfade" measureText={()=>1} fillSingles={false}/>),[
    ({view})=>fireEvent.load(view.getByTestId('artmode-image')),
    ...Array.from({length:4},()=>()=>fireEvent.keyDown(window,{key:'Tab'})),
  ]);
  const scenes=trace.frames.slice(1).map(frame=>activity(frame,'art.display'));
  expect(new Set(scenes.map(s=>s.id)).size).toBe(1);
  expect(scenes.map(s=>s.payload.viewMode)).toEqual(['gallery','framed-contain','framed-cover','bare-contain','bare-cover']);
});

it('offers Close for a picture somebody opened or the screensaver put up, and never for one a show rests on',async()=>{
  const close = vi.fn(), dismiss = vi.fn();
  const paint = ({view})=>fireEvent.load([...view.getAllByTestId('artmode-image')].at(-1));
  const offered = async props => {
    DaysideAPI.mockResolvedValueOnce({mode:'single',match:{artId:'a'},panels:[{image:'/a.jpg',meta:{title:'a',width:100,height:100}}]});
    let ids;
    const look = ()=>{ids=controlsOf([...entries.values()].find(({value})=>value.schema==='art.display').value).map(c=>c.id);};
    await exercise(screen(<ArtMode transition="crossfade" measureText={()=>1} {...props}/>),[paint,look,exit]);
    return ids;
  };
  expect(await offered({onExit:()=>{},onClose:close})).toEqual(['next','close']);
  expect(await offered({dismiss})).toEqual(['next','close']);
  expect(await offered({onExit:()=>{},dismiss})).toEqual(['next']);
});
