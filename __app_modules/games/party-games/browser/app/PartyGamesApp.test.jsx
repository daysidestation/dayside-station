import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PartyGamesApp from "./PartyGamesApp.jsx";
import AppContainer from '@/modules/AppContainer/AppContainer.jsx';
import { ScreenAutoplay } from "../../../../../frontend/src/composition/screens/ScreenRenderer.jsx";
const socket=vi.hoisted(()=>({handler:null,connected:true}));
const navigation = vi.hoisted(() => ({ push: null }));
vi.mock("../../../../../__capabilities/screen-host/browser/menu-navigation.mjs",()=>({useMenuNavigationContext:()=>({push:navigation.push})}));
vi.mock("../../../../../frontend/src/composition/screens/widgets/builtins.js",()=>({registerBuiltinWidgets:()=>{}}));
vi.mock('@/lib/kioskBridge.js',async importOriginal=>({...await importOriginal(),bindBackButton:()=>{},enableGlobalKeyCapture:()=>{}}));
import { fetchSession } from "../../../../../__capabilities/gaming/browser/platform/api/sessionClient.js";
vi.mock("../../../../../__capabilities/gaming/browser/platform/api/sessionClient.js", () => ({ fetchSession: vi.fn() }));
import {fetchBoot,createSession} from "./sessionClient.js";
import { activityPartyRuleModule } from '../../../../../__capabilities/gaming/portable/rulesets/activity-party/index.mjs';
import { PARTY_GAMES_PARTICIPANT_KEY } from '../../portable/participantConsumer.mjs';
vi.mock("./sessionClient.js",async original=>({...await original(),fetchBoot:vi.fn(),createSession:vi.fn()}));
vi.mock('@/hooks/useWebSocket.js',()=>({useWebSocketStatus:()=>({connected:socket.connected}),useWebSocketSubscription:(_,fn)=>{socket.handler=fn;}}));
vi.mock("../../../../../__capabilities/screen-host/browser/input/adapters/GamepadAdapter.js",()=>({acquireGamepadInputHost:()=>({release:()=>{}}),bindNextGamepadPress:()=>{},cancelPendingGamepadBind:()=>{},clearGamepadRoleBindings:()=>{},restoreGamepadRoleBindings:()=>{}}));
vi.mock("../effects/EffectOverlay.jsx",()=>({default:()=> <div>Effect rail</div>}));
vi.mock("./PartyGamesExperience.jsx",()=>({default:function Experience({onComplete,sessionId,setId,registerRemoteAction,seats,reconciledSession}) {
 React.useEffect(()=>setId==='remote-navigation'?registerRemoteAction(()=>false):undefined,[setId,registerRemoteAction]);
 if (reconciledSession) return <span data-testid="reconciled-session">{reconciledSession.header?.revision}:{reconciledSession.state?.phase}</span>;
 if (sessionId === 'game:one') return <><span data-testid="attached-seats">{seats.map(seat=>seat.id).join(',')}</span><button onClick={()=>onComplete({outcome:{kind:'completed'},scores:[]})}>Complete {sessionId}</button></>;
 return setId==='remote-navigation'?<><button>Decrease wager</button><button>Increase wager</button><button>Lock wager</button></>:<button onClick={()=>onComplete({outcome:{kind:'completed'},scores:[]})}>Complete {sessionId}</button>;
}}));
const config={household_members:[{id:'a',name:'Alice'},{id:'b',name:'Bob'}],team_presets:[]};
const sets=[{id:'charades:family',definitionId:'charades:family',game:'charades',setId:'family',presenter_id:'charades-stage',setup:'individuals',setupProfile:{kind:'individuals'},competition:false,valid:true}];
afterEach(()=>vi.restoreAllMocks());
beforeEach(()=>{socket.connected=true;window.localStorage.clear();window.history.replaceState({},'','/screens/living-room/menu-a');fetchSession.mockReset();fetchBoot.mockReset().mockResolvedValue({config,sets});createSession.mockReset().mockResolvedValue({header:{session_id:'session-one'}});});
it('holds the game picker while the catalog loads and recovers after a failed read', async () => {
  const boot = Promise.withResolvers();
  fetchBoot.mockReturnValueOnce(boot.promise);
  const { container } = render(<PartyGamesApp />);
  const picker = container.querySelector('.party-games__sets[aria-hidden="true"]');
  expect(picker?.querySelectorAll('.party-games__set-card .ds-skeleton').length).toBeGreaterThan(1);
  expect(picker.querySelector('button, [tabindex]')).toBeNull();

  await act(async () => boot.reject(new Error('Catalog unavailable')));
  expect(screen.getByRole('alert')).toHaveTextContent('Catalog unavailable');
  expect(picker).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: /Choose your players/ })).toBeEnabled();
});

