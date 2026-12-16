import {test,expect} from './agendaTest.mjs';
import {currentListId,currentListRoute} from './fixture.mjs';
import {AgendaContentId} from '../../../../__app_modules/household/agenda/portable/AgendaContentId.mjs';
import {OccurrenceId} from '../../../../__app_modules/household/agenda/portable/OccurrenceId.mjs';
import {listRoute} from '../../../../__capabilities/content-catalog/portable/list-route.mjs';

test.use({actionTimeout:10000});
test('ordinary content keeps its own actions and queue children in the current and next meeting lists',async({page,request,agendaFixture:fixture})=>{
 const displayId=process.env.AGENDA_TEST_ORDINARY_DISPLAY,queueId=process.env.AGENDA_TEST_ORDINARY_QUEUE;
 if(!displayId || !queueId)throw Error('AGENDA_TEST_ORDINARY_DISPLAY and AGENDA_TEST_ORDINARY_QUEUE are required');
 const get=async path=>{const response=await request.get(path,{headers:fixture.headers});expect(response.ok()).toBe(true);return response;};
 for(const [id,action] of [[displayId,'display'],[queueId,'queue']]){
  const response=await request.post('/api/v1/participant-launches/describe',{headers:fixture.headers,data:{target:{kind:'content',id},action}});expect(response.ok()).toBe(true);expect(await response.json()).toBeNull();
 }
 const {current:meetingDate,dates}=await fixture.createSeries({rows:[
  {id:'display',title:'Ordinary display',label:'Ordinary display',item:{display:{contentId:displayId}}},
  {id:'queue',title:'Ordinary queue',label:'Ordinary queue',item:{queue:{contentId:queueId}}},
 ]});
 const menuPath=currentListRoute(fixture);
 const menu=async path=>{const response=await request.get(path,{headers:{...fixture.headers,'X-Dayside-Participant-Launch-Version':'1'}});expect(response.ok()).toBe(true);expect(response.headers()['cache-control']).toBe('private, no-store');expect(response.headers().vary).toMatch(/X-Dayside-Participant-Launch-Version/i);expect(response.headers().vary).toMatch(/Authorization/i);expect(response.headers().vary).toMatch(/Cookie/i);return response.json();};
 const current=await menu(menuPath);const display=current.items.find(row=>row.label==='Ordinary display'),queue=current.items.find(row=>row.label==='Ordinary queue');expect(display.display.contentId).toBe(displayId);expect(queue.queue.contentId).toBe(queueId);expect(display.participantLaunches).toBeUndefined();expect(queue.participantLaunches).toBeUndefined();
 const children=await get(listRoute(queueId));const childrenDoc=await children.json();expect(childrenDoc.items.length).toBeGreaterThan(0);
 const noAmbient=value=>{if(!value || typeof value!=='object')return;for(const [key,child] of Object.entries(value)){expect(['participantLaunches','participant_context']).not.toContain(key);noAmbient(child);}};
 for(const child of childrenDoc.items)noAmbient(child);
 // The next meeting's list is written too; opened by its plan id (`plans/occ-<date>`) it is a preview.
 const preview=await menu(listRoute(AgendaContentId.forPlan(fixture.id,OccurrenceId.of(fixture.id,dates[1]).legacyPlanId())));expect(preview.preview).toBe(true);for(const label of ['Ordinary display','Ordinary queue']){const row=preview.items.find(item=>item.label===label);expect(row.disabled).toBe(true);expect(row.display).toBeUndefined();expect(row.queue).toBeUndefined();expect(row.participantLaunches).toBeUndefined();}
 let inspections=0;page.on('request',req=>{if(new URL(req.url()).pathname.endsWith('/participant-launches/inspect'))inspections++;});
 await page.goto(`/tv?list=${encodeURIComponent(currentListId(fixture))}`);await expect(page.getByText('Ordinary display',{exact:true})).toBeVisible();
 // A planner edit rewrites the current list while the screen shows the old one.
 await fixture.commands([{type:'set-note',date:meetingDate,note:'Revised'}]);
 await page.getByText('Ordinary display',{exact:true}).click();await expect(page.locator('.displayer img')).toBeVisible();expect(inspections).toBe(0);
});
