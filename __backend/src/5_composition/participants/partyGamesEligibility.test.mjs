import {it,expect,vi} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import express from 'express';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import {installParticipantRuntime} from './installedRuntime.mjs';
import {hashValue} from '../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import {GamingApplication} from '../../../../__app_modules/games/party-games/server/application/runtime/GamingApplication.mjs';

// Weekly-plan publication was retired (0ea977c22f): a series is planned as one program and its
// lists are written per meeting date. Eligibility is enforced where a launch is decided: describe,
// the written list's projection, and the launch itself (inspect re-resolves the consumer from the
// authoritative target, and prepares the setup).
const setup={schema:'agenda-activity-setup/v1',action:'open',consumer:{id:'party-games',version:1},participants:{mode:'plan'},settings:{schema:'party-games-participant-setup/v1',autostart:false,charades:{default_clue_mode:'text',clue_modes:{}}}};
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
  const manifestStore={get:()=>({id:experience,version:1,hash:'c'.repeat(64),surfaces:[{id:'party-games',authority_modes:['remote']}]})};
  const gamingApplication=new GamingApplication({definitions,manifestStore});
  const peopleDirectory={resolve:async({person})=>person.kind===member.kind && person.id===member.id ? {person,display:{name:'Member A',avatar:null},active:true} : null};
  const runtime=installParticipantRuntime({enabled:true,configService:{getDefaultHouseholdId:()=> 'h',getHouseholdPath:()=>dir,getMediaDir:()=>dir,getHouseholdTimezone:()=>'UTC'},peopleDirectory,contentRegistry:{register(){},resolve:()=>null},contentServices:{contentIdResolver:{resolve:()=>null},contentCatalog:{getItem:async()=>null,capabilities:()=>[]}},gaming:{gamingApplication,definitions,manifestStore},logger:{info(){},warn(){},error(){}},clock:()=>new Date('2026-11-17T00:00:00Z')});
  const viewer={participant_id:'host',householdId:'h',role:'host'};
  const described=await runtime.service.describe({action:'open',target:{kind:'app',appId:'party-games',definitionId:id,participantConsumer:{id:'party-games',version:1}},viewer});
  if(eligible) expect(described).toBeTruthy(); else expect(described).toBeNull();
  const prepare=vi.spyOn(runtime.registry.get({id:'party-games',version:1}),'prepareSetup');
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={sub:'host',roles:['parent']};next();});app.use('/agendas',runtime.agenda.adminRouter);
  expect((await request(app).post('/agendas').send({title:'Together',meeting_day:'monday',series_id:'s',people:[{id:'pa',person:member}]})).status).toBe(201);
  // 2026-11-16 is the current meeting at the fixed clock (before the 03:00 rollover on the 17th).
  const added=await request(app).post('/agendas/s/commands').send({commands:[{op_id:'op-game',type:'add-row',rowId:'game',row:{title:'Game',item:{open:`party-games/${id}`},setup},section:'main',date:'2026-11-16'}]});
  expect(added.status).toBe(200);expect(added.body.applied).toEqual(['op-game']);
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
   expect(row.participantLaunches).toBeUndefined();expect(row.actions.open).toBeTruthy();
   // A reference built by hand for the ineligible row (correct plan, revision and target) is still refused at launch.
   const ref={schema:'participant-launch-ref/v1',provider:'agenda',ref:runtime.agenda.contextProvider.codec.encode({householdId:'h',planId:'s.occ-2026-11-16',itemUid:'game',revision:menu.revision,action:'open',targetDigest:hashValue({kind:'app',appId:'party-games',definitionId:id,surfaceId:'party-games'})})};
   await expect(runtime.service.inspect({ref,action:'open',viewer})).rejects.toMatchObject({code:'not_participant_item'});
   expect(prepare).not.toHaveBeenCalled();
  }
 } finally {rmSync(dir,{recursive:true,force:true});}
});
