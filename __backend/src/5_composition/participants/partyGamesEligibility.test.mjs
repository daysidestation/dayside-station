import {it,expect,vi} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import express from 'express';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import {installParticipantRuntime} from './installedRuntime.mjs';
import {GamingApplication} from '../../../../__app_modules/games/party-games/server/application/runtime/GamingApplication.mjs';

// A series is planned in its series file and each meeting's list is computed on read. Eligibility is
// enforced where a launch is decided: describe, the list's projection, and the launch itself (inspect
// re-resolves the consumer from the authoritative target, and prepares the setup).
const member={kind:'user',id:'member-a'};

it.each([
 ['casual','charades','activity-party',false,true],
 ['competitive','charades','activity-party',true,false],
 ['jeopardy','jeopardy','quiz',false,false],
 ['unspecified','charades','activity-party',undefined,false],
])('uses authoritative %s eligibility for describe, projection and launch of a program row',async(id,experience,rules,competition,eligible)=>{
 const dir=mkdtempSync(join(tmpdir(),'agenda-eligibility-'));
 try {
  const definition={experience:{id:experience,version:1},rule_module:{id:rules,version:1},competition,challenges:[{id:'word',prompt:'Bird'}]};
  const definitions={getCurrent:async()=>({definition,hash:'a'.repeat(64),artifacts:{rules_definition:{id,hash:'b'.repeat(64)}}})};
  // Each manifest declares its live capabilities: eligibility reads them, never the experience's name.
  const capabilities=experience==='charades' ? {per_participant_presentation:{setup_field:'charades_presentation',schema:'charades-presentation/v1',modes:['text','reader','image']},clue_history:{setup_field:'charades_history_ids'}} : {setup_versions:{jeopardy_flow_version:2,jeopardy_input_version:1}};
  const manifestStore={get:()=>({id:experience,version:1,hash:'c'.repeat(64),surfaces:[{id:'party-games',authority_modes:['remote']}],capabilities})};
  const gamingApplication=new GamingApplication({definitions,manifestStore});
  const peopleDirectory={resolve:async({person})=>person.kind===member.kind && person.id===member.id ? {person,display:{name:'Member A',avatar:null},active:true} : null};
  const runtime=installParticipantRuntime({enabled:true,configService:{getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir,getHouseholdAppConfigPath:()=>`${dir}/agendas/config.yml`,getMediaDir:()=>dir,getHouseholdTimezone:()=>'UTC'},peopleDirectory,contentRegistry:{register(){},resolve:()=>null},contentServices:{contentIdResolver:{resolve:()=>null},contentCatalog:{getItem:async()=>null,capabilities:()=>[]}},gaming:{gamingApplication,definitions,manifestStore},logger:{info(){},warn(){},error(){}},clock:()=>new Date('2026-11-17T00:00:00Z')});
  const viewer={participant_id:'host',householdId:'h',role:'host'};
  const described=await runtime.service.describe({action:'open',target:{kind:'app',appId:'party-games',definitionId:id,participantConsumer:{id:'party-games',version:1}},viewer});
  if(eligible) expect(described).toBeTruthy(); else expect(described).toBeNull();
  const prepare=vi.spyOn(runtime.registry.get({id:'party-games',version:1}),'prepareSetup');
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/agendas',runtime.agenda.adminRouter);
  expect((await request(app).post('/agendas').send({title:'Together',meeting_day:'monday',series_id:'s',people:[{id:'pa',person:member}]})).status).toBe(201);
  // 2026-11-16 is the current meeting at the fixed clock (before the 03:00 rollover on the 17th).
  // The planner adds the item as a series command (the program's own add-row is refused planner_series).
  const added=await request(app).post('/agendas/s/commands').send({op_id:'op-game',commands:[{aggregate:'series',type:'addItem',item:{id:'game',title:'Game',target:`app:party-games/${id}`,action:'open',itemType:'party-games',availability:{span:{from:'2026-11-16'}}},placement:{section:'main'}}]});
  expect(added.status,JSON.stringify(added.body)).toBe(200);expect(added.body).toMatchObject({op_id:'op-game',replayed:false});
  const menu=await runtime.agenda.contentAdapter.getList('s',{viewer,participantLaunchVersion:1});
  const row=menu.items.find(item=>item.metadata?.uid==='game');
  expect(row.disabled).not.toBe(true);
  expect(prepare).not.toHaveBeenCalled();
  if(eligible) {
   expect(row.participantLaunches.open.provider).toBe('agenda');
   const options=await runtime.service.inspect({ref:row.participantLaunches.open,action:'open',viewer});
   expect(options.ready).toBe(true);expect(options.participant_summary).toEqual([{key:'user:member-a',display:{name:'Member A',avatar:null}}]);
   expect(prepare).toHaveBeenCalledOnce();
  } else {
   // Every row of the current list carries a launch reference (H4): the ineligible row's launches plain, passing
   // its ordinary action through, with no item type and nobody seated.
   expect(row.actions.open).toBeTruthy();
   const ref={schema:'participant-launch-ref/v1',provider:'agenda',ref:runtime.agenda.contextProvider.codec.encode({householdId:'h',occurrenceId:'s/2026-11-16',itemId:'game',action:'open'})};
   expect(row.participantLaunches.open).toEqual(ref);
   expect(await runtime.service.inspect({ref,action:'open',viewer})).toMatchObject({consumer:null,passthrough:true,choices:[]});
   expect(prepare).not.toHaveBeenCalled();
  }
 } finally {rmSync(dir,{recursive:true,force:true});}
});

