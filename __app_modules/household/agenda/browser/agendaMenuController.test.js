import {it,expect,vi} from 'vitest';
import {createAgendaMenuController} from './agendaMenuController.js';

const reply=(data)=>({ok:true,json:async()=>({items:[],...data})});
const pending={id:'agenda:s/plans/old',title:'Fallback',notice:"Showing Sun Jan 6's list",pendingList:true};

it('reloads a pending list from the address it was opened with, in place, once it is no longer pending',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(reply(pending)).mockResolvedValueOnce(reply(pending)).mockResolvedValueOnce(reply({id:'agenda:s/plans/new',title:'Tonight'}));
 const controller=createAgendaMenuController('agenda:s',{fetcher});
 const menu=await controller.navigate('agenda:s');
 expect(await controller.reloadPending()).toBeNull();
 expect(menu.title).toBe('Fallback');
 const data=await controller.reloadPending();
 expect(data.title).toBe('Tonight');
 // The pushed menu frame is updated in place, and the controller now pins the current list.
 expect(menu.title).toBe('Tonight');
 expect(menu.pendingList).toBeUndefined();
 expect(controller.returnMenuId()).toBe('agenda:s/plans/new');
 expect(fetcher.mock.calls.map(([url])=>url)).toEqual(['/api/v1/list/agenda/s','/api/v1/list/agenda/s','/api/v1/list/agenda/s']);
});

it('drops a reload that a navigation overtook',async()=>{
 let answer;
 const fetcher=vi.fn().mockResolvedValueOnce(reply(pending)).mockImplementationOnce(()=>new Promise(resolve=>{answer=resolve;})).mockResolvedValueOnce(reply({id:'agenda:s/weeks',title:'Past weeks'}));
 const controller=createAgendaMenuController('agenda:s',{fetcher});
 const menu=await controller.navigate('agenda:s');
 const reload=controller.reloadPending();
 await controller.navigate('agenda:s/weeks');
 answer(reply({id:'agenda:s/plans/new',title:'Tonight'}));
 expect(await reload).toBeNull();
 expect(menu.title).toBe('Fallback');
});

it('refreshes a pending list at the address it was opened with, not the fallback, and keeps polling semantics',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(reply(pending)).mockResolvedValueOnce(reply(pending)).mockResolvedValueOnce(reply({id:'agenda:s/plans/new',title:'Tonight',revision:'r2'}));
 const controller=createAgendaMenuController('agenda:s/current',{fetcher});
 const menu=await controller.refresh();
 // An activity starts on the fallback (a dated plan) and returns: the refresh still asks for the current list.
 controller.activityStart(menu);
 const still=await controller.refresh();
 expect(still.pendingList).toBe(true);
 expect(menu.pendingList).toBe(true);
 const arrived=await controller.refresh();
 expect(arrived.title).toBe('Tonight');
 expect(menu.title).toBe('Tonight');
 // The arrival of the list is not an edit to the plan.
 expect(menu.notice).toBeUndefined();
 expect(fetcher.mock.calls.map(([url])=>url)).toEqual(['/api/v1/list/agenda/s/current','/api/v1/list/agenda/s/current','/api/v1/list/agenda/s/current']);
 expect(controller.returnMenuId()).toBe('agenda:s/plans/new');
});

it('a reload never runs alongside a refresh, so the refresh cannot overwrite what the reload brought',async()=>{
 let answer;
 const fetcher=vi.fn().mockResolvedValueOnce(reply(pending)).mockImplementationOnce(()=>new Promise(resolve=>{answer=resolve;}));
 const controller=createAgendaMenuController('agenda:s',{fetcher});
 const menu=await controller.refresh();
 const refresh=controller.refresh();
 expect(await controller.reloadPending()).toBeNull();
 expect(fetcher).toHaveBeenCalledTimes(2);
 answer(reply(pending));
 await refresh;
 expect(menu.pendingList).toBe(true);
});

it('a refresh started during a reload supersedes it',async()=>{
 let answer;
 const fetcher=vi.fn().mockResolvedValueOnce(reply(pending)).mockImplementationOnce(()=>new Promise(resolve=>{answer=resolve;})).mockResolvedValueOnce(reply({id:'agenda:s/plans/new',title:'Tonight'}));
 const controller=createAgendaMenuController('agenda:s',{fetcher});
 const menu=await controller.refresh();
 const reload=controller.reloadPending();
 await controller.refresh();
 expect(menu.title).toBe('Tonight');
 answer(reply({id:'agenda:s/plans/other',title:'Late'}));
 expect(await reload).toBeNull();
 expect(menu.title).toBe('Tonight');
});

