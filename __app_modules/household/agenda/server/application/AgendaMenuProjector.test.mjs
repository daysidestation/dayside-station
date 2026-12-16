import {it,expect,describe} from 'vitest';
import {AgendaMenuProjector} from './AgendaMenuProjector.mjs';
import {ListMenuProjector} from '../../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import {AgendaLaunchRefCodec} from '../adapters/AgendaLaunchRefCodec.mjs';
import { writtenPlanId } from '../testing/writtenListIds.mjs';

it('projects authored order and isolates typed launch references by list', async () => {
  const plan = {schema:'agenda-plan/v2',household_id:'house',series_id:'series-a',plan_id:writtenPlanId('2026-11-15'),meeting_on:'2026-11-15',revision:1,title:'Week',list:{sections:[{items:[{uid:'a',title:'Game',open:{app:'game'}},{uid:'b',title:'Clip',play:{contentId:'files:clip'}},{uid:'hidden',title:'Hidden',active:false,play:{contentId:'files:x'}}]}]},activity_settings:{a:{action:'open',consumer:{id:'game',version:1}}}};
  const cachedTarget = {kind:'app',id:'same-global-content'};
  const beforeTarget = structuredClone(cachedTarget);
  const projector = new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget:async ()=>cachedTarget});
  const first=await projector.project({plan,viewer:{},participantLaunchVersion:1});
  const second=await projector.project({plan:{...plan,series_id:'series-b'},viewer:{},participantLaunchVersion:1});
  expect(first.items.map(i=>i.metadata.uid)).toEqual(['a','b']);
  expect(first.items[0].participantLaunches.open.ref).not.toEqual(second.items[0].participantLaunches.open.ref);
  // A plain row launches the same way: its ref names its own action, and it keeps that action.
  expect(first.items[1].participantLaunches.play.provider).toBe('agenda');
  expect(first.items[1].actions.play).toBeDefined();
  expect(cachedTarget).toEqual(beforeTarget);
  // One launch path: an older device protocol gets the same launch reference.
  const older=(await projector.project({plan,viewer:{},participantLaunchVersion:null})).items[0];
  expect(older.disabled).toBeUndefined(); expect(older.actions.open).toBeDefined(); expect(older.participantLaunches).toEqual(first.items[0].participantLaunches);
  expect((await projector.project({plan,viewer:{},preview:true,participantLaunchVersion:1})).items.every(i=>i.disabled)).toBe(true);
});

it('a stand-in list (not the current meeting) gets no launch references: its rows play their ordinary action', async () => {
  const plan = {schema:'agenda-plan/v2',household_id:'house',series_id:'series-a',plan_id:writtenPlanId('2026-11-15'),meeting_on:'2026-11-15',revision:1,title:'Week',list:{sections:[{items:[{uid:'a',title:'Game',open:{app:'game'}}]}]},activity_settings:{}};
  const projector = new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget:async ()=>({kind:'app',id:'game'})});
  const row=(await projector.project({plan,viewer:{},launchable:false})).items[0];
  expect(row.participantLaunches).toBeUndefined();
  expect(row.actions.open).toBeDefined();
});

it('gives a weekly plan (retired) no launch references: its rows play their ordinary action', async () => {
  const plan = {household_id:'house',series_id:'series-a',plan_id:'p1',revision:1,week_of:'2026-11-09',title:'Week',list:{sections:[{items:[{uid:'a',title:'Game',open:{app:'game'}}]}]},activity_settings:{a:{action:'open',consumer:{id:'game',version:1}}}};
  const projector = new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget:async ()=>({kind:'app',id:'game'})});
  const row=(await projector.project({plan,viewer:{},participantLaunchVersion:1})).items[0];
  expect(row.participantLaunches).toBeUndefined();
  expect(row.disabled).toBeUndefined();
  expect(row.actions.open).toBeDefined();
  expect(row.actions.open.params).toBeUndefined();
});

it('gives every row a launch reference without any setup, a plain row keeping its ordinary action, and leaves the cache untouched', async () => {
 const cached = {uid:'same',title:'Media',play:{contentId:'files:42'},image:'/art.jpg'};
 const plan={schema:'agenda-plan/v2',household_id:'h',series_id:'series-a',plan_id:writtenPlanId('2026-11-15'),meeting_on:'2026-11-15',revision:1,title:'Gather',list:{sections:[{items:[{uid:'aware',title:'Game',open:{app:'game'}},cached]}]},activity_settings:{}};
 const before=structuredClone(plan);
 const projector=new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget:async({item})=>({kind:'app',id:item.uid})});
 const menu=await projector.project({plan,viewer:{},participantLaunchVersion:1});
 expect(menu.items[0].disabled).toBeUndefined();
 expect(menu.items[0].actions.open).toBeDefined();
 expect(menu.items[0].participantLaunches.open.provider).toBe('agenda');
 expect(menu.items[1].actions.play).toBeDefined();
 expect(menu.items[1].participantLaunches.play.provider).toBe('agenda');
 expect(menu.items[1].actions.play.params).toBeUndefined();
 expect(menu.items[1].thumbnail).toBe('/art.jpg');
 expect(plan).toEqual(before);
 const preview=await projector.project({plan,viewer:{},preview:true,participantLaunchVersion:1});
 expect(preview.items.every(item=>!Object.values(item.actions||{}).some(Boolean))).toBe(true);
});

