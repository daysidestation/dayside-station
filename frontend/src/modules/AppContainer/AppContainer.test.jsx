import {it,expect,vi} from 'vitest';
vi.mock('../../../../__app_modules/household/supervision/browser/index.js',()=>import('../../../../__app_modules/household/supervision/browser/ActivityScope.jsx'));
import {parseAppInput} from './AppContainer.jsx';
it('preserves the complete app parameter after the first slash',()=>{
 expect(parseAppInput('fake/one/two')).toEqual({app:'fake',param:'one/two'});
});

it('only supplies the item launch to an explicitly matching app registration',async()=>{
 const {itemLaunchPropsForApp}=await import('./AppContainer.jsx');
 const result={schema:'participant-launch-result/v1',kind:'ready',launch_id:'l1',runtime_ref:{provider:'runtime-a',id:'run-1'},consumer:{id:'neutral',version:1},output:{schema:'neutral/v1',data:{}}};
 expect(itemLaunchPropsForApp({},result)).toEqual({});
 const props=itemLaunchPropsForApp({participantLaunch:{consumer:{id:'neutral',version:1},outputSchema:'neutral/v1'}},result,{onExit:()=>{}});
 expect(Object.keys(props)).toEqual(['itemLaunch']);
 expect(Object.keys(props.itemLaunch).sort()).toEqual(['onComplete','onExit','payload','runtimeRef']);
 expect(props.itemLaunch.runtimeRef).toEqual({provider:'runtime-a',id:'run-1'});
 expect(itemLaunchPropsForApp({participantLaunch:{consumer:{id:'neutral',version:2},outputSchema:'neutral/v1'}},result)).toEqual({});
 expect(itemLaunchPropsForApp({participantLaunch:{consumer:{id:'neutral',version:1},outputSchema:'neutral/v1'}},{...result,runtime_ref:undefined})).toEqual({});
});

it('renders registered apps with the item launch only for the matching item type',async()=>{
 const React=await import('react');const {render,screen,cleanup}=await import('@testing-library/react');
 const {default:AppContainer}=await import('./AppContainer.jsx');
 const Aware=({itemLaunch,definitionId})=>React.createElement('div',null,`${definitionId}:${itemLaunch?.runtimeRef.id || 'none'}`);
 const Ordinary=({itemLaunch})=>React.createElement('div',null,itemLaunch ? 'unexpected context' : 'ordinary');
 const awareEntry={component:async()=>({default:Aware}),param:{name:'definitionId'},participantLaunch:{consumer:{id:'neutral',version:1},outputSchema:'neutral/v1'}};
 const ordinaryEntry={component:async()=>({default:Ordinary})};
 const registrySpy=vi.spyOn(await import('../../lib/appRegistry.js'),'getApp').mockImplementation(id=>id==='aware'?awareEntry:ordinaryEntry);
 const result={schema:'participant-launch-result/v1',kind:'ready',launch_id:'l1',runtime_ref:{provider:'runtime-a',id:'run-1'},consumer:{id:'neutral',version:1},output:{schema:'neutral/v1',data:{}}};
 const view=render(React.createElement(AppContainer,{open:'aware/example',participantLaunch:result,clear:()=>{}}));expect(await screen.findByText('example:run-1')).toBeTruthy();
 view.rerender(React.createElement(AppContainer,{open:'ordinary',participantLaunch:result,clear:()=>{}}));expect(await screen.findByText('ordinary')).toBeTruthy();cleanup();registrySpy.mockRestore();
});

it('tells the app it is shown in a preview only when asked', async () => {
  const React = await import('react');
  const { render, screen, cleanup } = await import('@testing-library/react');
  const { default: AppContainer } = await import('./AppContainer.jsx');
  const { useIsPreview } = await import('./PreviewContext.js');
  const Probe = () => React.createElement('div', null, useIsPreview() ? 'preview' : 'live');
  const entry = { component: async () => ({ default: Probe }) };
  const registry = await import('../../lib/appRegistry.js');
  const registrySpy = vi.spyOn(registry, 'getApp').mockImplementation(() => entry);
  const view = render(React.createElement(AppContainer, { open: 'probe', clear: () => {}, preview: true }));
  expect(await screen.findByText('preview')).toBeTruthy();
  view.rerender(React.createElement(AppContainer, { open: 'probe', clear: () => {} }));
  expect(await screen.findByText('live')).toBeTruthy();
  cleanup();
  registrySpy.mockRestore();
});

