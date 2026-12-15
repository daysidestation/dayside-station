import {it,expect,describe} from 'vitest';
import {AgendaMenuProjector} from './AgendaMenuProjector.mjs';
import {ListMenuProjector} from '../../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import {AgendaLaunchRefCodec} from '../adapters/AgendaLaunchRefCodec.mjs';
import { writtenPlanId } from '../testing/writtenListIds.mjs';

it('projects authored order and isolates typed launch references by plan', async () => {
  const plan = {household_id:'house',series_id:'series',plan_id:'p1',revision:1,week_of:'2026-11-09',title:'Week',list:{sections:[{items:[{uid:'a',title:'Game',open:{app:'game'}},{uid:'b',title:'Clip',play:{contentId:'files:clip'}},{uid:'hidden',title:'Hidden',active:false,play:{contentId:'files:x'}}]}]},activity_settings:{a:{action:'open',consumer:{id:'game',version:1}}}};
  const cachedTarget = {kind:'app',id:'same-global-content'};
  const beforeTarget = structuredClone(cachedTarget);
  const projector = new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget:async ()=>cachedTarget,registry:{resolve:({action})=>action==='open'?{id:'game',version:1}:null}});
  const first=await projector.project({plan,viewer:{},participantLaunchVersion:1});
  const second=await projector.project({plan:{...plan,plan_id:'p2'},viewer:{},participantLaunchVersion:1});
  expect(first.items.map(i=>i.metadata.uid)).toEqual(['a','b']);
  expect(first.items[0].participantLaunches.open.ref).not.toEqual(second.items[0].participantLaunches.open.ref);
  expect(first.items[1].participantLaunches).toBeUndefined();
  expect(cachedTarget).toEqual(beforeTarget);
  const older=(await projector.project({plan,viewer:{},participantLaunchVersion:null})).items[0];
  expect(older.disabled).toBeUndefined(); expect(older.actions.open).toBeDefined(); expect(older.participantLaunches).toBeUndefined();
  expect((await projector.project({plan,viewer:{},preview:true,participantLaunchVersion:1})).items.every(i=>i.disabled)).toBe(true);
});

it('plays an unbound aware action as a plain item (a screen never greys an activity) and leaves the cache untouched', async () => {
 const cached = {uid:'same',title:'Media',play:{contentId:'files:42'},image:'/art.jpg'};
 const plan={household_id:'h',series_id:'s',plan_id:'p',revision:1,week_of:'2026-11-09',title:'Gather',list:{sections:[{items:[{uid:'aware',title:'Game',open:{app:'game'}},cached]}]},activity_settings:{}};
 const before=structuredClone(plan);
 const projector=new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget:async({item})=>({kind:'app',id:item.uid}),registry:{resolve:({target})=>target.id==='aware'?{id:'game',version:1}:null}});
 const menu=await projector.project({plan,viewer:{},participantLaunchVersion:1});
 expect(menu.items[0].disabled).toBeUndefined();
 expect(menu.items[0].actions.open).toBeDefined();
 expect(menu.items[0].participantLaunches).toBeUndefined();
 expect(menu.items[1].actions.play).toBeDefined();
 expect(menu.items[1].thumbnail).toBe('/art.jpg');
 expect(plan).toEqual(before);
 const preview=await projector.project({plan,viewer:{},preview:true,participantLaunchVersion:1});
 expect(preview.items.every(item=>!Object.values(item.actions||{}).some(Boolean))).toBe(true);
});

it('keeps ordinary list navigation and Android actions available in a current plan', async () => {
 const plan={household_id:'h',series_id:'s',plan_id:'p',revision:1,week_of:'2026-11-09',title:'Gather',list:{sections:[{items:[{uid:'nav',title:'Folder',list:{contentId:'files:folder'}},{uid:'android',title:'App',android:{package:'org.test',activity:'Main'}}]}]},activity_settings:{}};
 const projector=new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget:async()=>{throw Error('no target');},registry:{resolve:()=>null}});
 const result=await projector.project({plan,participantLaunchVersion:1});
 expect(result.items[0].actions.list).toBeDefined();
 expect(result.items[1].android.package).toBe('org.test');
});

