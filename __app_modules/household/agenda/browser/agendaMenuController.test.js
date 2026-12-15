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