it('waits for a station app grant and unmounts on a denied sibling', async () => {
  const React = await import('react');
  const { render, screen, cleanup } = await import('@testing-library/react');
  const { RoomContext } = await import('../../composition/screens/RoomContext.js');
  const { default: AppContainer } = await import('./AppContainer.jsx');
  const room = { householdId: 'one', stationId: 'den' };
  const api = vi.spyOn(await import('../../lib/api.mjs'), 'DaysideAPI')
    .mockResolvedValueOnce({ ...room, appId: 'keycode' }).mockRejectedValueOnce(new Error('Denied'));
  const component = vi.fn(async () => ({ default: () => React.createElement('div', null, 'mounted') }));
  const registry = vi.spyOn(await import('../../lib/appRegistry.js'), 'getApp').mockReturnValue({ component });
  const tree = open => React.createElement(RoomContext.Provider, { value: room },
    React.createElement(AppContainer, { open, clear: () => {} }));
  try {
    const view = render(tree('keycode'));
    expect(await screen.findByText('mounted')).toBeTruthy();
    view.rerender(tree('bank'));
    expect(screen.queryByText('mounted')).toBeNull();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(api.mock.calls.map(([path]) => path)).toEqual(['api/v1/screens/den/apps/keycode', 'api/v1/screens/den/apps/bank']);
    expect(component).toHaveBeenCalledTimes(1);
  } finally { cleanup(); registry.mockRestore(); api.mockRestore(); }
});

it('says in words that an address names no app, and offers a way out', async () => {
  const React = await import('react');
  const { render, screen, cleanup, fireEvent } = await import('@testing-library/react');
  const { default: AppContainer } = await import('./AppContainer.jsx');
  const clear = vi.fn();
  try {
    const { container } = render(React.createElement(AppContainer, { open: { app: 'art' }, clear, standalone: true }));
    expect(screen.getByRole('heading').textContent).toBe('There is no app here');
    expect(container.textContent).toContain('No app is called “art”');
    expect(container.textContent).not.toContain('{');
    expect(screen.getByRole('link').getAttribute('href')).toBe('/');
    fireEvent.click(screen.getByRole('button'));
    expect(clear).toHaveBeenCalledTimes(1);
  } finally { cleanup(); }
});

it('gives an app on a page of its own the whole window, and leaves a screen to its own container', async () => {
  const React = await import('react');
  const { render, screen, cleanup } = await import('@testing-library/react');
  const { default: AppContainer } = await import('./AppContainer.jsx');
  const entry = { component: async () => ({ default: () => React.createElement('div', null, 'an app') }) };
  const registry = vi.spyOn(await import('../../lib/appRegistry.js'), 'getApp').mockReturnValue(entry);
  try {
    const page = render(React.createElement(AppContainer, { open: 'probe', clear: () => {}, standalone: true }));
    expect((await screen.findByText('an app')).parentElement.className).toBe('app-container-page');
    page.unmount();
    const { container } = render(React.createElement(AppContainer, { open: 'probe', clear: () => {} }));
    expect((await screen.findByText('an app')).parentElement).toBe(container);
  } finally { cleanup(); registry.mockRestore(); }
});

import React from 'react';
import { act, render, screen, cleanup, fireEvent } from '@testing-library/react';
import { afterEach } from 'vitest';
import * as rooms from '../../composition/screens/RoomContext.js';
import * as registry from '../../lib/appRegistry.js';
import AppContainer from './AppContainer.jsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function renderEntry({mode='remote',room=true,open='probe',entry={},child, ...props}={}) {
  const startMedia = vi.fn();
  const load = vi.fn(async () => ({default: child ?? function Probe({params}) {
    React.useEffect(() => { startMedia(); }, []);
    return <div>mounted {params?.name}</div>;
  }}));
  vi.spyOn(rooms,'useRoomApp').mockImplementation(() => room);
  vi.spyOn(registry,'getApp').mockReturnValue({component:load,...entry});
  const tree=()=><AppContainer mode={mode} open={open} {...props}/>;
  const view=render(tree());
  return {load,startMedia,view,setRoom: async value => {room=value;view.rerender(tree());}};
}