it('reloads the menu it is given when the selected menu has moved on',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(reply(pending)).mockResolvedValueOnce(reply({id:'agenda:s/plans/p',title:'Nested'})).mockResolvedValueOnce(reply({id:'agenda:s/plans/new',title:'Tonight'}));
 const controller=createAgendaMenuController('agenda:s/current',{fetcher});
 const root=await controller.refresh();
 await controller.navigate('agenda:s/plans/p');
 expect(await controller.reloadPending()).toBeNull();
 expect(fetcher).toHaveBeenCalledTimes(2);
 const arrived=await controller.reloadPending(root);
 expect(arrived).toBe(root);
 expect(root.title).toBe('Tonight');
 expect(controller.returnMenuId()).toBe('agenda:s/plans/p');
});

it('while pending, a refresh still goes where an activity said to return, unless that is the fallback itself',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(reply(pending)).mockResolvedValueOnce(reply(pending)).mockResolvedValueOnce(reply({id:'agenda:s/plans/p',title:'Elsewhere'}));
 const controller=createAgendaMenuController('agenda:s/current',{fetcher});
 const menu=await controller.refresh();
 controller.returnTarget({kind:'content',content_id:pending.id});
 await controller.refresh();
 controller.returnTarget({kind:'content',content_id:'agenda:s/plans/p'});
 await controller.refresh();
 expect(menu.title).toBe('Elsewhere');
 expect(fetcher.mock.calls.map(([url])=>url)).toEqual(['/api/v1/list/agenda/s/current','/api/v1/list/agenda/s/current','/api/v1/list/agenda/s/plans/p']);
});

it('pins a dated list in either spelling when an activity starts on it (Phase 8 content ids)',async()=>{
 for (const id of ['agenda:s/2030-01-06','agenda:s/2030-01-06-1','agenda:s/plans/occ-2030-01-06']) {
  const fetcher=vi.fn().mockResolvedValue(reply({id:'agenda:s/current',title:'Tonight'}));
  const controller=createAgendaMenuController('agenda:s/current',{fetcher});
  await controller.navigate('agenda:s/current');
  controller.activityStart({id,title:'Dated',items:[]});
  expect(controller.returnMenuId()).toBe(id);
 }
 const controller=createAgendaMenuController('agenda:s/current',{fetcher:vi.fn().mockResolvedValue(reply({id:'agenda:s/current'}))});
 await controller.navigate('agenda:s/current');
 controller.activityStart({id:'agenda:s/weeks',items:[]});
 expect(controller.returnMenuId()).toBe('agenda:s/current');
});

it('asks for each menu at the exact URL it always has: the TV menu request is byte-identical', async () => {
 // Written out whole, so a change to how the URL is built cannot change what the living-room TV asks for.
 const expected = {
  'agenda:series-a': '/api/v1/list/agenda/series-a',
  'agenda:series-a/current': '/api/v1/list/agenda/series-a/current',
  'agenda:series-a/weeks': '/api/v1/list/agenda/series-a/weeks',
  'agenda:series-a/2030-01-06': '/api/v1/list/agenda/series-a/2030-01-06',
  'agenda:series-a/2030-01-06-2': '/api/v1/list/agenda/series-a/2030-01-06-2',
  'agenda:series-a/plans/occ-2030-01-06': '/api/v1/list/agenda/series-a/plans/occ-2030-01-06',
  'agenda:series-a/plans/ap_x1': '/api/v1/list/agenda/series-a/plans/ap_x1',
  // A list row inside an agenda menu opens another source's list through the same controller.
  'files:folder': '/api/v1/list/files/folder',
  'source-a:local:with:colons': '/api/v1/list/source-a/local:with:colons',
 };
 for (const [id, url] of Object.entries(expected)) {
  const fetcher = vi.fn().mockResolvedValue(reply({ id }));
  await createAgendaMenuController('agenda:series-a', { fetcher }).navigate(id);
  expect(fetcher.mock.calls.map(([asked]) => asked)).toEqual([url]);
  expect(fetcher.mock.calls[0][1].headers['X-Dayside-Participant-Launch-Version']).toBe('1');
 }
});