it('keeps ordinary list navigation and Android actions available in a current plan', async () => {
 const plan={household_id:'h',series_id:'s',plan_id:'p',revision:1,week_of:'2026-11-09',title:'Gather',list:{sections:[{items:[{uid:'nav',title:'Folder',list:{contentId:'files:folder'}},{uid:'android',title:'App',android:{package:'org.test',activity:'Main'}}]}]},activity_settings:{}};
 const projector=new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget:async()=>{throw Error('no target');}});
 const result=await projector.project({plan,participantLaunchVersion:1});
 expect(result.items[0].actions.list).toBeDefined();
 expect(result.items[1].android.package).toBe('org.test');
});

it('never greys an activity for a viewer without host authority: it plays as a plain open', async () => {
 const plan={household_id:'h',series_id:'s',plan_id:'p',revision:1,week_of:'2026-11-09',title:'Series A',list:{sections:[{items:[{uid:'item-a',title:'Activity A',open:{app:'app-x/definition-a:series-a'}}]}]},activity_settings:{'item-a':{action:'open',consumer:{id:'item-type-a',version:1}}}};
 const warned=[];
 const projector=new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),logger:{warn:(e,d)=>warned.push([e,d])},resolveTarget:async()=>{throw Object.assign(Error('Household host authority required'),{code:'authorization_denied'});}});
 const row=(await projector.project({plan,viewer:{role:'participant'},participantLaunchVersion:1})).items[0];
 expect(row.disabled).toBeUndefined();
 expect(row.actions.open).toBeDefined();
 expect(row.participantLaunches).toBeUndefined();
 expect(warned).toEqual([['agenda.projection.target_unavailable',{itemUid:'item-a',planId:'p',code:'authorization_denied'}]]);
});

it('titles a list written for a meeting date by the series title and the meeting label', async () => {
  const plan = {
    household_id: 'h',
    series_id: 's',
    plan_id: writtenPlanId('2026-12-13'),
    revision: 1,
    meeting_on: '2026-12-13',
    title: 'Together',
    list: {sections: [{items: []}]},
    activity_settings: {},
  };
  const projector = new AgendaMenuProjector({
    listProjector: new ListMenuProjector(),
    codec: new AgendaLaunchRefCodec(),
    resolveTarget: async () => ({}),
  });
  const tonight = await projector.project({plan, viewer: {}, label: 'Tonight'});
  expect(tonight.title).toBe('Together · Tonight');
  const later = await projector.project({plan, viewer: {}, label: 'Sun Dec 13', preview: true});
  expect(later.title).toBe('Together · Sun Dec 13 (Preview)');
});