it('denies a remote launch before loading the child', async () => {
  const run=await renderEntry({mode:'remote',room:null});
  expect(run.load).not.toHaveBeenCalled();
  await run.setRoom(false);
  expect(run.load).not.toHaveBeenCalled();
  expect(run.startMedia).not.toHaveBeenCalled();
});

it('rejects malformed remote params before loading', async () => {
  const run=await renderEntry({open:{app:'probe',params:['bad']}});
  expect(run.load).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toBeTruthy();
});

it('admits a registered app omitted from menus and revokes it on explicit denial', async () => {
  const run=await renderEntry({open:{app:'probe',params:{name:'valid'}}});
  expect(await screen.findByText('mounted valid')).toBeTruthy();
  await run.setRoom(false);
  expect(screen.queryByText('mounted valid')).toBeNull();
});

import {usePresentation} from '../../../../__capabilities/screen-host/browser/runtime.mjs';
import {createAppHost, standaloneDestination} from './AppContainer.jsx';
import {ActivityScopeProvider} from '../../../../__app_modules/household/supervision/browser/ActivityScope.jsx';

it('uses history when possible and falls back to home on a direct link', () => {
  expect(standaloneDestination({length:1})).toBe('/');
  expect(standaloneDestination({length:2})).toBe(-1);
});

it('limits capabilities, restores a nested caller and delivers one guarded exit', async () => {
  const exit = vi.fn();
  const dispose = vi.fn();
  const save = Promise.withResolvers();
  const guard = vi.fn(() => save.promise);
  const Parent = () => {
    const {navigation, lifecycle, extra} = usePresentation();
    expect(lifecycle.revoke).toBeUndefined();
    expect(extra).toBeUndefined();
    return <button onClick={() => navigation.launch({id:'child', mode:'agenda', params:{name:'nested'}})}>launch</button>;
  };
  const Child = ({params,clear}) => {
    const {lifecycle} = usePresentation();
    React.useEffect(() => lifecycle.guard(guard), [lifecycle]);
    return <button onClick={() => clear('result')}>{params.name}</button>;
  };
  const entries = {
    parent:{component: async()=>({default:Parent})},
    child:{component: async()=>({default:Child})},
  };
  vi.spyOn(registry,'getApp').mockImplementation(id=>entries[id]);
  render(<React.StrictMode><AppContainer open="parent" clear={exit} bindings={{demo:{dispose},extra:1}}/></React.StrictMode>);
  const caller=await screen.findByText('launch');
  caller.focus();
  fireEvent.click(caller);
  const child=await screen.findByText('nested');
  expect(screen.queryByRole('button',{name:'launch'})).toBeNull();
  fireEvent.click(child);
  fireEvent.keyDown(window,{key:'Escape'});
  expect(guard).toHaveBeenCalledTimes(1);
  expect(screen.getByText('nested')).toBeTruthy();
  await act(async()=>save.resolve({allow:true}));
  expect(screen.queryByText('nested')).toBeNull();
  expect(screen.getByRole('button')).toBe(caller);
  expect(document.activeElement).toBe(caller);
  expect(exit).not.toHaveBeenCalled();
  await act(async()=>fireEvent.keyDown(window,{key:'Escape'}));
  expect(exit).toHaveBeenCalledTimes(1);
  expect(dispose).toHaveBeenCalledTimes(1);
});

it('keeps a guarded app on remote replacement veto and checks the new room first', async () => {
  const appHost = createAppHost();
  const guard=vi.fn(async()=>({allow:false}));
  function Child() {
    const {lifecycle}=usePresentation();
    React.useEffect(()=>lifecycle.guard(guard),[lifecycle]);
    return <div>guarded</div>;
  }
  const run=await renderEntry({appHost,child:Child});
  await screen.findByText('guarded');
  let outcome;
  await act(async()=>{outcome=appHost.replace('probe','remote');});
  expect(await outcome).toBe('blocked');
  expect(guard).toHaveBeenCalledTimes(1);
  expect(screen.getByText('guarded')).toBeTruthy();
  expect(run.load).toHaveBeenCalledTimes(1);
});

