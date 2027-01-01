// @vitest-environment dayside-dom
import { exercise } from './roundTrip.jsx';
import { DeviceStatePublisher } from '../../../__capabilities/screen-host/browser/publishers/DeviceStatePublisher.jsx';
import React from 'react';
import { it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { FleetContext } from '../../../__app_modules/media/media-library/browser/fleet/FleetProvider.jsx';
import { createFleetStore } from '../../../__app_modules/media/media-library/browser/fleet/fleetStore.js';
import { FleetView } from '../../../__app_modules/media/media-library/browser/shell/FleetView.jsx';
import { MenuNavigationProvider } from '../../../__capabilities/screen-host/browser/menu-context.mjs';
import { ScreenOverlayProvider } from '../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { AgendaMenuHost } from '../../../__app_modules/household/agenda/browser/AgendaMenuHost.jsx';
import { EXPERIENCE_REGISTRY } from '../../../__app_modules/games/party-games/browser/app/experienceRegistry.js';
import GamingApp from '../../../frontend/src/Apps/GamingApp.jsx';
import PartyGamesApp from '../../../__app_modules/games/party-games/browser/app/PartyGamesApp.jsx';
import { PARTY_GAMES_PARTICIPANT_KEY } from '../../../__app_modules/games/party-games/portable/participantConsumer.mjs';
import PartyGamesVerifier from '../../../__app_modules/games/party-games/browser/surfaces/PartyGamesVerifier.jsx';
import PartyGamesHost from '../../../__app_modules/games/party-games/browser/surfaces/PartyGamesHost.jsx';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import coverage from '../../../shared/contracts/device-activity/coverage.json';
import ChessPartner from '../../../__app_modules/games/chess/browser/ChessPartner.jsx';
import ChessWatch from '../../../__app_modules/games/chess/browser/friends/ChessWatch.jsx';
import { PianoLiveChess } from '../../../__app_modules/learning/piano/browser/PianoChessGame/PianoLiveChess.jsx';

let boardGame;
vi.mock('../../../__app_modules/games/chess/browser/liveChessApi.js',async original=>({
  ...await original(),createLiveChessApi:()=>({
    list:async()=>({games:[boardGame]}),offer:async()=>({game:boardGame}),
    presence:async()=>({game:boardGame}),leave:async()=>({}),
  }),
}));
let score;
vi.mock('../../../__capabilities/gaming/browser/platform/runtime/gamingApi.js',()=>({
  createGamingApi:()=>({
    getLaunchDescriptor:async()=>({presenter_id:'card-battle'}),
    createSession:async()=>({
      session_id:'cards',status:'complete',definition:{card_battle:{player:{},enemy:{}}},
      state:{status:'complete',winner:'player',score,turn:1,player:{health:10},enemy:{name:'Dragon',health:0,max_health:10},
        zones:{deck:[hiddenAnswer],hand:[],discard:[]}},
    }),
  }),
}));
const { mockUsePianoMidi, mockUsePianoMidiNotes } = vi.hoisted(() => ({
  mockUsePianoMidi: vi.fn(() => ({ connected: false, status: 'disconnected' })),
  mockUsePianoMidiNotes: vi.fn(() => ({ activeNotes: new Map(), noteHistory: [] })),
}));

vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoMidiContext.jsx', () => ({
  usePianoMidi: () => mockUsePianoMidi(),
  usePianoMidiNotes: () => mockUsePianoMidiNotes(),
  usePianoMidiOptional: () => mockUsePianoMidi(),
  usePianoMidiNotesOptional: () => mockUsePianoMidiNotes(),
}));

vi.mock('../../../__app_modules/learning/piano/browser/PianoChessGame/chessApi.js', () => ({
  requestOpponentMove: vi.fn(async () => null),
  requestOpponentQuip: vi.fn(async () => null),
  requestBestMove: vi.fn(async () => null),
  fetchChessConfig: vi.fn(async () => null),
  saveChessConfig: vi.fn(async () => null),
  saveGameRecord: vi.fn(async () => null),
  archiveGame: vi.fn(async () => null),
  beaconArchive: vi.fn(() => true),
  fetchLadder: vi.fn(async () => null),
  saveGameProgress: vi.fn(async () => null),
  beaconProgress: vi.fn(() => true),
  fetchResumableGame: vi.fn(async () => ({ game: null, window_days: 3 })),
}));




