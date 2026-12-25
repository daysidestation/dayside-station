import React from 'react';
import { act, render } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { ScreenAutoplay } from './ScreenRenderer.jsx';
const hooks=vi.hoisted(()=>({push:vi.fn()}));
vi.mock("../../../../__capabilities/screen-host/browser/menu-navigation.mjs",()=>({useMenuNavigationContext:()=>({push:hooks.push})}));
vi.mock('./widgets/builtins.js',()=>({registerBuiltinWidgets:()=>{}}));
vi.mock('../../lib/kioskBridge.js',async importOriginal=>({...await importOriginal(),bindBackButton:()=>{},enableGlobalKeyCapture:()=>{}}));
beforeEach(async()=>{vi.spyOn(await import('../../lib/api.mjs'),'DaysideAPI').mockResolvedValue({alias:null});});
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers();hooks.push.mockClear();});
it('keeps the path a nested app route returns to and pushes its menu only once in StrictMode',async()=>{
 vi.useFakeTimers();window.history.replaceState({},'','/screens/living-room/menu-a');
 render(<React.StrictMode><ScreenAutoplay routes={{'menu-a':{contentId:'menu:menu-a'},'menu-a/app-x':{app:'app-x',appPath:'game:menu-a'}}}/></React.StrictMode>);
 await act(async()=>{await Promise.resolve();await Promise.resolve();});act(()=>vi.advanceTimersByTime(501));
 expect(window.location.pathname).toBe('/screens/living-room/menu-a');expect(hooks.push).toHaveBeenCalledTimes(1);
});

it('opens a route that only declares persistPath as the default menu and keeps its path',async()=>{
 vi.useFakeTimers();window.history.replaceState({},'','/screens/living-room/menu-a');
 render(<ScreenAutoplay routes={{'menu-a':{persistPath:true}}}/>);
 await act(async()=>{await Promise.resolve();await Promise.resolve();});act(()=>vi.advanceTimersByTime(501));
 expect(hooks.push).toHaveBeenCalledTimes(1);expect(hooks.push).toHaveBeenCalledWith({type:'menu',props:{list:{contentId:'menu:menu-a'}}});
 expect(window.location.pathname).toBe('/screens/living-room/menu-a');
});

it('preserves a configured menu path',async()=>{
 vi.useFakeTimers();window.history.replaceState({},'', '/screens/living-room/meeting');
 render(<ScreenAutoplay routes={{meeting:{contentId:'menu:meeting',persistPath:true}}}/>);
 await act(async()=>{await Promise.resolve();await Promise.resolve();});act(()=>vi.advanceTimersByTime(501));expect(window.location.pathname).toBe('/screens/living-room/meeting');
});

it('opens a configured source-capable alias with saved item focus',async()=>{
 const api=vi.spyOn(await import('../../lib/api.mjs'),'DaysideAPI').mockResolvedValue({alias:{owner:'agenda',canonicalContentId:'agenda:menu-a'}});
 const {getActionBus}=await import('../../../../__capabilities/screen-host/browser/input.mjs');
 const emit=vi.spyOn(getActionBus(),'emit');vi.useFakeTimers();window.history.replaceState({},'','/screens/living-room/menu-a?focus_uid=uid1');
 render(<ScreenAutoplay routes={{'menu-a':{contentId:'menu:menu-a',persistPath:true,participantSource:true}}}/>);
 await act(async()=>{await Promise.resolve();await Promise.resolve();});act(()=>vi.advanceTimersByTime(501));
 expect(emit).toHaveBeenCalledWith('menu:open',{menuId:'agenda:menu-a',focusUid:'uid1'});
 api.mockRestore();emit.mockRestore();
});

it('uses live ownership lookup for a TV legacy list and preserves focus',async()=>{
 const {DaysideAPI}=await import('../../lib/api.mjs');
 const api=vi.spyOn(await import('../../lib/api.mjs'),'DaysideAPI').mockResolvedValue({alias:{owner:'agenda',canonicalContentId:'agenda:menu-a'}});
 const {getActionBus}=await import('../../../../__capabilities/screen-host/browser/input.mjs');const emit=vi.spyOn(getActionBus(),'emit');
 vi.useFakeTimers();window.history.replaceState({},'','/screens/living-room?list=menu%3Amenu-a&focus_uid=saved');
 render(<ScreenAutoplay routes={{}}/>);await act(async()=>{await Promise.resolve();await Promise.resolve();});act(()=>vi.advanceTimersByTime(501));
 expect(api).toHaveBeenCalledWith('/api/v1/list/_ownership/menu/menu-a');
 expect(emit).toHaveBeenCalledWith('menu:open',{menuId:'agenda:menu-a',focusUid:'saved'});
 api.mockRestore();emit.mockRestore();
});