it('does not start an obsolete loader result or bypass declared modes',async()=>{
  const pending = Promise.withResolvers();
  const start = vi.fn(()=>null);
  const run=await renderEntry({entry:{component:()=>pending.promise}});
  await run.setRoom(false);
  await act(async()=>pending.resolve({default:start}));
  expect(start).not.toHaveBeenCalled();
  run.view.unmount();
  const restricted=await renderEntry({open:'screen-view',mode:'layout'});
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(restricted.load).not.toHaveBeenCalled();
});

it('rechecks a remote replacement after a guard and rejects a concurrent replacement', async () => {
  const appHost=createAppHost();
  const guard=Promise.withResolvers();
  const save=vi.fn(()=>guard.promise);
  const load=vi.fn(async()=>({default:()=> <div>new app</div>}));
  function Original() {
    const {lifecycle}=usePresentation();
    React.useEffect(()=>lifecycle.guard(save),[lifecycle]);
    return <div>old app</div>;
  }
  const original={component:async()=>({default:Original})};
  const candidate={component:load};
  const exit=vi.fn();
  let allow=false;
  vi.spyOn(rooms,'useRoomApp').mockImplementation(id=>id==='old' || allow);
  vi.spyOn(registry,'getApp').mockImplementation(id=>id==='old'?original:candidate);
  const tree=()=> <AppContainer appHost={appHost} open="old" clear={exit}/>;
  const view=render(tree());
  await screen.findByText('old app');
  let answer;
  await act(async()=>{answer=appHost.replace('next','remote');});
  expect(await answer).toBe('denied');
  expect(save).not.toHaveBeenCalled();
  allow=true;
  await act(async()=>{answer=appHost.replace('next','remote');});
  expect(save).toHaveBeenCalledTimes(1);
  expect(await appHost.replace('third','remote')).toBe('busy');
  expect(load).not.toHaveBeenCalled();
  allow=false;
  view.rerender(tree());
  await act(async()=>guard.resolve({allow:true}));
  expect(await answer).toBe('denied');
  expect(exit).toHaveBeenCalledTimes(1);
  expect(load).not.toHaveBeenCalled();
});

it('respects a restricted activity before invoking child code', async()=>{
  const load=vi.fn();
  vi.spyOn(registry,'getApp').mockReturnValue({component:load});
  render(<ActivityScopeProvider value={{restricted:true,activityId:'app:other'}}>
    <AppContainer open="probe" mode="remote"/>
  </ActivityScopeProvider>);
  expect(screen.getByRole('status')).toBeTruthy();
  expect(load).not.toHaveBeenCalled();
});

it('admits a new launch after a denied root without manual dismissal', async () => {
  const appHost = createAppHost();
  const onDecision = vi.fn();
  const run = await renderEntry({room:false, appHost, onDecision});
  expect(onDecision).toHaveBeenCalledWith('denied');
  rooms.useRoomApp.mockImplementation(id => id === 'next');
  let answer;
  await act(async () => { answer = appHost.replace('next','remote'); });
  expect(await answer).toBe('ready');
  expect(await screen.findByText('mounted')).toBeTruthy();
  expect(run.load).toHaveBeenCalledTimes(1);
  expect(onDecision).toHaveBeenCalledTimes(1);
});

it.each(['cancel','unmount','admit'])('settles the pending root once after Strict Mode replay on %s', async result => {
  const decision = vi.fn();
  const appHost = createAppHost();
  const room = vi.spyOn(rooms, 'useRoomApp').mockReturnValue(null);
  const tree = () => <React.StrictMode><AppContainer open="weekly-review" appHost={appHost}
    clear={() => view.unmount()} onDecision={decision}/></React.StrictMode>;
  vi.spyOn(registry,'getApp').mockReturnValue({component: async()=>({default:()=>null})});
  const view = render(tree());
  await act(async () => {});
  expect(decision).not.toHaveBeenCalled();
  if (result === 'cancel') await act(async () => { await appHost.close(); });
  else if (result === 'unmount') await act(async () => view.unmount());
  else {
    room.mockReturnValue(true);
    await act(async () => view.rerender(tree()));
    await act(async () => view.unmount());
  }
  expect(decision).toHaveBeenCalledExactlyOnceWith(result === 'admit' ? 'ready' : 'unavailable');
});