const getController = vi.fn();
vi.mock('../../../__app_modules/media/media-library/browser/peek/usePeek.js',()=>({usePeek:()=>({getController})}));
vi.mock('../../../__app_modules/media/media-library/browser/household/useMoveHere.js',()=>({useMoveHere:()=>vi.fn()}));
vi.mock('../../../__app_modules/media/media-library/browser/shell/NavProvider.jsx',()=>({useNav:()=>({push:vi.fn()})}));
vi.mock('../../../__app_modules/media/media-library/browser/house/HouseQuietControls.jsx',()=>({HouseQuietBar:()=>null}));
vi.mock('../../../__app_modules/media/media-library/browser/house/useHouseSignals.js',()=>({
  useStartStatuses:()=>new Map(),useStartedByAll:()=>new Map(),useStartedBy:()=>null,
}));
afterEach(()=>{window.history.replaceState({},'','/');cleanup();vi.unstubAllGlobals();vi.useRealTimers();});

vi.mock('../../../frontend/src/lib/api.mjs',async original=>({...await original(),DaysideAPI:async path=>{
  if (path.endsWith('/profile') || path.endsWith('/catalog')) throw Error('retired');
  if(path.endsWith('/sessions/game%3Aold')) return {header:{session_id:'game:old',experience:{id:'charades',version:1},artifacts:{rules_definition:{id:'charades:old'}},participants:[],seats:[{id:'guest:old'}],launch:{participant_launch:{schema:'participant-session-attachment/v1',launch_id:'l',snapshot_hash:'h',consumer:{...PARTY_GAMES_PARTICIPANT_KEY.consumer}}}},definition:{experience:{id:'charades',version:1},competition:false},state:{competition:false}};
  return {};
}}));
vi.mock('../../../frontend/src/hooks/useWebSocket.js',()=>({useWebSocketSubscription:()=>{},useWebSocketStatus:()=>({connected:true})}));
const hiddenAnswer = 'private clue';
const state = {phase:'board',roundIndex:0,turnTeamId:'a',scores:{a:0,b:5},active:null,set:{title:'Quiz',rounds:[{name:'Round',categories:[{name:'Animals',clues:[{value:100,clue:hiddenAnswer,answer:hiddenAnswer}]}]}]},attempted:[],cursor:{cat:0,row:0},used:{},prompt:hiddenAnswer};
const session = {definition:{rounds:1,timer_ms:60000},header:{session_id:'run',experience:{id:'jeopardy'},seats:[{id:'a'},{id:'b'}]},state,interaction:{answer:hiddenAnswer,can_verify:true}};
vi.mock('../../../__capabilities/gaming/browser/platform/api/sessionClient.js',async original=>({...await original(),fetchDrawingCheckpoint:async()=>({}),fetchSession:async id=>id==='run' ? session : {
  ...session,header:{...session.header,session_id:id,experience:{id}},
  state:{candidates:[],phase:'performing',deadline:Date.now()+12000,round:1,performer_id:'a',challenge:{prompt:hiddenAnswer},scores:{a:0,b:5}},
}}));
vi.mock('../../../__app_modules/media/media-library/browser/surround-host.mjs',()=>({default:({children})=>children}));
vi.mock('../../../__app_modules/media/media-library/browser/playback.mjs',()=>({PlayerOverlayLoading:()=>null,default:React.forwardRef(({clear},ref)=>{
  const handle = React.useMemo(()=>({}),[]);
  React.useImperativeHandle(ref,()=>handle);
  React.useEffect(()=>registry.registerPlayerSession({player:{getState:()=> 'playing',getActivityHandle:()=>handle},item:{contentId:'hymn',format:'audio'}}),[]);
  return <button onClick={clear}>Finish</button>;
})}));
vi.mock('../../../frontend/src/modules/AppContainer/AppContainer.jsx',()=>({default:({clear,open})=><Stage game={open.game} clear={clear}/>}));
function Stage({game,clear}) {
  const Presenter = EXPERIENCE_REGISTRY[{'jeopardy':'jeopardy-board',charades:'charades-stage',
    'activity-party':'activity-party-stage',dice:'polyhedral-dice',selector:'household-selector'}[game]].component;
  return <><Presenter sessionId={game==='jeopardy'?'run':game} seats={session.header.seats}/><button onClick={clear}>Finish</button></>;
}
let registry;
const fetcher = async()=>({ok:true,json:async()=>({id:'agenda:fhe/plans/1',title:'FHE',navigationPolicy:'return-to-selected',items:[
  {uid:'selector',label:'Pick',open:{game:'selector'}},
  {uid:'song',label:'Hymn',play:{contentId:'hymn'}},
  {uid:'charades',label:'Act',open:{game:'charades'}},
  {uid:'game',label:'Play',open:{game:'jeopardy'}},
]})});
const shell = (child,id='tv')=><>{child}<DeviceStatePublisher deviceId={id} appId="app"/></>;
const primary = frame=>frame.activities.find(e=>e.primary);
const click = label=>({view,registry:r})=>{registry=r;fireEvent.click(view.getByText(label));};
it('agenda contract',async()=>{
  const trace = await exercise(shell(<MenuNavigationProvider><ScreenOverlayProvider>
    <AgendaMenuHost contentId="agenda:fhe/current" fetcher={fetcher} playerRef={React.createRef()}/>
  </ScreenOverlayProvider></MenuNavigationProvider>),[click('Hymn'),click('Finish'),click('Play'),click('Finish'),click('Act'),click('Finish'),click('Pick'),click('Finish')]);
  const replay = trace.frames;
  const wire = trace.wire;
  const primarySequence = [0,1,3,4].map(i=>primary(replay[i]).schema);
  expect(primarySequence).toEqual(['agenda.session','media.playback','game.session','agenda.session'])
  expect(primary(replay[5])).toMatchObject({parentId:primary(replay[0]).id,payload:{gameId:'charades'},progress:[{kind:'countdown',current:11.5}]});
  expect(primary(replay[6]).id).toBe(primary(replay[0]).id);
  expect(primary(replay[7])).toMatchObject({schema:'app.running',payload:{mode:'selector'},parentId:primary(replay[0]).id});
  expect(primary(replay[8]).id).toBe(primary(replay[0]).id);
  const parent = primary(replay[0]).id;
  expect(primary(replay[1]).parentId).toBe(parent);
  expect(primary(replay[3])).toMatchObject({parentId:parent,payload:{scores:[0,5],turn:'Team 1'},progress:[{kind:'rounds',current:1}]});
  expect(replay[3].activities.find(e=>e.id===parent).payload.step).toBe('Play');
  expect(primary(replay[4]).id).toBe(parent);
  expect(JSON.stringify([wire,replay])).not.toContain(hiddenAnswer)
  const phone = shell(<MemoryRouter initialEntries={['/run']}><Routes><Route path="/:sessionId" element={<PartyGamesHost/>}/></Routes></MemoryRouter>,'phone');
  const controller = await exercise(phone,[({view})=>view.rerender(shell(
    <MemoryRouter initialEntries={['/run']}><Routes><Route path="/:sessionId" element={<PartyGamesVerifier/>}/></Routes></MemoryRouter>,'phone'))],{deviceId:'phone'});
  expect(controller.liveIds).toEqual(controller.reconnectedIds);
  expect(JSON.stringify(controller)).not.toContain(hiddenAnswer);
  expect(primary(controller.frames[0]).contexts[0].payload.role).toBe('controller');
  expect(controller.frames[1].activities.filter(e=>e.schema==='game.session')).toHaveLength(1);
  expect(primary(controller.frames[1]).contexts[0].payload).toMatchObject({role:'verifier',sessionId:'run'});
  const activities = new Map([['tv',replay[3]],['phone',controller.frames[0]]]);
  const devices = [...activities.keys()].map(id=>({id}));
  const view = render(<MantineProvider><FleetContext.Provider value={{store:createFleetStore(),devices,activities,connection:'connected',registry:{loaded:true},statesSettled:true}}><FleetView/></FleetContext.Provider></MantineProvider>);
  const matchesAcrossTwoDevices = view.queryAllByText('Shared match');
  expect(matchesAcrossTwoDevices).toHaveLength(1)
});
it('links every controller to the host and keeps the selector out of game counts',async()=>{
  for (const game of ['activity-party','charades','dice','selector']) {
    const owner = shell(<MemoryRouter initialEntries={['/'+game]}><Routes>
      <Route path="/:sessionId" element={<PartyGamesHost/>}/>
    </Routes></MemoryRouter>);
    const trace = await exercise(owner,[]);
    const shared = trace.frames[0].activities.find(e=>e.contexts?.some(c=>c.schema==='sharedSession'));
    expect(shared.contexts[0].payload).toMatchObject({sessionId:game,role:'controller'});
    expect(shared.schema).toBe(game==='selector'?'app.running':'game.session');
    expect(JSON.stringify(trace)).not.toContain(hiddenAnswer);
  }
});
it('keeps only origin when a participant resumes outside the menu',async()=>{
  window.history.replaceState({},'','/screens/living-room/party-games/charades:old?session=game%3Aold');
  const trace = await exercise(shell(<PartyGamesApp definitionId="charades:old"/>),[]);
  const game = primary(trace.frames[0]);
  expect(game.payload.gameId).toBe('charades');
  expect(game.parentId).toBeUndefined();
  expect(game.contexts.find(c=>c.schema==='origin').payload).toEqual({kind:'inherited'});
  expect(trace.frames[0].activities.some(e=>e.schema==='agenda.session')).toBe(false);
});
it.each([0,17])('reports a Card Battle victory with score %i through GamingRuntime',async value=>{
  score = value;
  window.history.replaceState({},'','/gaming?game=card-battle');
  const trace = await exercise(shell(<GamingApp/>),[({view})=>{
    expect(view.getByText('Victory')).toBeTruthy();
    view.rerender(shell(null));
  }]);
  expect(primary(trace.frames[0]).payload).toMatchObject({gameId:'card-battle',phase:'complete',scores:[value]});
  expect(JSON.stringify(trace)).not.toContain(hiddenAnswer);
  expect(trace.frames[1].activities).toHaveLength(1);
});
it('covers every standalone presenter',async()=>{
  const experienceIds = [...Object.keys(EXPERIENCE_REGISTRY),'card-battle'];
  const covered = coverage.filter(e=>e.owner==='party-games' && e.status==='verified').map(e=>e.id);
  expect(covered.sort()).toEqual(experienceIds.sort())
  for (const game of ['jeopardy','charades','activity-party','dice','selector']) {
    const trace = await exercise(shell(<Stage game={game}/>),[({view})=>view.rerender(shell(null))]);
    const entry = trace.frames[0].activities.find(e=>e.payload.gameId || e.payload.mode==='selector');
    expect(entry.schema).toBe(game==='selector'?'app.running':'game.session');
    expect(entry.payload.gameId ?? entry.payload.mode).toBe(game);
    expect(JSON.stringify([trace.frames,trace.wire])).not.toContain(hiddenAnswer);
    expect(entry.parentId).toBeUndefined();
    expect(trace.frames[1].activities).toHaveLength(1);
  }
});

