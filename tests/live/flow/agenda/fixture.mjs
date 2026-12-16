import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {assertShadowDataRoot} from '../../../_lib/agendaShadowDataRoot.mjs';
import {addDays,localDate,WEEKDAYS} from '../../../../__app_modules/household/agenda/portable/occurrences.mjs';
import {formatMeetingLabel} from '../../../../__app_modules/household/agenda/portable/labels.mjs';
import {AgendaContentId} from '../../../../__app_modules/household/agenda/portable/AgendaContentId.mjs';
import {agendaApi} from '../../../../__app_modules/household/agenda/portable/agendaRoutes.mjs';
import {listRoute} from '../../../../__capabilities/content-catalog/portable/list-route.mjs';
import {createFixtureCleanup} from './cleanup.mjs';

export const AGENDAS=agendaApi.index();
export {formatMeetingLabel};

/** The content id of a fixture series' current list, as the agenda spells it. */
export const currentListId=fixture=>AgendaContentId.forCurrent(fixture.id).toString();

/** Where a screen asks for a fixture series' current list (content-catalog's list route). */
export const currentListRoute=fixture=>listRoute(currentListId(fixture));

/** Days from today to the fixture series' meeting day, so its current meeting is a known date. */
const MEETING_IN_DAYS=3;

async function ok(response,what) {
 if (response.ok()) return response;
 throw Error(`${what}: ${response.url()} answered ${response.status()}: ${await response.text()}`);
}

/**
 * Owns one program series (and the guests and caller menu a test asks for) on
 * a SHADOW data tree. Before anything else it asks the server which data it
 * reads and throws unless the answer is 'shadow', so nothing is ever created
 * in the household's own tree. Launch journals remain history.
 *
 * `request` is a Playwright APIRequestContext; `fetch` is only for the guard.
 */