vi.mock('../../../../shared/registration/generated/catalog.mjs', async importOriginal => {
  const catalog = await importOriginal();
  const capabilities = { ...catalog.capabilities };
  for (const key of ['aware', 'ordinary', 'probe', 'child', 'old', 'next', 'third']) {
    capabilities[key] = { launch: { key, modes: ['standalone', 'agenda', 'remote'], requires: [], optional: key === 'child' ? ['input'] : [] } };
  }
  capabilities.parent = { launch: { key: 'parent', modes: ['agenda'], requires: ['navigation','demo'], optional: ['input'] } };
  return { ...catalog, capabilities };
});

it('does not load an entry without a generated declaration', async () => {
  const onDecision = vi.fn();
  const run = await renderEntry({open:'undeclared', onDecision});
  expect(onDecision).toHaveBeenCalledWith('invalid');
  expect(run.load).not.toHaveBeenCalled();
});

it('gives active input and the nested result only to the authorized caller', async () => {
  const {getActionBus}=await import('../../../../__capabilities/screen-host/browser/input.mjs');
  const bus=getActionBus();
  const parent=vi.fn(()=>true), child=vi.fn(()=>false), result=vi.fn();
  function Frame({params}) {
    const {input,navigation,lifecycle}=usePresentation();
    const nested=!!params?.nested;
    React.useEffect(()=>input.capture(['select'],nested?child:parent),[input,nested]);
    return nested ? <button onClick={()=>lifecycle.close(42)}>done</button>
      : <button onClick={()=>navigation.launch({id:'child',mode:'agenda',params:{nested:true}},result)}>start</button>;
  }
  const entry={component:async()=>({default:Frame})};
  vi.spyOn(registry,'getApp').mockReturnValue(entry);
  const view=render(<AppContainer open="parent" bindings={{demo:{}}}/>);
  fireEvent.click(await screen.findByText('start'));
  const done=await screen.findByText('done');
  expect(bus.emit('select',{},vi.fn())).toBe(false);
  expect(parent).not.toHaveBeenCalled();
  expect(child).toHaveBeenCalledOnce();
  fireEvent.click(done);
  await vi.waitFor(()=>expect(result).toHaveBeenCalledExactlyOnceWith(42));
  bus.emit('select');
  expect(parent).toHaveBeenCalledOnce();
  expect(child).toHaveBeenCalledOnce();
  view.unmount();
  expect(bus.captureCount('select')).toBe(0);
});

it('holds a real browser traversal on the standalone page through veto and retry',async()=>{
  const {StandaloneApp}=await import('./AppContainer.jsx');
  const save=Promise.withResolvers();
  const guard=vi.fn().mockReturnValueOnce(save.promise).mockResolvedValue({allow:true});
  function Recording(){
    const {lifecycle}=usePresentation();
    React.useEffect(()=>lifecycle.guard(guard),[lifecycle]);
    return <span>recording</span>;
  }
  vi.spyOn(registry,'getApp').mockReturnValue({component:async()=>({default:Recording})});
  history.pushState({idx:1},'', '/before');
  history.pushState({idx:2},'', '/app/probe');
  const navigate=vi.fn(delta=>history.go(delta));
  render(<React.StrictMode><StandaloneApp open="probe" navigate={navigate}/></React.StrictMode>);
  await screen.findByText('recording');
  history.back();
  await vi.waitFor(()=>expect(guard).toHaveBeenCalledOnce());
  expect(location.pathname).toBe('/app/probe');
  expect(screen.getByText('recording')).toBeTruthy();
  await act(async()=>save.resolve({allow:false}));
  expect(navigate).not.toHaveBeenCalled();
  history.back();
  await vi.waitFor(()=>expect(location.pathname).toBe('/before'));
  expect(navigate).toHaveBeenCalledOnce();
});