// A casual activity game whose manifest declares no capabilities (no key, null) or malformed
// ones reads as having none: the planner, the TV menu and the launch never crash; the row is
// an ordinary game, and the manifest is warned of once.
it.each([
 ['absent',undefined],
 ['null',null],
 ['malformed',{per_participant_presentation:{setup_field:'picks',schema:'picks/v1',modes:[]}}],
])('a casual game whose manifest capabilities are %s is described, listed and launched as an ordinary game',async(reason,declared)=>{
 const [id,experience,rules,competition,eligible]=['casual','charades','activity-party',false,false];
 const dir=mkdtempSync(join(tmpdir(),'agenda-eligibility-'));
 try {
  const definition={experience:{id:experience,version:1},rule_module:{id:rules,version:1},competition,challenges:[{id:'word',prompt:'Bird'}]};
  const definitions={getCurrent:async()=>({definition,hash:'a'.repeat(64),artifacts:{rules_definition:{id,hash:'b'.repeat(64)}}})};
  const manifestStore={get:()=>({id:experience,version:1,hash:'c'.repeat(64),surfaces:[{id:'party-games',authority_modes:['remote']}],...(declared===undefined ? {} : {capabilities:declared})})};
  const warnings=[];
  const gamingApplication=new GamingApplication({definitions,manifestStore,logger:{warn:(event,data)=>warnings.push({event,data}),info(){},error(){}}});
  const peopleDirectory={resolve:async({person})=>person.kind===member.kind && person.id===member.id ? {person,display:{name:'Member A',avatar:null},active:true} : null};
  const runtime=installParticipantRuntime({enabled:true,configService:{getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir,getHouseholdAppConfigPath:()=>`${dir}/agendas/config.yml`,getMediaDir:()=>dir,getHouseholdTimezone:()=>'UTC'},peopleDirectory,contentRegistry:{register(){},resolve:()=>null},contentServices:{contentIdResolver:{resolve:()=>null},contentCatalog:{getItem:async()=>null,capabilities:()=>[]}},gaming:{gamingApplication,definitions,manifestStore},logger:{info(){},warn(){},error(){}},clock:()=>new Date('2026-11-17T00:00:00Z')});
  const viewer={participant_id:'host',householdId:'h',role:'host'};
  const described=await runtime.service.describe({action:'open',target:{kind:'app',appId:'party-games',definitionId:id,participantConsumer:{id:'party-games',version:1}},viewer});
  if(eligible) expect(described).toBeTruthy(); else expect(described).toBeNull();
  const prepare=vi.spyOn(runtime.registry.get({id:'party-games',version:1}),'prepareSetup');
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/agendas',runtime.agenda.adminRouter);
  expect((await request(app).post('/agendas').send({title:'Together',meeting_day:'monday',series_id:'s',people:[{id:'pa',person:member}]})).status).toBe(201);
  // 2026-11-16 is the current meeting at the fixed clock (before the 03:00 rollover on the 17th).
  // The planner adds the item as a series command (the program's own add-row is refused planner_series).
  const added=await request(app).post('/agendas/s/commands').send({op_id:'op-game',commands:[{aggregate:'series',type:'addItem',item:{id:'game',title:'Game',target:`app:party-games/${id}`,action:'open',itemType:'party-games',availability:{span:{from:'2026-11-16'}}},placement:{section:'main'}}]});
  expect(added.status,JSON.stringify(added.body)).toBe(200);expect(added.body).toMatchObject({op_id:'op-game',replayed:false});
  const menu=await runtime.agenda.contentAdapter.getList('s',{viewer,participantLaunchVersion:1});
  const row=menu.items.find(item=>item.metadata?.uid==='game');
  expect(row.disabled).not.toBe(true);
  expect(prepare).not.toHaveBeenCalled();
  if(eligible) {
   expect(row.participantLaunches.open.provider).toBe('agenda');
   const options=await runtime.service.inspect({ref:row.participantLaunches.open,action:'open',viewer});
   expect(options.ready).toBe(true);expect(options.participant_summary).toEqual([{key:'user:member-a',display:{name:'Member A',avatar:null}}]);
   expect(prepare).toHaveBeenCalledOnce();
  } else {
   // Every row of the current list carries a launch reference (H4): the ineligible row's launches plain, passing
   // its ordinary action through, with no item type and nobody seated.
   expect(row.actions.open).toBeTruthy();
   const ref={schema:'participant-launch-ref/v1',provider:'agenda',ref:runtime.agenda.contextProvider.codec.encode({householdId:'h',occurrenceId:'s/2026-11-16',itemId:'game',action:'open'})};
   expect(row.participantLaunches.open).toEqual(ref);
   expect(await runtime.service.inspect({ref,action:'open',viewer})).toMatchObject({consumer:null,passthrough:true,choices:[]});
   expect(prepare).not.toHaveBeenCalled();
  }
  expect(warnings.filter(line=>line.event==='party-games.capability.missing')).toEqual([{event:'party-games.capability.missing',data:expect.objectContaining({experienceId:'charades',version:1,reason:reason==='malformed'?'malformed':'absent'})}]);
 } finally {rmSync(dir,{recursive:true,force:true});}
});