it('propagates AppContainer definition into casual setup and creates only one session in StrictMode', async()=>{
 render(<React.StrictMode><AppContainer open={{app:'party-games/charades:family'}} clear={()=>{}}/></React.StrictMode>);
 const start=await screen.findByRole('button',{name:'Start with 2 players'});
 fireEvent.click(start); await screen.findByRole('button',{name:'Complete session-one'});
 expect(createSession).toHaveBeenCalledTimes(1); expect(createSession.mock.calls[0][0].definitionId).toBe('charades:family');
 expect(window.location.pathname).toBe('/screens/living-room/party-games/charades:family'); expect(new URLSearchParams(window.location.search).get('session')).toBe('session-one');
 expect(screen.queryByText('Effect rail')).toBeNull();
});
it('keeps a host app route the host named a return for, and creates a history-disabled session from the lobby', async()=>{
 window.history.replaceState({},'','/screens/living-room/menu-a/charades/test?return_to=%2Fscreens%2Fliving-room%2Fmenu-a');
 fetchBoot.mockResolvedValue({config,sets:[{...sets[0],id:'charades:menu-a',definitionId:'charades:menu-a',setId:'menu-a',launch:{autostart:true,participants:['a','b']}}]});
 render(<PartyGamesApp appPath="charades:menu-a?history=disabled"/>);
 fireEvent.click(await screen.findByRole('button',{name:'Start with 2 players'}));
 await screen.findByRole('button',{name:'Complete session-one'});
 expect(createSession.mock.calls[0][0]).toMatchObject({definitionId:'charades:menu-a',historyPolicy:'disabled'});
 expect(window.location.pathname).toBe('/screens/living-room/menu-a/charades/test');
 expect(new URLSearchParams(window.location.search).get('return_to')).toBe('/screens/living-room/menu-a');
});
it('rejects a recorded session attached through the history-disabled route', async()=>{
 window.history.replaceState({},'','/screens/living-room/menu-a/charades/test?session=real-session');
 fetchBoot.mockResolvedValue({config,sets:[{...sets[0],id:'charades:menu-a',definitionId:'charades:menu-a',setId:'menu-a'}],attachedSession:{header:{session_id:'real-session'},state:{charades_history_policy:'recorded'}}});
 render(<PartyGamesApp appPath="charades:menu-a?history=disabled"/>);
 expect(await screen.findByRole('alert')).toHaveTextContent('history policy');
 expect(createSession).not.toHaveBeenCalled();
});
it('clears only the test resume slot when test-session recovery fails', async()=>{
 window.history.replaceState({},'','/screens/living-room/menu-a/charades/test');
 window.localStorage.setItem('party-games:charades:menu-a:active-session','real-session');
 window.localStorage.setItem('party-games:charades:menu-a:test:active-session','missing-test-session');
 fetchBoot.mockRejectedValueOnce(new Error('missing')).mockResolvedValueOnce({config,sets:[]});
 render(<PartyGamesApp appPath="charades:menu-a?history=disabled"/>);
 await waitFor(()=>expect(fetchBoot).toHaveBeenCalledTimes(2));
 expect(window.localStorage.getItem('party-games:charades:menu-a:active-session')).toBe('real-session');
 expect(window.localStorage.getItem('party-games:charades:menu-a:test:active-session')).toBeNull();
});
it('traverses setup and neutral results using only remote controls and clears session on exit', async()=>{
 const exit=vi.fn(); render(<PartyGamesApp definitionId="charades:family" dismiss={exit}/>);
 await screen.findByRole('button',{name:'Start with 2 players'});
 fireEvent.keyDown(window,{key:'ArrowRight'}); expect(screen.getByRole('button',{name:'Alice'})).toHaveFocus();
 fireEvent.keyDown(window,{key:'Enter'}); expect(screen.getByRole('button',{name:'Start with 1 players'})).toBeEnabled();
 // Bob, + Guest, then Bob's clue mode: the remote cycles it with Enter.
 for(let i=0;i<3;i++) fireEvent.keyDown(window,{key:'ArrowRight'});
 expect(screen.getByRole('button',{name:'Bob clues: Words'})).toHaveFocus();
 fireEvent.keyDown(window,{key:'Enter'});
 expect(screen.getByRole('button',{name:'Bob clues: Read to me'})).toHaveFocus();
 fireEvent.keyDown(window,{key:'ArrowRight'});
 fireEvent.keyDown(window,{key:'Enter'}); await screen.findByRole('button',{name:'Complete session-one'});
 expect(createSession.mock.calls[0][0].presentation).toEqual({schema:'charades-presentation/v1',by_participant:{b:'reader'}});
 fireEvent.keyDown(window,{key:'Enter'}); await screen.findByTestId('results');
 expect(screen.queryByText(/wins|score committed/i)).toBeNull();
 fireEvent.keyDown(window,{key:'ArrowRight'}); fireEvent.keyDown(window,{key:'Enter'});
 expect(exit).toHaveBeenCalledTimes(1); expect(window.location.pathname).toBe('/screens/living-room/menu-a');expect(window.location.search).toBe('');
});
it('attaches durable session on refresh without creating another', async()=>{
 window.history.replaceState({},'','/screens/living-room/party-games/charades:family?session=saved&return_to=%2Fscreens%2Fliving-room%2Fmenu-a');
 fetchBoot.mockResolvedValue({config,sets,attachedSession:{header:{session_id:'saved',experience:{id:'charades'},seats:[]},state:{competition:false}}});
 render(<PartyGamesApp appPath="charades:family"/>);
 await screen.findByRole('button',{name:'Complete saved'}); expect(createSession).not.toHaveBeenCalled(); expect(fetchBoot).toHaveBeenCalledWith({diagnosticSessionId:null,sessionId:'saved'});
});

it('keeps the active attachment after confirmed leave and resumes it when reopened', async()=>{
 const exit=vi.fn();const first=render(<PartyGamesApp definitionId="charades:family" dismiss={exit}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Start with 2 players'}));
 await screen.findByRole('button',{name:'Complete session-one'});
 fireEvent.keyDown(window,{key:'Escape'});
 const dialog=await screen.findByRole('dialog',{name:'Leave game?'});
 expect(exit).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'Keep playing'})).toHaveFocus();
 fireEvent.keyDown(window,{key:'Enter'});expect(dialog).not.toBeInTheDocument();expect(exit).not.toHaveBeenCalled();
 fireEvent.keyDown(window,{key:'Escape'});fireEvent.click(await screen.findByRole('button',{name:'Leave game'}));
 expect(exit).toHaveBeenCalledTimes(1);
 expect(window.localStorage.getItem('party-games:charades:family:active-session')).toBe('session-one');
 first.unmount();
 fetchBoot.mockResolvedValue({config,sets,attachedSession:{header:{session_id:'session-one',experience:{id:'charades'},seats:[],status:'active'},state:{competition:false}}});
 render(<PartyGamesApp definitionId="charades:family"/>);
 await screen.findByRole('button',{name:'Complete session-one'});
 expect(fetchBoot).toHaveBeenLastCalledWith({diagnosticSessionId:null,sessionId:'session-one'});
 expect(createSession).toHaveBeenCalledTimes(1);
});

it('clears the attachment only on results or Play Again', async()=>{
 const key='party-games:charades:family:active-session';
 window.localStorage.setItem(key,'completed-session');
 fetchBoot.mockResolvedValue({config,sets,attachedSession:{header:{session_id:'completed-session',experience:{id:'charades'},seats:[],status:'complete'},state:{competition:false},result:{outcome:{kind:'completed'},scores:[]}}});
 createSession.mockResolvedValueOnce({header:{session_id:'session-two'}});
 render(<PartyGamesApp definitionId="charades:family"/>);
 await screen.findByTestId('results');
 await waitFor(()=>expect(window.localStorage.getItem(key)).toBeNull());
 fireEvent.click(screen.getByRole('button',{name:'Play another game'}));
 fireEvent.click(await screen.findByRole('button',{name:/Choose your players/}));
 fireEvent.click(await screen.findByRole('button',{name:'Start with 2 players'}));
 fireEvent.click(await screen.findByRole('button',{name:'Complete session-two'}));
 await screen.findByTestId('results');
 window.localStorage.setItem(key,'session-two');
 fireEvent.click(screen.getByRole('button',{name:'Play another game'}));
 expect(window.localStorage.getItem(key)).toBeNull();
});