it('links the tablet board to the piano and clears a departed partner',async()=>{
  const game = {id:'live-1',state:'playing',turn:'w',moves:[],host:{id:'a',color:'b'},guest:{id:'b',color:'w'},
    fen:'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'};
  const board = games=>shell(<ChessPartner playerId="b" live={{games,act:vi.fn(async()=>({}))}}/>);
  const tablet = await exercise(board([game]),[({view})=>view.rerender(board([]))]);
  boardGame = {...game,revision:2,createdAt:1,boardGameDay:{}};
  const piano = await exercise(shell(<PianoLiveChess currentUser="a" playerName="Kid A"/>,'piano'),[()=>vi.advanceTimersByTimeAsync(1700)],{deviceId:'piano'});
  const entries = [primary(tablet.frames[0]),primary(piano.frames.at(-1))];
  expect(entries.map(e=>e.contexts[0].payload.role)).toEqual(['partner','host']);
  for (const e of entries) {
    expect(e.contexts[0].payload.sessionId).toBe(game.id);
    expect(e.payload.turn).toBe('White');
  }
  expect(tablet.frames[1].activities).toHaveLength(1);
});

it('names the live chess game that a screen shows',async()=>{
  boardGame = {id:'live-1',state:'playing',turn:'w',moves:[],revision:1,createdAt:1,host:{id:'a',name:'A',color:'b'},guest:{id:'b',name:'B',color:'w'},
    fen:'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'};
  const { frames } = await exercise(shell(<ChessWatch gameId="live-1"/>),[]);
  const scene = frames.at(-1).activities.find(entry=>entry.schema === 'scene.display');
  expect(scene.contexts.find(({schema})=>schema === 'sharedSession').payload).toMatchObject({sessionId:'live-1',role:'host'});
});
