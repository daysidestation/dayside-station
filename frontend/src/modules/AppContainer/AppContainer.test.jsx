import {it,expect,vi} from 'vitest';
vi.mock('../../../../__app_modules/household/supervision/browser/index.js',()=>({SupervisedActivity:({children})=>children}));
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