it('offers retry without falling back when ownership lookup fails',async()=>{
 const api=vi.spyOn(await import('../../lib/api.mjs'),'DaysideAPI').mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({alias:null});
 vi.useFakeTimers();window.history.replaceState({},'','/screens/living-room?list=menu%3Amenu-a');
 const {getByRole}=render(<ScreenAutoplay routes={{}}/>);await act(async()=>{await Promise.resolve();await Promise.resolve();});
 expect(getByRole('alert').textContent).toMatch(/ownership/);expect(hooks.push).not.toHaveBeenCalled();
 await act(async()=>{getByRole('button',{name:'Retry'}).click();await Promise.resolve();await Promise.resolve();});
 expect(api).toHaveBeenCalledTimes(2);
});

it('opens a configured canonical Agenda path in the registered source host',async()=>{
 const {getActionBus}=await import('../../../../__capabilities/screen-host/browser/input.mjs');const emit=vi.spyOn(getActionBus(),'emit');
 vi.useFakeTimers();window.history.replaceState({},'','/screens/living-room/meeting?focus_uid=item');
 render(<ScreenAutoplay routes={{meeting:{contentId:'agenda:meeting',persistPath:true}}}/>);await act(async()=>{await Promise.resolve();await Promise.resolve();});act(()=>vi.advanceTimersByTime(501));
 expect(emit).toHaveBeenCalledWith('menu:open',{menuId:'agenda:meeting',focusUid:'item'});expect(hooks.push).not.toHaveBeenCalled();
});

it('fails closed when ownership metadata contains unexpected fields',async()=>{
 vi.spyOn(await import('../../lib/api.mjs'),'DaysideAPI').mockResolvedValue({alias:{owner:'agenda',canonicalContentId:'agenda:menu-a',unexpected:true}});
 vi.useFakeTimers();window.history.replaceState({},'','/screens/living-room?list=menu%3Amenu-a');
 const {getByRole}=render(<ScreenAutoplay routes={{}}/>);await act(async()=>{await Promise.resolve();await Promise.resolve();});
 expect(getByRole('alert')).toBeTruthy();expect(hooks.push).not.toHaveBeenCalled();
});

it('keeps an undeclared app return target and cleans an ordinary suffix',async()=>{
 const routes={'menu-a/app-x':{app:'app-x',appPath:'game:menu-a'}};
 vi.useFakeTimers();window.history.replaceState({},'','/screens/living-room/menu-a');
 const first=render(<ScreenAutoplay routes={routes}/>);act(()=>vi.advanceTimersByTime(501));
 expect(window.location.pathname).toBe('/screens/living-room/menu-a');first.unmount();
 window.history.replaceState({},'','/screens/living-room/ordinary');render(<ScreenAutoplay routes={routes}/>);
 act(()=>vi.advanceTimersByTime(501));expect(window.location.pathname).toBe('/screens/living-room');
});

it('still opens what the address asks for when a reload puts the kept picture back first, and not once something newer opened',async()=>{
 const {getActionBus}=await import('../../../../__capabilities/screen-host/browser/input.mjs');
 const shown=[];const off=getActionBus().subscribe('display:content',payload=>shown.push(payload));vi.useFakeTimers();
 for (const mode of ['backdrop','fullscreen']) {
  window.history.replaceState({},'','/screens/living-room?display=art%3Atitle&stay=show');
  const view=render(<ScreenAutoplay routes={{}}/>);
  act(()=>getActionBus().emit('screen:overlay-mounted',{mode}));
  await act(async()=>{await Promise.resolve();await Promise.resolve();});act(()=>vi.advanceTimersByTime(501));
  view.unmount();
 }
 expect(shown).toEqual([expect.objectContaining({id:'art:title',stay:'show'})]);off?.();
});