it('rebuilds the series menu when exiting a session reloaded without its original menu stack',async()=>{
 vi.spyOn(await import('../../../../../frontend/src/lib/api.mjs'),'DaysideAPI').mockResolvedValue({alias:null});
 window.history.replaceState({},'','/screens/living-room/party-games/charades:family?session=saved&return_to=%2Fscreens%2Fliving-room%2Fmenu-a');
 fetchBoot.mockResolvedValue({config,sets,attachedSession:{header:{session_id:'saved',experience:{id:'charades'},seats:[],status:'complete'},state:{competition:false},result:{outcome:{kind:'completed'},scores:[]}}});
 function ReloadedScreen() {
   const [open,setOpen]=React.useState(true);
   return <><p>Root TV menu</p>{open && <PartyGamesApp appPath="charades:family" dismiss={()=>setOpen(false)}/>}</>;
 }
 function ReturnedScreen() {
   const [menu,setMenu]=React.useState('Root TV menu');
   navigation.push=React.useCallback(({props})=>setMenu(props.list.contentId),[]);
   return <><ScreenAutoplay routes={{'menu-a':{contentId:'menu:menu-a'}}}/><p>{menu}</p></>;
 }
 const view=render(<ReloadedScreen/>);
 // Emulate the browser's document replacement, then run the real route autoplay.
 const replace=vi.spyOn(window.location,'replace').mockImplementation(url=>{
   window.history.replaceState({},'',url);view.rerender(<ReturnedScreen/>);
 });
 fireEvent.click(await screen.findByRole('button',{name:'Exit Party Games'}));
 expect(await screen.findByText('menu:menu-a')).toBeInTheDocument();
 expect(replace).toHaveBeenCalledExactlyOnceWith('/screens/living-room/menu-a');
 expect(window.location.search).toBe('');expect(screen.queryByText('Root TV menu')).toBeNull();
});
it('canonicalizes direct-route return targets and rejects a backslash-normalized external host',async()=>{
 window.history.replaceState({},'','/screens/living-room/party-games/charades:family?return_to='+encodeURIComponent('/\\external.invalid/steal'));
 const replace=vi.spyOn(window.location,'replace').mockImplementation(()=>{});
 render(<PartyGamesApp appPath="charades:family"/>);
 await screen.findByTestId('team-setup');fireEvent.keyDown(window,{key:'Escape'});
 expect(replace).toHaveBeenCalledExactlyOnceWith('/screens/living-room');
});

it('a game opened outside any agenda picks its players in its lobby, whatever a link or definition asks', async()=>{
 fetchBoot.mockResolvedValue({config,sets:[{...sets[0],launch:{autostart:true,participants:['b','a']}}]});
 render(<React.StrictMode><AppContainer open={{app:'party-games/charades:family?autostart=true&participants=b,a'}} clear={()=>{}}/></React.StrictMode>);
 expect(await screen.findByTestId('team-setup')).toBeTruthy();
 expect(createSession).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Start with 2 players'}));
 await screen.findByRole('button',{name:'Complete session-one'});
 const params=new URLSearchParams(window.location.search);
 expect(params.has('participants')).toBe(false);expect(params.has('autostart')).toBe(false);
});
it('the lobby\'s clue modes go to the new session as its presentation', async()=>{
 render(<PartyGamesApp definitionId="charades:family"/>);
 fireEvent.click(await screen.findByRole('button',{name:'Bob clues: Words'}));
 fireEvent.click(screen.getByRole('button',{name:'Bob clues: Read to me'}));
 fireEvent.click(screen.getByRole('button',{name:'Start with 2 players'}));
 await screen.findByRole('button',{name:'Complete session-one'});
 expect(createSession.mock.calls[0][0]).toMatchObject({presentationField:'charades_presentation',presentation:{schema:'charades-presentation/v1',by_participant:{a:'text',b:'image'}}});
});
it('keeps the saved session roster authoritative over automatic launch parameters',async()=>{
 window.history.replaceState({},'','/screens/living-room/party-games/charades:family?session=saved&autostart=true&participants=missing');
 fetchBoot.mockResolvedValue({config,sets,attachedSession:{header:{session_id:'saved',experience:{id:'charades'},seats:[{id:'b',members:[config.household_members[1]]}]},state:{competition:false}}});
 render(<PartyGamesApp appPath="charades:family"/>);
 await screen.findByRole('button',{name:'Complete saved'});
 expect(createSession).not.toHaveBeenCalled();expect(screen.queryByRole('alert')).toBeNull();
});

it('discards only automatic sessions with obsolete setup metadata',async()=>{
 window.localStorage.setItem('party-games:jeopardy:night:active-session','old-session');
 const jeopardy={...sets[0],id:'jeopardy:night',definitionId:'jeopardy:night',game:'jeopardy',presenter_id:'jeopardy-board',competition:true,setup:'teams',setupProfile:{kind:'teams',setup_revision:'new',anonymous_teams:[{name:'Blue Team',color:'#3273dc'},{name:'Gold Team',color:'#e6b325'}]}};
 fetchBoot.mockResolvedValueOnce({config,sets:[jeopardy],attachedSession:{header:{session_id:'old-session'},state:{set:{}}}}).mockResolvedValueOnce({config,sets:[jeopardy]});
 render(<PartyGamesApp definitionId="jeopardy:night"/>);
 expect(await screen.findByRole('button',{name:'Start with 2 teams'})).toHaveFocus();
 expect(window.localStorage.getItem('party-games:jeopardy:night:active-session')).toBeNull();
 expect(createSession).not.toHaveBeenCalled();
});