it('never greys an activity for a viewer without host authority: it plays as a plain open', async () => {
 const plan={household_id:'h',series_id:'s',plan_id:'p',revision:1,week_of:'2026-11-09',title:'Series A',list:{sections:[{items:[{uid:'charades',title:'Charades',open:{app:'party-games/charades:fhe'}}]}]},activity_settings:{charades:{action:'open',consumer:{id:'party-games',version:1}}}};
 const warned=[];
 const projector=new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),logger:{warn:(e,d)=>warned.push([e,d])},resolveTarget:async()=>{throw Object.assign(Error('Household host authority required'),{code:'authorization_denied'});},registry:{resolve:()=>({id:'party-games',version:1})}});
 const row=(await projector.project({plan,viewer:{role:'participant'},participantLaunchVersion:1})).items[0];
 expect(row.disabled).toBeUndefined();
 expect(row.actions.open).toBeDefined();
 expect(warned).toEqual([['agenda.projection.plain_launch',{itemUid:'charades',planId:'p',reason:'target_unavailable',code:'authorization_denied'}]]);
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
    registry: {resolve: () => null},
  });
  const tonight = await projector.project({plan, viewer: {}, label: 'Tonight'});
  expect(tonight.title).toBe('Together · Tonight');
  const later = await projector.project({plan, viewer: {}, label: 'Sun Dec 13', preview: true});
  expect(later.title).toBe('Together · Sun Dec 13 (Preview)');
});