it('suspends the supplied station input stream and drops results after caller revocation',async()=>{
  const received=vi.fn(), result=vi.fn(), exit=vi.fn();
  const listeners=new Set();
  const input={subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn);}};
  const bindings={input,demo:{}};
  function Caller(){
    const {navigation,input:scoped}=usePresentation();
    React.useEffect(()=>scoped.subscribe(received),[scoped]);
    return <button onClick={()=>navigation.launch({id:'child',mode:'agenda',params:{}},result)}>open child</button>;
  }
  function Child(){
    const {lifecycle}=usePresentation();
    return <button onClick={()=>lifecycle.close('done')}>finish child</button>;
  }
  let granted=true;
  vi.spyOn(rooms,'useRoomApp').mockImplementation(id=>id!=='parent' || granted);
  const entries={parent:{component:async()=>({default:Caller})},child:{component:async()=>({default:Child})}};
  vi.spyOn(registry,'getApp').mockImplementation(id=>entries[id]);
  const tree=()=> <AppContainer open="parent" bindings={bindings} clear={exit}/>;
  const view=render(tree());
  const caller=await screen.findByText('open child');
  listeners.forEach(send=>send('before'));
  fireEvent.click(caller);
  const finish=await screen.findByText('finish child');
  listeners.forEach(send=>send('hidden'));
  expect(received).toHaveBeenCalledExactlyOnceWith('before');
  granted=false;
  await act(async()=>view.rerender(tree()));
  expect(listeners.size).toBe(0);
  await act(async()=>fireEvent.click(finish));
  expect(result).not.toHaveBeenCalled();
  expect(exit).toHaveBeenCalledOnce();
});

it('offers standalone remote Back to nested UI before guarding one dismissal',async()=>{
  const {StandaloneApp}=await import('./AppContainer.jsx');
  const {deliverPress,ActionBus}=await import('../../../../__capabilities/screen-host/browser/input.mjs');
  const bus=new ActionBus();
  const save=Promise.withResolvers(), guard=vi.fn(()=>save.promise), navigate=vi.fn();
  const nested=vi.fn(event=>event.preventDefault());
  function Recording(){
    const {lifecycle}=usePresentation();
    React.useEffect(()=>lifecycle.guard(guard),[lifecycle]);
    React.useEffect(()=>{
      document.addEventListener('keydown',nested,{once:true});
      return ()=>document.removeEventListener('keydown',nested);
    },[]);
    return <span>waiting for Back</span>;
  }
  vi.spyOn(registry,'getApp').mockReturnValue({component:async()=>({default:Recording})});
  history.pushState({},'', '/app/probe');
  render(<StandaloneApp open="probe" navigate={navigate}/>);
  await screen.findByText('waiting for Back');
  const press=()=>act(async()=>{deliverPress(bus,{action:'escape'},{__remoteSynthetic:true});});
  await press();
  expect(nested).toHaveBeenCalledOnce();
  expect(guard).not.toHaveBeenCalled();
  await press();
  await press();
  expect(guard).toHaveBeenCalledOnce();
  expect(navigate).not.toHaveBeenCalled();
  await act(async()=>save.resolve({allow:true}));
  expect(navigate).toHaveBeenCalledOnce();
});

it('remembers a direct link home destination across a reload of the Back entry',async()=>{
  const {StandaloneApp}=await import('./AppContainer.jsx');
  const navigate=vi.fn();
  const entry={component:async()=>({default:({clear})=><button onClick={()=>clear()}>leave app</button>})};
  vi.spyOn(registry,'getApp').mockReturnValue(entry);
  history.replaceState({idx:0},'', '/app/probe');
  const length=vi.spyOn(history,'length','get').mockReturnValue(1);
  const page=()=>render(<StandaloneApp open="probe" navigate={navigate}/>);
  const first=page();
  await screen.findByText('leave app');
  first.unmount();
  length.mockReturnValue(2);
  page();
  const button=await screen.findByText('leave app');
  await act(async()=>fireEvent.click(button));
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/');
});