it('lets an experience that owns its remote matrix use Left for button focus instead of exit',async()=>{
 const mounted={id:'jeopardy:remote-navigation',definitionId:'jeopardy:remote-navigation',game:'jeopardy',setId:'remote-navigation',presenter_id:'jeopardy-board',setup:'none',setupProfile:{kind:'none'},valid:true};
 fetchBoot.mockResolvedValue({config,sets:[mounted]});
 render(<PartyGamesApp definitionId="jeopardy:remote-navigation"/>);
 await screen.findByRole('button',{name:'Increase wager'});
 fireEvent.keyDown(window,{key:'ArrowRight'});
 expect(screen.getByRole('button',{name:'Increase wager'})).toHaveFocus();
 fireEvent.keyDown(window,{key:'ArrowLeft'});
 expect(screen.queryByRole('dialog',{name:'Leave game?'})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Decrease wager'})).toHaveFocus();
 fireEvent.keyDown(window,{key:'Escape'});
 expect(screen.getByRole('dialog',{name:'Leave game?'})).toBeVisible();
});

const jeopardySet={id:'jeopardy:night',definitionId:'jeopardy:night',game:'jeopardy',setId:'night',presenter_id:'jeopardy-board',setup:'none',setupProfile:{kind:'none'},competition:true,valid:true};
const attached=(id,status='active')=>({header:{session_id:id,experience:{id:'jeopardy'},seats:[],status},state:{competition:true},...(status==='complete'?{result:{outcome:{kind:'completed'},scores:[]}}:{})});
it.each(['active','complete'])('follows host restart from %s and completes replacement',async status=>{
 window.history.replaceState({},'','/screens/living-room/party-games/jeopardy:night?session=old');
 fetchBoot.mockResolvedValueOnce({config,sets:[jeopardySet],attachedSession:attached('old',status)}).mockResolvedValueOnce({config,sets:[jeopardySet],attachedSession:attached('diagnostic:new')});
 render(<PartyGamesApp definitionId="jeopardy:night"/>);
 if(status==='active') {await screen.findByRole('button',{name:'Complete old'});fireEvent.keyDown(window,{key:'Escape'});await screen.findByRole('dialog');}else await screen.findByTestId('results');
 act(()=>socket.handler({kind:'session-restarted',sessionId:'unrelated',replacementSessionId:'ignored'}));expect(fetchBoot).toHaveBeenCalledTimes(1);
 act(()=>socket.handler({kind:'session-restarted',sessionId:'old',replacementSessionId:'diagnostic:new'}));
 const completeNew=await screen.findByRole('button',{name:'Complete diagnostic:new'});
 // The active session is persisted by an effect after the new session renders.
 await waitFor(()=>expect(window.localStorage.getItem('party-games:jeopardy:night:active-session')).toBe('diagnostic:new'));
 fireEvent.click(completeNew);await screen.findByTestId('results');
 expect(screen.queryByRole('dialog')).toBeNull();expect(fetchBoot).toHaveBeenLastCalledWith({diagnosticSessionId:'diagnostic:new',sessionId:null});
 expect(new URLSearchParams(window.location.search).get('diagnostic_session')).toBe('diagnostic:new');
});
it('keeps other game QR while Jeopardy owns its lobby QR and disconnect copy',async()=>{
 socket.connected=false;fetchBoot.mockResolvedValue({config,sets:[jeopardySet],attachedSession:attached('old')});
 const view=render(<PartyGamesApp definitionId="jeopardy:night"/>);await screen.findByRole('button',{name:'Complete old'});
 expect(screen.queryByRole('img',{name:/Scan/})).toBeNull();expect(screen.getByText('Host controls are unavailable. Reconnecting…')).toBeVisible();view.unmount();
 const other={...jeopardySet,id:'charades:family',definitionId:'charades:family',game:'charades',presenter_id:'charades-stage'};
 fetchBoot.mockResolvedValue({config,sets:[other],attachedSession:{...attached('other'),header:{session_id:'other',experience:{id:'charades'},seats:[]}}});
 render(<PartyGamesApp definitionId="charades:family"/>);await screen.findByRole('button',{name:'Complete other'});expect(screen.getByRole('img',{name:/Scan/})).toBeVisible();
});

it.each(['active','complete'])('transfers same-team physical buzzer bindings from %s before restart remount', async status => {
  window.history.replaceState({}, '', '/screens/living-room/party-games/jeopardy:night?session=old');
  const seats = [{id:'red',name:'Red'}];
  const bindings = { 'gamepad:0:button:0': 'red' };
  window.localStorage.setItem('party-games:buzzers:old', JSON.stringify(bindings));
  fetchBoot.mockResolvedValueOnce({config, sets:[jeopardySet], attachedSession:{...attached('old',status),header:{...attached('old',status).header,seats}}})
    .mockResolvedValueOnce({config, sets:[jeopardySet], attachedSession:{...attached('new'),header:{...attached('new').header,seats}}});
  render(<PartyGamesApp definitionId="jeopardy:night" />);
  if (status === 'active') await screen.findByRole('button', {name:'Complete old'});
  else await screen.findByTestId('results');
  act(() => socket.handler({kind:'session-restarted',sessionId:'old',replacementSessionId:'new'}));
  await screen.findByRole('button', {name:'Complete new'});
  expect(JSON.parse(window.localStorage.getItem('party-games:buzzers:new'))).toEqual(bindings);
  expect(window.localStorage.getItem('party-games:buzzers:old')).toBeNull();
});
it('completed Jeopardy leaves game restart with the phone host', async () => {
  fetchBoot.mockResolvedValue({config,sets:[jeopardySet],attachedSession:attached('old','complete')});
  render(<PartyGamesApp definitionId="jeopardy:night" />);
  await screen.findByTestId('results');
  expect(screen.queryByRole('button',{name:'Play another game'})).toBeNull();
  expect(screen.getByRole('button',{name:'Exit Party Games'})).toBeVisible();
});

it('recovers an old bookmarked TV session at boot and transfers its saved hardware roles', async () => {
  window.history.replaceState({}, '', '/screens/living-room/party-games/jeopardy:night?session=old');
  const seats = [{ id: 'red', name: 'Red' }];
  window.localStorage.setItem('party-games:buzzers:old', JSON.stringify({ 'key:1': 'red' }));
  const old = { ...attached('old'), header: { ...attached('old').header, seats }, replacementSessionId: 'new' };
  fetchBoot.mockResolvedValueOnce({ config, sets: [jeopardySet], attachedSession: old })
    .mockResolvedValueOnce({ config, sets: [jeopardySet], attachedSession: { ...attached('new'), header: { ...attached('new').header, seats } } });
  render(<PartyGamesApp definitionId="jeopardy:night" />);
  await screen.findByRole('button', { name: 'Complete new' });
  expect(JSON.parse(window.localStorage.getItem('party-games:buzzers:new'))).toEqual({ 'key:1': 'red' });
  expect(new URLSearchParams(window.location.search).get('session')).toBe('new');
});
it('reconciles a missed restart on WebSocket reconnect', async () => {
  window.history.replaceState({}, '', '/screens/living-room/party-games/jeopardy:night?session=old');
  fetchBoot.mockResolvedValueOnce({ config, sets: [jeopardySet], attachedSession: attached('old') })
    .mockResolvedValueOnce({ config, sets: [jeopardySet], attachedSession: attached('new') });
  fetchSession.mockResolvedValue({ ...attached('old'), replacementSessionId: 'new' });
  const view = render(<PartyGamesApp definitionId="jeopardy:night" />);
  await screen.findByRole('button', { name: 'Complete old' });
  socket.connected = false; view.rerender(<PartyGamesApp definitionId="jeopardy:night" />);
  socket.connected = true; view.rerender(<PartyGamesApp definitionId="jeopardy:night" />);
  await screen.findByRole('button', { name: 'Complete new' });
  expect(fetchSession).toHaveBeenCalledWith('old');
});

it('passes a same-session reconnect snapshot to the mounted experience', async () => {
  window.history.replaceState({}, '', '/screens/living-room/party-games/jeopardy:night?session=old');
  fetchBoot.mockResolvedValueOnce({ config, sets: [jeopardySet], attachedSession: attached('old') });
  fetchSession.mockResolvedValue({ ...attached('old'), header: { ...attached('old').header, revision: 4 }, state: { phase: 'recovered' } });
  const view = render(<PartyGamesApp definitionId="jeopardy:night" />);
  await screen.findByRole('button', { name: 'Complete old' });
  socket.connected = false; view.rerender(<PartyGamesApp definitionId="jeopardy:night" />);
  socket.connected = true; view.rerender(<PartyGamesApp definitionId="jeopardy:night" />);
  expect(await screen.findByTestId('reconciled-session')).toHaveTextContent('4:recovered');
  expect(fetchSession).toHaveBeenCalledTimes(1);
});

it('rejects an explicit URL attachment for a different requested pack', async () => {
  window.history.replaceState({}, '', '/screens/living-room/party-games/jeopardy:night?session=other');
  fetchBoot.mockResolvedValue({ config, sets: [jeopardySet], attachedSession: { ...attached('other'), diagnostic: { definition_id: 'jeopardy:another' } } });
  render(<PartyGamesApp definitionId="jeopardy:night" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('different game definition');
  expect(createSession).not.toHaveBeenCalled();
});

it('Retry after a failed reconnect read attaches the newly created current session and its replacement', async () => {
  fetchBoot.mockResolvedValueOnce({ config, sets: [jeopardySet] });
  fetchSession.mockRejectedValueOnce(new Error('reconnect read failed'));
  const view = render(<PartyGamesApp definitionId="jeopardy:night" />);
  await screen.findByRole('button', { name: 'Complete session-one' });
  expect(fetchBoot).toHaveBeenNthCalledWith(1, { diagnosticSessionId: null, sessionId: null });
  socket.connected = false; view.rerender(<PartyGamesApp definitionId="jeopardy:night" />);
  socket.connected = true; view.rerender(<PartyGamesApp definitionId="jeopardy:night" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('reconnect read failed');
  fetchBoot.mockResolvedValueOnce({ config, sets: [jeopardySet], attachedSession: { ...attached('session-one'), replacementSessionId: 'new' } })
    .mockResolvedValueOnce({ config, sets: [jeopardySet], attachedSession: attached('new') });
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByRole('button', { name: 'Complete new' });
  expect(fetchBoot).toHaveBeenNthCalledWith(2, { diagnosticSessionId: null, sessionId: 'session-one' });
  expect(fetchBoot).toHaveBeenNthCalledWith(3, { diagnosticSessionId: null, sessionId: 'new' });
  expect(createSession).toHaveBeenCalledTimes(1);
});


it.each(['session=saved', 'diagnostic_session=diagnostic:saved'])(
 'force resets a resumed Charades session after confirmation (%s)', async query => {
  window.history.replaceState({}, '', `/screens/living-room/menu-a/charades?${query}&return_to=%2Fscreens%2Fliving-room%2Fmenu-a`);
  const oldId = query.startsWith('diagnostic') ? 'diagnostic:saved' : 'saved';
  const seats = [{ id:'b', name:'Bob', members:[config.household_members[1]] }];
  const key = 'party-games:charades:family:active-session';
  window.localStorage.setItem(key, oldId);
  fetchBoot.mockImplementation(async attachment => attachment.sessionId || attachment.diagnosticSessionId
   ? {config, sets, attachedSession:{header:{session_id:oldId,experience:{id:'charades'},seats},state:{competition:false}}}
   : {config,sets});
  let resolveCreation;
  createSession.mockImplementationOnce(() => new Promise(resolve => {resolveCreation=resolve;}));
  render(<React.StrictMode><PartyGamesApp definitionId="charades:family" /></React.StrictMode>);
  await screen.findByRole('button',{name:`Complete ${oldId}`});
  fireEvent.click(screen.getByRole('button',{name:'Force reset'}));
  expect(await screen.findByRole('dialog',{name:'Reset Charades?'})).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Keep playing'}));
  expect(createSession).not.toHaveBeenCalled();
  expect(window.localStorage.getItem(key)).toBe(oldId);
  fireEvent.click(screen.getByRole('button',{name:'Force reset'}));
  fireEvent.click(screen.getByRole('button',{name:'Confirm reset'}));
  await waitFor(()=>expect(createSession).toHaveBeenCalledTimes(1));
  expect(createSession.mock.calls[0][0]).toMatchObject({definitionId:'charades:family',seats});
  expect(screen.queryByRole('button',{name:`Complete ${oldId}`})).toBeNull();
  expect(window.localStorage.getItem(key)).toBeNull();
  expect(new URLSearchParams(window.location.search).has('session')).toBe(false);
  expect(new URLSearchParams(window.location.search).has('diagnostic_session')).toBe(false);
  await act(async()=>resolveCreation({header:{session_id:'fresh'}}));
  await screen.findByRole('button',{name:'Complete fresh'});
  expect(window.localStorage.getItem(key)).toBe('fresh');
  expect(new URLSearchParams(window.location.search).get('session')).toBe('fresh');
 });

it('force reset recovers an explicit session that fails to load', async()=>{
 window.history.replaceState({},'', '/screens/living-room/menu-a/charades?session=broken&return_to=%2Fscreens%2Fliving-room%2Fmenu-a');
 fetchBoot.mockRejectedValueOnce(new Error('Session cannot load')).mockResolvedValue({config,sets});
 render(<PartyGamesApp definitionId="charades:family" />);
 await screen.findByRole('alert');
 fireEvent.click(screen.getByRole('button',{name:'Force reset'}));
 fireEvent.click(screen.getByRole('button',{name:'Confirm reset'}));
 await screen.findByRole('button',{name:'Start with 2 players'});
 expect(fetchBoot).toHaveBeenLastCalledWith({diagnosticSessionId:null,sessionId:null});
 fireEvent.click(screen.getByRole('button',{name:'Start with 2 players'}));
 await screen.findByRole('button',{name:'Complete session-one'});
});


it('retries fresh creation after a reset without resurrecting the old session', async()=>{
 const seats=[{id:'a',name:'Alice',members:[config.household_members[0]]}];
 window.history.replaceState({},'', '/screens/living-room/menu-a/charades?session=old&return_to=%2Fscreens%2Fliving-room%2Fmenu-a');
 fetchBoot.mockImplementation(async attachment=>attachment.sessionId
  ? {config,sets,attachedSession:{header:{session_id:'old',experience:{id:'charades'},seats},state:{competition:false}}}
  : {config,sets});
 createSession.mockRejectedValueOnce(new Error('Creation offline')).mockResolvedValueOnce({header:{session_id:'fresh'}});
 render(<PartyGamesApp definitionId="charades:family" />);
 await screen.findByRole('button',{name:'Complete old'});
 fireEvent.click(screen.getByRole('button',{name:'Force reset'}));
 fireEvent.click(screen.getByRole('button',{name:'Confirm reset'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Creation offline');
 fireEvent.click(screen.getByRole('button',{name:'Retry'}));
 await screen.findByRole('button',{name:'Complete fresh'});
 expect(createSession).toHaveBeenCalledTimes(2);
 expect(createSession.mock.calls[1][0].seats).toEqual(seats);
 expect(fetchBoot).toHaveBeenLastCalledWith({diagnosticSessionId:null,sessionId:null});
});
it('resumes an explicit session despite an outdated configured roster', async()=>{
 window.history.replaceState({},'','/screens/living-room/party-games/charades:menu-a?return_to=%2Fscreens%2Fliving-room%2Fmenu-a&session=old-game');
 const currentSet={...sets[0],id:'charades:menu-a',definitionId:'charades:menu-a',setId:'menu-a',launch:{autostart:true,participants:['a','b','guest:visitor']}};
 const currentConfig={...config,named_guests:[{id:'guest:visitor',name:'Visitor',avatar:'/portrait'}]};
 fetchBoot.mockResolvedValueOnce({config:currentConfig,sets:[currentSet],attachedSession:{header:{session_id:'old-game',participants:[{id:'a'},{id:'b'}]},state:{charades_history_policy:'recorded'}}}).mockResolvedValue({config:currentConfig,sets:[currentSet]});
 render(<PartyGamesApp appPath="charades:menu-a"/>);
 await screen.findByRole('button',{name:'Complete old-game'});
 expect(createSession).not.toHaveBeenCalled();
 expect(new URLSearchParams(window.location.search).get('session')).toBe('old-game');
 expect(new URLSearchParams(window.location.search).get('return_to')).toBe('/screens/living-room/menu-a');
});

const launchOf=(participants,sessionId='game:one')=>({payload:{source:null,participants,parameters:null,returnTo:null},runtimeRef:{provider:'gaming',id:sessionId},onComplete:vi.fn(),onExit:vi.fn()});
it('attaches the launched session in StrictMode without creating or resolving household players', async()=>{
 const itemLaunch=launchOf([{ref:'user:guest-1',display:{name:'Guest',avatar:null}}]);
 window.history.replaceState({},'','/screens/living-room/menu-a?participants=a');
 window.localStorage.setItem('party-games:charades:family:active-session','stale');
 fetchBoot.mockResolvedValue({config,sets:[{...sets[0],launch:{autostart:true,participants:['a']}}],attachedSession:{header:{session_id:'game:one',artifacts:{rules_definition:{id:'charades:family'}},experience:{id:'charades',version:1},participants:[{id:'guest-1',name:'Guest',avatar:null,identity:{kind:'user',id:'guest-1'}}],launch:{participant_launch:{schema:'participant-session-attachment/v1',source_ref:{schema:'participant-launch-ref/v1',provider:'agenda',ref:'opaque'},launch_id:'launch-one',snapshot_hash:'hash-one',consumer:{...PARTY_GAMES_PARTICIPANT_KEY.consumer}}},seats:[{id:'guest-1',name:'Guest'}]},definition:{experience:{id:'charades',version:1},competition:false},state:{competition:false}}});
 render(<React.StrictMode><PartyGamesApp itemLaunch={itemLaunch}/></React.StrictMode>);
 fireEvent.click(await screen.findByRole('button',{name:'Complete game:one'}));
 expect(screen.queryByTestId('attached-seats')).toBeNull();
 expect(createSession).not.toHaveBeenCalled();
 expect(fetchBoot).toHaveBeenCalledWith({diagnosticSessionId:null,sessionId:'game:one'});
 // The end of the game is reported once, through the contract.
 await waitFor(()=>expect(itemLaunch.onComplete).toHaveBeenCalledTimes(1));
 expect(itemLaunch.onComplete.mock.calls[0][0]).toEqual({outcome:{kind:'completed'},scores:[]});
});

it('fails closed on mixed launch and explicit session links',async()=>{
 window.history.replaceState({},'','/screens/living-room/party-games/charades:family?session=other');
 fetchBoot.mockResolvedValue({config,sets,attachedSession:{header:{session_id:'game:one',artifacts:{rules_definition:{id:'charades:family'}},participants:[],launch:{participant_launch:{schema:'participant-session-attachment/v1',source_ref:{schema:'participant-launch-ref/v1',provider:'agenda',ref:'opaque'},launch_id:'launch',snapshot_hash:'hash',consumer:{...PARTY_GAMES_PARTICIPANT_KEY.consumer}}}},state:{}}});
 render(<PartyGamesApp itemLaunch={launchOf([])}/>);
 expect(await screen.findByRole('alert')).toHaveTextContent('identity does not match');
 expect(createSession).not.toHaveBeenCalled();
});
it('resumes a source session from its durable URL and keeps the dated return',async()=>{
 window.history.replaceState({},'','/screens/living-room/party-games/charades:family?session=game%3Aone&participants=a');
 fetchBoot.mockResolvedValue({config,sets:[{...sets[0],launch:{autostart:true,participants:['a']}}],attachedSession:{header:{session_id:'game:one',experience:{id:'charades',version:1},artifacts:{rules_definition:{id:'charades:family'}},participants:[{id:'guest-1',name:'Guest',avatar:null,identity:{kind:'user',id:'guest-1'}}],seats:[{id:'guest-1'}],launch:{participant_launch:{schema:'participant-session-attachment/v1',source_ref:{schema:'participant-launch-ref/v1',provider:'agenda',ref:'opaque'},launch_id:'launch',snapshot_hash:'hash',consumer:{...PARTY_GAMES_PARTICIPANT_KEY.consumer},return_to:{kind:'content',content_id:'agenda:s/plans/old',item_uid:'item'}}}},definition:{experience:{id:'charades',version:1},competition:false},state:{competition:false}}});
 render(<PartyGamesApp definitionId="charades:family"/>);
 await screen.findByRole('button',{name:'Complete game:one'});
 const query=new URLSearchParams(window.location.search);
 expect(query.get('return_to')).toBe('/screens/living-room?list=agenda%3As%2Fplans%2Fold&focus_uid=item');
 expect(query.has('participants')).toBe(false); expect(createSession).not.toHaveBeenCalled();
});
it('mounts the registered production experience from a ready result and attaches its session',async()=>{
 const {participantBrowserRegistry,ItemExperienceHost}=await import('../../../../../frontend/src/composition/participants/index.js');
 const result={schema:'participant-launch-result/v1',kind:'ready',launch_id:'l',snapshot_hash:'h',consumer:{...PARTY_GAMES_PARTICIPANT_KEY.consumer},participant_context:{schema:'participant-context/v1',context_id:'pc_test',scope:{provider:'agenda',id:'plan',revision:1},participants:[{key:'one',participant_id:'guest-1',identity:{kind:'user',id:'guest-1'},display:{name:'Guest',avatar:null}}]},runtime_ref:{provider:'gaming',id:'game:one'},output:{schema:PARTY_GAMES_PARTICIPANT_KEY.outputSchema,data:{session_id:'game:one',definition_id:'charades:family'}}};
 fetchBoot.mockResolvedValue({config,sets,attachedSession:{header:{session_id:'game:one',experience:{id:'charades',version:1},artifacts:{rules_definition:{id:'charades:family'}},participants:[{id:'guest-1',name:'Guest',avatar:null,identity:{kind:'user',id:'guest-1'}}],seats:[{id:'guest-1'}],launch:{participant_launch:{schema:'participant-session-attachment/v1',launch_id:'l',snapshot_hash:'h',consumer:{...PARTY_GAMES_PARTICIPANT_KEY.consumer}}}},definition:{experience:{id:'charades',version:1},competition:false},state:{competition:false}}});
 render(<ItemExperienceHost mount={participantBrowserRegistry.resolve(result)} result={result} onExit={()=>{}}/>);
 await screen.findByRole('button',{name:'Complete game:one'});expect(createSession).not.toHaveBeenCalled();
});
it('rejects a malformed ready result before booting any session',async()=>{
 const {participantBrowserRegistry,ItemExperienceHost}=await import('../../../../../frontend/src/composition/participants/index.js');
 const result={schema:'participant-launch-result/v1',kind:'ready',consumer:{...PARTY_GAMES_PARTICIPANT_KEY.consumer},output:{schema:PARTY_GAMES_PARTICIPANT_KEY.outputSchema,data:{session_id:'game:one'}}};
 render(<ItemExperienceHost mount={participantBrowserRegistry.resolve(result)} result={result} onExit={()=>{}}/>);
 expect(screen.getByRole('alert')).toHaveTextContent('unavailable');expect(fetchBoot).not.toHaveBeenCalled();expect(createSession).not.toHaveBeenCalled();
});
it('rejects a launch mixed with a different explicit definition',async()=>{
 fetchBoot.mockResolvedValue({config,sets,attachedSession:{header:{session_id:'game:one',artifacts:{rules_definition:{id:'charades:family'}},participants:[],launch:{participant_launch:{schema:'participant-session-attachment/v1',launch_id:'l',snapshot_hash:'h',consumer:{...PARTY_GAMES_PARTICIPANT_KEY.consumer}}}},state:{}}});
 render(<PartyGamesApp definitionId="charades:other" itemLaunch={launchOf([])}/>);
 expect(await screen.findByRole('alert')).toHaveTextContent('different game definition');expect(createSession).not.toHaveBeenCalled();
});
it('renders a frozen explicit session when its definition is absent from the current catalog',async()=>{
 window.history.replaceState({},'','/screens/living-room/party-games/charades:family?session=game%3Aone');
 fetchBoot.mockResolvedValue({config,sets:[],attachedSession:{header:{session_id:'game:one',experience:{id:'charades',version:1},artifacts:{rules_definition:{id:'charades:family'}},participants:[],seats:[{id:'saved-seat'}],launch:{participant_launch:{schema:'participant-session-attachment/v1',launch_id:'l',snapshot_hash:'h',consumer:{...PARTY_GAMES_PARTICIPANT_KEY.consumer}}}},definition:{experience:{id:'charades',version:1},competition:false},state:{competition:false}}});
 render(<PartyGamesApp definitionId="charades:family"/>);
 await screen.findByRole('button',{name:'Complete game:one'});expect(screen.getByTestId('attached-seats')).toHaveTextContent('saved-seat');expect(createSession).not.toHaveBeenCalled();
});
it('exits a standalone saved source session to its stored dated target and UID, ignoring ambient return',async()=>{
 window.history.replaceState({},'','/app/party-games/charades:family?session=game%3Aone&return_to=%2Funrelated');
 const replace=vi.spyOn(window.location,'replace').mockImplementation(()=>{});
 fetchBoot.mockResolvedValue({config,sets:[],attachedSession:{header:{session_id:'game:one',experience:{id:'charades',version:1},artifacts:{rules_definition:{id:'charades:family'}},participants:[],seats:[],launch:{participant_launch:{schema:'participant-session-attachment/v1',launch_id:'l',snapshot_hash:'h',consumer:{...PARTY_GAMES_PARTICIPANT_KEY.consumer},return_to:{kind:'content',content_id:'agenda:s/plans/p',item_uid:'saved'}}}},definition:{experience:{id:'charades',version:1},competition:false},state:{competition:false}}});
 render(<PartyGamesApp definitionId="charades:family" clear={vi.fn()}/>);
 await screen.findByRole('button',{name:'Complete game:one'});
 expect(new URLSearchParams(window.location.search).get('return_to')).toBe('/tv?list=agenda%3As%2Fplans%2Fp&focus_uid=saved');
 fireEvent.keyDown(window,{key:'Escape'});fireEvent.click(await screen.findByRole('button',{name:'Leave game'}));
 expect(replace).toHaveBeenCalledWith('/tv?list=agenda%3As%2Fplans%2Fp&focus_uid=saved');
});

it('list item clue modes seed the lobby and go to the session as its presentation',async()=>{
 const info=vi.fn();
 const Logger=await import('@/lib/logging/Logger.js');
 const real=Logger.default();
 vi.spyOn(Logger,'default').mockReturnValue({...real,child:()=>({...real.child({}),info})});
 render(<React.StrictMode><AppContainer open={{app:'party-games/charades:family',params:{autostart:true,participants:['b','a'],clue_modes:{a:'reader',ghost:'image',b:'video'}}}} clear={()=>{}}/></React.StrictMode>);
 expect(await screen.findByRole('button',{name:'Alice clues: Read to me'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Start with 2 players'}));
 await screen.findByRole('button',{name:'Complete session-one'});
 expect(createSession).toHaveBeenCalledTimes(1);
 expect(createSession.mock.calls[0][0]).toMatchObject({definitionId:'charades:family',seats:[{id:'a'},{id:'b'}],presentation:{schema:'charades-presentation/v1',by_participant:{a:'reader',b:'text'}}});
 const applied=info.mock.calls.filter(([event])=>event==='party-games.item-params-applied');
 expect(applied).toEqual([['party-games.item-params-applied',{definitionId:'charades:family',presentationModeCount:3}]]);
});
it('every seat gets the default presentation when no mode is picked',async()=>{
 render(<PartyGamesApp definitionId="charades:family" params={{autostart:true,participants:['a']}}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Start with 2 players'}));
 await screen.findByRole('button',{name:'Complete session-one'});
 expect(createSession.mock.calls[0][0].presentation).toEqual({schema:'charades-presentation/v1',by_participant:{a:'text',b:'text'}});
});
it('resumes a saved session seated from item participants that differ from the catalog launch',async()=>{
 window.localStorage.setItem('party-games:charades:family:active-session','saved');
 const catalog=[{...sets[0],launch:{autostart:true,participants:['a']}}];
 fetchBoot.mockResolvedValueOnce({config,sets:catalog,attachedSession:{header:{session_id:'saved',experience:{id:'charades'},participants:[{id:'b'},{id:'a'}],seats:[{id:'b',members:[config.household_members[1]]},{id:'a',members:[config.household_members[0]]}]},state:{competition:false}}}).mockResolvedValue({config,sets:catalog});
 render(<PartyGamesApp definitionId="charades:family" params={{autostart:true,participants:['b','a']}}/>);
 await screen.findByRole('button',{name:'Complete saved'});
 expect(createSession).not.toHaveBeenCalled();expect(fetchBoot).toHaveBeenCalledTimes(1);
});
it('resumes a saved session whose roster differs from the catalog when the URL turns autostart off',async()=>{
 window.localStorage.setItem('party-games:charades:family:active-session','saved');
 const catalog=[{...sets[0],launch:{autostart:true,participants:['a']}}];
 fetchBoot.mockResolvedValueOnce({config,sets:catalog,attachedSession:{header:{session_id:'saved',experience:{id:'charades'},participants:[{id:'b'}],seats:[{id:'b',members:[config.household_members[1]]}]},state:{competition:false}}}).mockResolvedValue({config,sets:catalog});
 render(<PartyGamesApp definitionId="charades:family?autostart=false"/>);
 await screen.findByRole('button',{name:'Complete saved'});
 expect(createSession).not.toHaveBeenCalled();expect(fetchBoot).toHaveBeenCalledTimes(1);
});
it('says no party games are set up when there are none', async()=>{
 fetchBoot.mockResolvedValue({config,sets:[]});
 render(<PartyGamesApp/>);
 expect(await screen.findByText('No party games are set up yet.')).toBeInTheDocument();
});
// Opened by name only, as a show or a remote does: no list item, so no params.
it('deals each person their household clue level when the game is opened by name only', async()=>{
 fetchBoot.mockResolvedValue({config:{...config,household_members:[...config.household_members,{id:'c',name:'Cara'}],per_person:{clue_modes:{a:'image',b:'reader'}}},sets});
 render(<PartyGamesApp definitionId="charades:family" dismiss={()=>{}}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Start with 3 players'}));
 await screen.findByRole('button',{name:'Complete session-one'});
 const {seats,presentation,presentationField}=createSession.mock.calls[0][0];
 expect(presentation.by_participant).toEqual({a:'image',b:'reader',c:'text'});
 // The same setup, through the rules that deal the clues.
 const pool=(kind,extra)=>Array.from({length:3},(_,i)=>({id:`${kind}-${i}`,activity:'charades',prompt:`${kind} ${i}`,...extra}));
 const definition={id:'levels',version:1,activities:['charades'],challenge_selection:'seeded',rounds:1,timer_ms:60000,clues_per_turn:1,correct_points:1,competition:false,turn_selection:'seeded-rounds',
  challenges:[...pool('text',{}),...pool('reader',{category:'early-reader'}),...pool('image',{decoder:{image:'/x.svg'}})]};
 const people=seats.map(seat=>({id:seat.id,display_name:seat.name}));
 const state=activityPartyRuleModule.createInitialState(definition,{participants:people,seats:people,seed:7,setup:{[presentationField]:presentation}});
 const dealt=Object.fromEntries(state.turn_order.map((id,turn)=>[id,definition.challenges[state.challenge_order[turn]].id.split('-')[0]]));
 expect(dealt).toEqual({a:'image',b:'reader',c:'text'});
});
it('shows the household levels in the lobby, where the host can still change them', async()=>{
 fetchBoot.mockResolvedValue({config:{...config,per_person:{clue_modes:{a:'image',b:'reader'}}},sets});
 render(<PartyGamesApp definitionId="charades:family" dismiss={()=>{}}/>);
 expect(await screen.findByRole('button',{name:'Alice clues: Pictures'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Bob clues: Read to me'}));
 fireEvent.click(screen.getByRole('button',{name:'Bob clues: Pictures'}));
 fireEvent.click(screen.getByRole('button',{name:'Start with 2 players'}));
 await screen.findByRole('button',{name:'Complete session-one'});
 expect(createSession.mock.calls[0][0].presentation.by_participant).toEqual({a:'image',b:'text'});
});
it('lets a list item override the household level for one launch', async()=>{
 fetchBoot.mockResolvedValue({config:{...config,per_person:{clue_modes:{a:'image',b:'reader'}}},sets});
 render(<PartyGamesApp definitionId="charades:family" params={{clue_modes:{b:'image'}}} dismiss={()=>{}}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Start with 2 players'}));
 await screen.findByRole('button',{name:'Complete session-one'});
 expect(createSession.mock.calls[0][0].presentation.by_participant).toEqual({a:'image',b:'image'});
});