describe('no row carries a participant list (one launch path)', () => {
  const people = [
    {id:'e1',person:{kind:'user',id:'parent-1'},display:{name:'Parent 1',avatar:null}},
    {id:'e2',person:{kind:'user',id:'child-1'},display:{name:'Child 1',avatar:null}},
    {id:'e3',person:{kind:'guest',id:'guest-1'},display:{name:'Guest 1',avatar:null}},
  ];
  const consumer = {id:'item-type-a',version:1};
  const planWith = (settings, item = {uid:'a',title:'Game',open:{app:'item-type-a/x'}}, roster = people) => ({schema:'agenda-plan/v2',household_id:'h',series_id:'series-a',plan_id:writtenPlanId('2030-01-06'),meeting_on:'2030-01-06',revision:1,title:'A',participants:roster,list:{sections:[{items:[item,{uid:'b',title:'Clip',play:{contentId:'files:clip'}}]}]},activity_settings:settings});
  const bound = (participants = {mode:'plan'}) => ({a:{action:'open',participants,consumer}});
  const make = ({resolveTarget = async ({item}) => (item.open ? {kind:'app',appId:'item-type-a'} : {kind:'content'}), logger = {warn(){}}} = {}) =>
    new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget,logger});
  const launchOnly = (row) => {
    expect(row.participantLaunches.open.provider).toBe('agenda');
    expect(row.actions.open).toBeDefined();
    expect(row.actions.open.params).toBeUndefined();
  };

  it('an older device protocol gets the launch reference, and the plain row launches through it too', async () => {
    const menu = await make().project({plan:planWith(bound()),viewer:{},participantLaunchVersion:null});
    launchOnly(menu.items[0]);
    expect(menu.items[1].participantLaunches.play.provider).toBe('agenda');
    expect(menu.items[1].actions.open).toBeUndefined();
    expect(menu.items[1].actions.play.params).toBeUndefined();
  });

  it('an explicit audience still carries only the launch reference', async () => {
    const menu = await make().project({plan:planWith(bound({mode:'explicit',ids:['e2']})),viewer:{},participantLaunchVersion:null});
    launchOnly(menu.items[0]);
  });

  it('a missing or mismatched setup gets a launch reference; an unavailable target keeps its ordinary action', async () => {
    launchOnly((await make().project({plan:planWith({}),viewer:{},participantLaunchVersion:1})).items[0]);
    const mismatch = await make().project({plan:planWith({a:{action:'open',participants:{mode:'plan'},consumer:{id:'item-type-a',version:9}}}),viewer:{},participantLaunchVersion:1});
    launchOnly(mismatch.items[0]);
    const warned = [];
    const unavailable = await make({resolveTarget:async({item})=>{if (!item.open) return {kind:'content'}; throw Object.assign(Error('no'),{code:'authorization_denied'});},logger:{warn:(event,data)=>warned.push([event,data])}}).project({plan:planWith(bound()),viewer:{},participantLaunchVersion:1});
    expect(unavailable.items[0].participantLaunches).toBeUndefined();
    expect(unavailable.items[0].actions.open).toBeDefined();
    expect(unavailable.items[0].actions.open.params).toBeUndefined();
    expect(warned).toEqual([['agenda.projection.target_unavailable',{itemUid:'a',planId:writtenPlanId('2030-01-06'),code:'authorization_denied'}]]);
  });

  it('keeps the open action params it already has, and adds none', async () => {
    const item = {uid:'a',title:'Game',open:{app:'item-type-a/x',params:{autostart:true}}};
    const menu = await make().project({plan:planWith(bound(),item),viewer:{},participantLaunchVersion:null});
    expect(menu.items[0].participantLaunches.open).toBeDefined();
    expect(menu.items[0].actions.open.params).toEqual({autostart:true});
  });

  it('an anonymous seat on the list changes nothing on the row, and nothing is logged', async () => {
    const roster = [...people, {id:'e4',anonymous:true,display:{name:'Visitor',avatar:null}}];
    const logged = [];
    const logger = {warn:(event,data)=>logged.push([event,data]),info:(event,data)=>logged.push([event,data])};
    const menu = await make({logger}).project({plan:planWith(bound(),undefined,roster),viewer:{},participantLaunchVersion:null});
    launchOnly(menu.items[0]);
    expect(logged).toEqual([]);
  });
});

it('a launch reference names the occurrence, the item and the action; the menu carries no list revision (F2)', async () => {
  const plan = {schema:'agenda-plan/v2',household_id:'house',series_id:'series-a',plan_id:writtenPlanId('2026-11-15'),meeting_on:'2026-11-15',revision:7,title:'Week',list:{sections:[{items:[{uid:'a',title:'Game',open:{app:'game'}}]}]},activity_settings:{a:{action:'open',consumer:{id:'game',version:1}}}};
  const codec = new AgendaLaunchRefCodec();
  const projector = new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec,resolveTarget:async ()=>({kind:'app',id:'game'})});
  const menu = await projector.project({plan,viewer:{}});
  expect(menu).not.toHaveProperty('revision');
  const ref = menu.items[0].participantLaunches.open.ref;
  expect(codec.decode(ref)).toEqual({householdId:'house',occurrenceId:'series-a/2026-11-15',itemId:'a',action:'open'});
  // The same item after a background rewrite of its list: the same reference.
  const rewritten = await projector.project({plan:{...plan,revision:8},viewer:{}});
  expect(rewritten.items[0].participantLaunches.open.ref).toBe(ref);
});

it('a row whose item type cannot be told (an ambiguous declaration) is left plain, with no launch reference', async () => {
  const warned=[];
  const plan = {schema:'agenda-plan/v2',household_id:'house',series_id:'series-a',plan_id:writtenPlanId('2026-11-15'),meeting_on:'2026-11-15',revision:1,title:'Week',list:{sections:[{items:[{uid:'a',title:'Game',open:{app:'game'}}]}]},activity_settings:{}};
  const catalog={describe:()=>{throw Object.assign(Error('Ambiguous target capabilities'),{code:'invalid_participant_registration'});}};
  const projector = new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget:async ()=>({kind:'app',id:'game'}),catalog,logger:{warn:(event,data)=>warned.push([event,data])}});
  const row=(await projector.project({plan,viewer:{}})).items[0];
  expect(row.participantLaunches).toBeUndefined();
  expect(row.actions.open).toBeDefined();
  expect(warned.map(([event])=>event)).toEqual(['agenda.projection.target_unavailable']);
});
