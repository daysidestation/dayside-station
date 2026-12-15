import React from 'react';
import {it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {MenuNavigationProvider} from '../../../../__capabilities/screen-host/browser/menu-context.mjs';
import {ScreenOverlayProvider} from '../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import {createParticipantBrowserRegistry} from '../../../../frontend/src/composition/participants/participantBrowserRegistry.js';
import {AgendaMenuHost} from '../../../../__app_modules/household/agenda/browser/AgendaMenuHost.jsx';
import {createAgendaMenuController} from '../../../../__app_modules/household/agenda/browser/agendaMenuController.js';
import MenuStack from '../../../../__app_modules/media/media/browser/menu/MenuStack.jsx';
import {agendaLaunchWiring} from '../../../../__app_modules/household/agenda/server/testing/launchWiring.mjs';
import {writtenPlanId} from '../../../../__app_modules/household/agenda/server/testing/writtenListIds.mjs';
import {OccurrenceId} from '../../../../__app_modules/household/agenda/server/domain/ids.mjs';
import {AgendaMenuProjector} from '../../../../__app_modules/household/agenda/server/application/AgendaMenuProjector.mjs';
import {AgendaContentAdapter} from '../../../../__app_modules/household/agenda/server/adapters/AgendaContentAdapter.mjs';
import {YamlAgendaRepository} from '../../../../__app_modules/household/agenda/server/adapters/YamlAgendaRepository.mjs';
import {YamlAgendaLaunchLedger} from '../../../../__app_modules/household/agenda/server/adapters/YamlAgendaLaunchLedger.mjs';
import {AgendaLaunchRefCodec} from '../../../../__app_modules/household/agenda/server/adapters/AgendaLaunchRefCodec.mjs';
import {ListMenuProjector} from '../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import {toListItem} from '../../../../__capabilities/content-catalog/server/api/list.mjs';
import {ParticipantLaunchService,ParticipantConsumerRegistry,hashValue} from '../../../../__capabilities/content-catalog/server/participant-launch.mjs';
vi.mock('../../../../frontend/src/lib/api.mjs',async original=>({...await original(),DaylightAPI:vi.fn().mockResolvedValue({})}));
vi.mock('../../../../__app_modules/media/media/browser/menu/PlexMenuRouter.jsx',()=>({PlexMenuRouter:()=>null}));
vi.mock('../../../../__app_modules/media/media/browser/surround-host.mjs',()=>({default:({children})=>children}));
vi.mock('../../../../__app_modules/media/media/browser/playback.mjs',()=>({default:()=>null,PlayerOverlayLoading:()=>null}));
it.each(['root','nested'])('returns a saved activity to its dated preview after injected rollover from %s',async entry=>{
 const dir=mkdtempSync(path.join(tmpdir(),'agenda-rollover-'));
 try {
  let now=new Date('2026-11-17T00:00:00Z');const target={kind:'content',source:'neutral',id:'neutral:one',capabilities:{displayable:{action:'display',participantConsumer:{id:'neutral',version:1}}}};
  // A list written for the 2026-11-16 meeting; the meeting rolls over to 2026-11-23 once the clock passes it.
  const date='2026-11-16',planId=writtenPlanId(date,'series-a'),itemUid='item_'+ 'b'.repeat(123);
  const plan={schema:'agenda-plan/v2',household_id:'home',series_id:'series-a',plan_id:planId,meeting_on:date,revision:1,status:'open',title:'Week',participants:[{id:'e1',person:{kind:'user',id:'parent-1'},display:{name:'Parent 1',avatar:null}}],list:{sections:[{uid:'s',items:[{uid:itemUid,title:'Activity',display:{contentId:'neutral:one'}}]}]},activity_settings:{[itemUid]:{action:'display',participants:{mode:'plan'},consumer:{id:'neutral',version:1},settings:{}}}};
  const series={schema:'agenda-series/v2',title:'Series',status:'active',calendar:{frequency:'weekly',timezone:'UTC',meeting_day:'monday',rollover:'03:00'}};
  const currentDate=()=>(now<new Date('2026-11-20T00:00:00Z') ? date : '2026-11-23');
  const programs={
   store:{readSeries:async()=>({document:series}),listOccurrences:async()=>[{date,document:plan}],readHistory:async()=>({held:{},aliases:{}})},
   service:{currentMeeting:async()=>({series,current:{date:currentDate(),heldOn:currentDate(),isToday:false},skipped:null})},
  };
  const repo=new YamlAgendaRepository({pathForHousehold:()=>dir});repo.readPlan=async()=>({document:plan});repo.readSeries=async()=>({document:series});repo.readPlanInSeries=async({planId:id})=>(id===planId ? {document:plan} : null);
  const store=new YamlAgendaLaunchLedger({repository:repo,pathForHousehold:()=>dir}),codec=new AgendaLaunchRefCodec();
  // A long opaque reference still travels intact.
  expect(codec.encode({householdId:'home',occurrenceId:OccurrenceId.of('series-a',date),itemId:itemUid,action:'display'}).length).toBeGreaterThan(256);
  const consumer={id:'neutral',version:1,targets:[{action:'display',kind:'content',source:'neutral',capability:'displayable'}],describe:()=>({participantRequirement:'required',minParticipants:1,maxParticipants:3,selectorSupport:['all']}),prepareSetup:async()=>({schema:'participant-prepared-setup/v1',consumer:{id:'neutral',version:1},setup:{schema:'neutral/v1',data:{}},preview:{schema:'neutral-preview/v1',data:{}},artifacts:[],confirmation:'required'}),begin:async({snapshot})=>({schema:'participant-launch-result/v1',kind:'ready',launch_id:snapshot.launch_id,consumer:snapshot.consumer,snapshot_hash:snapshot.snapshot_hash,participant_context:snapshot.participant_context,runtime_ref:{provider:'runtime-a',id:snapshot.launch_id},output:{schema:'neutral-output/v1',data:{}}})};
  const registry=new ParticipantConsumerRegistry();registry.register({consumer});const resolveTarget=async()=>target;
  const directory={resolve:async()=>({active:true,display:{name:'Parent 1',avatar:null}})};
  const {provider}=agendaLaunchWiring({repository:repo,store,codec,registry,directory,resolveTarget,programs:programs.service});
  const service=new ParticipantLaunchService({registry,providers:[provider],resolveDirectTarget:async({target:t})=>t,logger:{info(){}}});
  const projector=new AgendaMenuProjector({listProjector:new ListMenuProjector(),codec,resolveTarget,logger:{warn(){}}});
  const adapter=new AgendaContentAdapter({repository:repo,projector,programs,clock:()=>now,resolveHousehold:async()=> 'home',logger:{info(){},warn(){},debug(){}}});
  const fetcher=async (url,options)=>{expect(options.headers['X-Daylight-Participant-Launch-Version']).toBe('1');const address=decodeURIComponent(url.split('/agenda/')[1]);const menu=await adapter.getList(address,{viewer:{},participantLaunchVersion:1});return {ok:true,json:async()=>({...menu,items:menu.items.map(item=>toListItem(item))})};};
  const client=Object.fromEntries(['inspect','begin'].map(op=>[op,input=>service[op]({...input,viewer:{}})]));
  const browserRegistry=createParticipantBrowserRegistry([{consumer:{id:'neutral',version:1},outputSchema:'neutral-output/v1',previewSchema:'neutral-preview/v1',preview:()=> <p>Neutral preview</p>,mount:({onExit})=><button onClick={()=>{now=new Date('2026-11-24T00:00:00Z');onExit();}}>Roll over and return</button>}]);
  const resolveMenuSource=async id=>({contentId:id,controller:createAgendaMenuController(id,{fetcher})});
  render(<MenuNavigationProvider><ScreenOverlayProvider>{entry==='root' ? <AgendaMenuHost contentId="agenda:series-a/current" fetcher={fetcher} participantClient={client} participantRegistry={browserRegistry}/> : <MenuStack rootMenu={{title:'Caller',items:[{label:'Open week',list:{contentId:'agenda:series-a/current'}}]}} resolveMenuSource={resolveMenuSource} participantClient={client} participantRegistry={browserRegistry}/>}</ScreenOverlayProvider></MenuNavigationProvider>);
  if(entry==='nested') fireEvent.click(await screen.findByText('Open week'));
  fireEvent.click(await screen.findByText('Activity'));fireEvent.click(await screen.findByRole('button',{name:'Start'}));fireEvent.click(await screen.findByText('Roll over and return'));
  const activity=await screen.findByText('Activity');await waitFor(()=>expect(activity.closest('.menu-item')).toHaveClass('active'));expect(await screen.findByText(/Preview only/i)).toBeTruthy();if(entry==='nested'){fireEvent.popState(window);expect(await screen.findByText('Open week')).toBeTruthy();}
 } finally {rmSync(dir,{recursive:true,force:true});}
});