describe('plain fallback seats the occurrence participants (F5)', () => {
  const people = [
    {id:'e1',person:{kind:'user',id:'parent-1'},display:{name:'Parent 1',avatar:null}},
    {id:'e2',person:{kind:'user',id:'child-1'},display:{name:'Child 1',avatar:null}},
    {id:'e3',person:{kind:'guest',id:'guest-1'},display:{name:'Guest 1',avatar:null}},
  ];
  let archived = new Set();
  const directory = {resolve: async ({person}) => ({display:{name:person.id,avatar:null},active:!archived.has(person.id)})};
  const consumer = {id:'item-type-a',version:1};
  const planWith = (settings, item = {uid:'a',title:'Game',open:{app:'item-type-a/x'}}, roster = people) => ({household_id:'h',series_id:'series-a',plan_id:writtenPlanId('2030-01-06'),meeting_on:'2030-01-06',revision:1,title:'A',participants:roster,list:{sections:[{items:[item,{uid:'b',title:'Clip',play:{contentId:'files:clip'}}]}]},activity_settings:settings});
  const bound = (participants = {mode:'plan'}) => ({a:{action:'open',participants,consumer}});
  const make = ({resolveTarget = async () => ({kind:'app',appId:'item-type-a'}), registry = {resolve:({target})=>target.appId==='item-type-a'?consumer:null}, logger = {warn(){}}} = {}) =>
    new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget,registry,directory,logger});

  it('an older device protocol seats everyone on the list', async () => {
    const menu = await make().project({plan:planWith(bound()),viewer:{},participantLaunchVersion:null});
    expect(menu.items[0].participantLaunches).toBeUndefined();
    expect(menu.items[0].actions.open.params.participants).toEqual(['parent-1','child-1','guest:guest-1']);
    expect(menu.items[1].actions.open).toBeUndefined();
    expect(menu.items[1].actions.play.params).toBeUndefined();
  });

  it('an explicit audience seats only that audience', async () => {
    const menu = await make().project({plan:planWith(bound({mode:'explicit',ids:['e2']})),viewer:{},participantLaunchVersion:null});
    expect(menu.items[0].actions.open.params.participants).toEqual(['child-1']);
  });

  it('setup_missing, setup_mismatch and target_unavailable also carry the participants', async () => {
    const missing = await make().project({plan:planWith({}),viewer:{},participantLaunchVersion:1});
    expect(missing.items[0].actions.open.params.participants).toEqual(['parent-1','child-1','guest:guest-1']);
    const mismatch = await make().project({plan:planWith({a:{action:'open',participants:{mode:'plan'},consumer:{id:'item-type-a',version:9}}}),viewer:{},participantLaunchVersion:1});
    expect(mismatch.items[0].actions.open.params.participants).toEqual(['parent-1','child-1','guest:guest-1']);
    const unavailable = await make({resolveTarget:async()=>{throw Object.assign(Error('no'),{code:'authorization_denied'});}}).project({plan:planWith(bound()),viewer:{},participantLaunchVersion:1});
    expect(unavailable.items[0].actions.open.params.participants).toEqual(['parent-1','child-1','guest:guest-1']);
  });

  it('keeps the open action params it already has', async () => {
    const item = {uid:'a',title:'Game',open:{app:'item-type-a/x',params:{autostart:true}}};
    const menu = await make().project({plan:planWith(bound(),item),viewer:{},participantLaunchVersion:null});
    expect(menu.items[0].actions.open.params).toEqual({autostart:true,participants:['parent-1','child-1','guest:guest-1']});
  });

  it('an unresolvable roster is logged and the row still plays without participants', async () => {
    const warned = [];
    const projector = new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec:new AgendaLaunchRefCodec(),resolveTarget:async()=>({kind:'app',appId:'item-type-a'}),registry:{resolve:()=>consumer},directory:{resolve:async()=>null},logger:{warn:(event,data)=>warned.push([event,data])}});
    const menu = await projector.project({plan:planWith(bound()),viewer:{},participantLaunchVersion:null});
    expect(menu.items[0].actions.open).toBeDefined();
    expect(menu.items[0].actions.open.params).toBeUndefined();
    expect(warned).toContainEqual(['agenda.projection.participants_unresolved',{planId:writtenPlanId('2030-01-06'),code:'invalid_participant_context',field:'participants.0.person'}]);
  });

  it('an anonymous seat among the chosen leaves the participants param off', async () => {
    const roster = [...people, {id:'e4',anonymous:true,display:{name:'Visitor',avatar:null}}];
    const info = [];
    const projector = make({logger:{warn(){},info:(event,data)=>info.push([event,data])}});
    const menu = await projector.project({plan:planWith(bound(),undefined,roster),viewer:{},participantLaunchVersion:null});
    expect(menu.items[0].actions.open).toBeDefined();
    expect(menu.items[0].actions.open.params).toBeUndefined();
    expect(info).toContainEqual(['agenda.projection.participants_not_seated',{planId:writtenPlanId('2030-01-06'),uid:'a',reason:'anonymous'}]);
    const explicit = await make().project({plan:planWith(bound({mode:'explicit',ids:['e1','e2']}),undefined,roster),viewer:{},participantLaunchVersion:null});
    expect(explicit.items[0].actions.open.params.participants).toEqual(['parent-1','child-1']);
  });

  it('an archived guest among the chosen leaves the participants param off', async () => {
    archived = new Set(['guest-1']);
    try {
      const menu = await make().project({plan:planWith(bound()),viewer:{},participantLaunchVersion:null});
      expect(menu.items[0].actions.open.params).toBeUndefined();
      const others = await make().project({plan:planWith(bound({mode:'explicit',ids:['e1']})),viewer:{},participantLaunchVersion:null});
      expect(others.items[0].actions.open.params.participants).toEqual(['parent-1']);
    } finally {
      archived = new Set();
    }
  });

  it('a participant launch row carries no participants param', async () => {
    const menu = await make().project({plan:planWith(bound()),viewer:{},participantLaunchVersion:1});
    expect(menu.items[0].participantLaunches.open).toBeDefined();
    expect(menu.items[0].actions.open.params).toBeUndefined();
  });
});