export async function createAgendaFixture({page,request,createCleanupContext,fetch=globalThis.fetch},testInfo) {
 const baseURL=process.env.BASE_URL,token=process.env.AGENDA_TEST_TOKEN,household=process.env.AGENDA_TEST_HOUSEHOLD;
 await assertShadowDataRoot({baseURL,token,fetch});
 if (!household) throw Error('AGENDA_TEST_HOUSEHOLD is required for the Agenda live tests');
 const timezone=process.env.AGENDA_TEST_TIMEZONE || 'UTC';
 const id=`live-${randomUUID()}`,title=`Live ${id.slice(5,13)}`,headers={Authorization:`Bearer ${token}`};
 const seriesPath=agendaApi.series(id);
 const manifest={seriesId:id,seriesCreateAttempted:false,seriesCreated:false,guestIds:[],sessionIds:[],callerMenu:null,cleanupFailures:[]};
 const saveManifest=()=>writeFile(testInfo.outputPath('agenda-fixture-private.json'),JSON.stringify(manifest,null,2));
 const cleanup=createFixtureCleanup({manifest,headers,seriesPath,saveManifest,createContext:createCleanupContext});

 const opId=()=>`live-${randomUUID()}`;
 /** Apply program commands as one batch; any refusal fails the test. */
 async function commands(list,{device='live-test'}={}) {
  const batch=list.map(command=>({op_id:opId(),...command}));
  const response=await ok(await request.post(`${seriesPath}/commands`,{headers:{...headers,'X-Dayside-Client':device},data:{commands:batch}}),'commands');
  const result=await response.json();
  if (result.rejected?.length) throw Error(`Commands refused: ${JSON.stringify(result.rejected)}`);
  return result;
 }
 async function table(query={}) {
  const search=new URLSearchParams(query).toString();
  const response=await ok(await request.get(`${seriesPath}/table${search ? `?${search}` : ''}`,{headers}),'table');
  return response.json();
 }
 /** A screen's menu for an agenda list (the series' current list by default), as a launch-aware screen asks for it. */
 async function readMenu(contentId=currentListId({id}),{version='1'}={}) {
  const versionHeader=version ? {'X-Dayside-Participant-Launch-Version':version} : {};
  const response=await ok(await request.get(listRoute(contentId),{headers:{...headers,...versionHeader}}),'menu');
  return {response,menu:await response.json()};
 }

 /**
  * Create the series, planned as one program and meeting MEETING_IN_DAYS from
  * today, then add `rows` from the current meeting on. `participants` are
  * {id, person:{kind,id}} or {id, anonymous:true, display:{name, avatar:null}},
  * seeded as the program's people. Rows: {id, title, label?, item, rule?, setup?}.
  */
 async function createSeries({participants=[],rows=[]}={}) {
  const meetingDate=addDays(localDate({now:new Date(),timezone}),MEETING_IN_DAYS);
  const meetingDay=WEEKDAYS[new Date(`${meetingDate}T00:00:00Z`).getUTCDay()];
  const people=participants.map(entry=>entry.person
   ? {id:entry.id,person:{kind:entry.person.kind,id:entry.person.id}}
   : {id:entry.id,anonymous:true,name:entry.display?.name || 'Guest'});
  manifest.seriesCreateAttempted=true;await saveManifest();
  const created=await request.post(AGENDAS,{headers,data:{series_id:id,title,meeting_day:meetingDay,people}});
  manifest.seriesCreated=created.status()===201;await saveManifest();await ok(created,'create series');
  const first=await table();
  if (first.current.date!==meetingDate) throw Error(`Expected the current meeting on ${meetingDate}, got ${first.current.date}`);
  if (rows.length) {
   await commands(rows.map(({id:rowId,...row})=>({type:'add-row',date:meetingDate,rowId,section:'main',row})));
  }
  return {meetingDay,current:meetingDate,dates:openDates(first),table:await table()};
 }

 /** A named guest in the shadow tree's people directory, archived at cleanup. */
 async function createGuest(name) {
  const directory=await ok(await request.get('/api/v1/admin/people?includeArchived=true',{headers}),'people');
  const guestId=`guest-${randomUUID()}`;
  manifest.guestIds.push(guestId);await saveManifest();
  const created=await ok(await request.post('/api/v1/admin/people/guests',{headers:{...headers,'If-Match':directory.headers().etag},data:{id:guestId,name,avatar:null}}),'create guest');
  return (await created.json()).person;
 }

 /** A household menu whose one item opens `contentId`, deleted at cleanup. */
 async function createCallerMenu(contentId) {
  if (contentId!==currentListId({id})) throw Error('Caller menu must reference its own current series');
  const name=`agenda-caller-${randomUUID()}`,path=`/api/v1/admin/content/lists/menus/${name}`;
  const before=await request.get(path,{headers});
  if (before.status()!==404) throw Error(`Caller menu ${name} already exists`);
  manifest.callerMenu={name,created:false};await saveManifest();
  const created=await request.post('/api/v1/admin/content/lists/menus',{headers,data:{name}});
  if (created.status()!==201) throw Error(`Caller menu create answered ${created.status()}`);
  manifest.callerMenu.created=true;await saveManifest();
  await ok(await request.put(path,{headers,data:{items:[{title:'Open week',list:{contentId}}]}}),'caller menu');
  return name;
 }

 /** Sign a page (or another context's page) in as the test's host. */
 const signIn=target=>target.addInitScript(value=>localStorage.setItem('ds_token',value),token);

 // Nothing is created yet: each test calls createSeries; the caller always runs cleanup.
 await saveManifest();
 await signIn(page);
 return {id,title,headers,base:AGENDAS,seriesPath,manifest,saveManifest,cleanup,commands,table,readMenu,createSeries,createGuest,createCallerMenu,signIn,opId};
}

/** The dates of a table read that can still be planned, oldest first. */
export function openDates(document) {
 return document.columns.filter(column=>!column.held).map(column=>column.date);
}
