import {it,expect,describe} from 'vitest';
import {AgendaLaunchRefCodec} from '../adapters/AgendaLaunchRefCodec.mjs';
import {hashValue, ItemTypeRegistry} from '../../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { writtenPlanId } from '../testing/writtenListIds.mjs';
import { agendaLaunchWiring } from '../testing/launchWiring.mjs';
import { AgendaContentId, OccurrenceId } from '../domain/ids.mjs';

const DATE = '2026-12-13';
const SERIES = 'series-a';
/** A written list's plan id on the wire: series-qualified, since plan ids repeat across series. */
const LAUNCH_PLAN_ID = `${SERIES}.${writtenPlanId(DATE, SERIES)}`;
const appTarget = {kind:'app',appId:'fake',participantConsumer:{id:'fake',version:1}};
const contentTarget = {kind:'content',source:'example',capabilities:{display:{participantConsumer:{id:'fake',version:1}}}};

function fakeConsumer(overrides = {}) {
 return {
  id:'fake',version:1,
  targets:[{action:'open',kind:'app',appId:'fake'},{action:'display',kind:'content',source:'example',capability:'display'}],
  describe:()=>({participantRequirement:'optional',minParticipants:1,maxParticipants:5,selectorSupport:['all','explicit']}),
  prepareSetup:async()=>{throw Error('must not prepare');},
  begin:async()=>{throw Error('must not begin');},
  ...overrides,
 };
}
function registryOf(consumer = fakeConsumer()) { const registry=new ItemTypeRegistry(); registry.register({consumer}); return registry; }

const people = [
 {id:'e1',person:{kind:'user',id:'parent-1'},display:{name:'Saved parent',avatar:null}},
 {id:'e2',person:{kind:'user',id:'child-1'},display:{name:'Saved child',avatar:null}},
];
/** A written list for DATE, one item `item` acting `action`. */
function writtenList({action='open', participants=structuredClone(people), binding={participants:{mode:'plan'}}, ...rest} = {}) {
 const item = action === 'display' ? {uid:'item',title:'Show',display:'x'} : {uid:'item',title:'Game',open:'fake'};
 return {
  schema:'agenda-plan/v2',household_id:'home',series_id:SERIES,plan_id:writtenPlanId(DATE, SERIES),meeting_on:DATE,
  revision:2,status:'open',title:'Together',participants,
  list:{sections:[{uid:'s',items:[item]}]},
  activity_settings:binding ? {item:{schema:'agenda-activity-setup/v1',action,consumer:{id:'fake',version:1},settings:{},...binding}} : {},
  ...rest,
 };
}
const known = new Set(['user:parent-1','user:child-1']);
const directoryOf = (names = {}) => ({resolve:async({person})=>{const ref=`${person.kind}:${person.id}`;return known.has(ref)?{active:true,display:{name:names[ref] ?? ref,avatar:null}}:null;}});

function providerFor({plan, target = appTarget, currentDate = DATE, series = {status:'active'}, directory = directoryOf(), registry = registryOf(), store = {}, logger = {warn(){},info(){}}, authorize = async()=>true, onLaunched = null, alsoToday = []}) {
 const repository={readPlan:async()=>(plan ? {document:plan} : null),readSeries:async()=>({document:series})};
 return agendaLaunchWiring({
  repository, store, codec:new AgendaLaunchRefCodec(), registry, directory, authorize, logger,
  resolveTarget:async()=>structuredClone(target),
  programs:{currentMeeting:async()=>({current:{date:currentDate}, alsoToday})}, onLaunched,
 }).provider;
}
const codec = new AgendaLaunchRefCodec();
const OCCURRENCE = `${SERIES}/${DATE}`;
const refFor = ({action='open', ...overrides} = {}) => codec.encode({householdId:'home',occurrenceId:OCCURRENCE,itemId:'item',action,...overrides});
/** A ref as the v1 codec wrote it: plan id, revision and target digest (menus open at deploy time). */
const legacyRefFor = ({action='open', target=appTarget, planId=LAUNCH_PLAN_ID, revision=2, targetDigest=hashValue(target)} = {}) =>
 `agl_${Buffer.from(JSON.stringify(['agenda-launch-ref/v1','home',planId,'item',revision,action,targetDigest])).toString('base64url')}`;

it('authorizes retained access independently from live policy and names people from the directory',async()=>{
 const plan=writtenList({action:'display'}); const store={};
 const provider=providerFor({plan,target:contentTarget,store,directory:directoryOf({'user:parent-1':'Changed'})});
 const ref=refFor({action:'display'});
 expect((await provider.authorizeAccess(ref,{action:'display',viewer:{}})).scope_key).toBe(JSON.stringify(['home',SERIES,LAUNCH_PLAN_ID,'item','display']));
 const source=await provider.resolve(ref,{viewer:{}});
 expect(source.roster.map(entry=>entry.key)).toEqual(['user:parent-1','user:child-1']);
 expect(source.roster[0]).toMatchObject({participant_id:'parent-1',identity:{kind:'user',id:'parent-1'},display:{name:'Changed'}});
 expect(source.selector).toEqual({schema:'participant-selector/v1',mode:'all'});
 plan.status='held'; plan.list.sections[0].items=[];
 expect((await provider.authorizeAccess(ref,{action:'display',viewer:{}})).scope_key).toBe(JSON.stringify(['home',SERIES,LAUNCH_PLAN_ID,'item','display']));
 await expect(provider.resolve(ref,{viewer:{}})).rejects.toMatchObject({code:'launch_not_found'});
});

it('a further meeting of a day (a bonus, Phase 9) launches from its own list, in its own scope',async()=>{
 const plan=writtenList({action:'display', plan_id:writtenPlanId(DATE, SERIES, 1)});
 // It launches while it is shown with the day's meeting ("Also tonight"), by its own id.
 const provider=providerFor({plan,target:contentTarget,alsoToday:[{occurrenceId:`${OCCURRENCE}-1`}]});
 const ref=codec.encode({householdId:'home',occurrenceId:`${OCCURRENCE}-1`,itemId:'item',action:'display'});
 const access=await provider.authorizeAccess(ref,{action:'display',viewer:{}});
 expect(access.scope_key).toBe(JSON.stringify(['home',SERIES,`${LAUNCH_PLAN_ID}-1`,'item','display']));
 expect(access.occurrence_key).toBe(JSON.stringify(['home',`${OCCURRENCE}-1`]));
 const source=await provider.resolve(ref,{viewer:{}});
 expect(source.scope.id).toBe(`${LAUNCH_PLAN_ID}-1`);
 expect(source.roster.map(entry=>entry.key)).toEqual(['user:parent-1','user:child-1']);
});

it('prepares a draft item the way a launch does: the explicit audience is applied before, the selector is all',async()=>{
 const plan=writtenList({action:'display',binding:{participants:{mode:'explicit',ids:['e2']}}});
 const provider=agendaLaunchWiring({registry:registryOf(),directory:directoryOf(),resolveTarget:async()=>contentTarget}).provider;
 const source=await provider.resolveDraft({plan,itemUid:'item',viewer:{}});
 expect(source.selector).toEqual({schema:'participant-selector/v1',mode:'all'});
 expect(source.roster.map(entry=>entry.key)).toEqual(['user:child-1']);
 expect(source.target).toEqual(contentTarget);
 expect(source.consumer).toEqual({id:'fake',version:1});
 expect(source.settings).toMatchObject({itemType:'fake',perParticipant:{}});
});

it('rejects a fresh launch from an archived series',async()=>{
 const provider=providerFor({plan:writtenList(),series:{status:'archived'}});
 await expect(provider.resolve(refFor(),{viewer:{}})).rejects.toMatchObject({code:'agenda_not_launchable'});
});

it('rejects foreign households and weekly plans; a planner edit between menu and tap does not refuse the tap',async()=>{
 const plan=writtenList();
 const provider=providerFor({plan});
 await expect(provider.authorizeAccess(refFor({householdId:'foreign'}),{action:'open',viewer:{}})).rejects.toMatchObject({code:'launch_not_found'});
 // A weekly plan's id is not an occurrence: it is no launch source.
 await expect(provider.resolve(legacyRefFor({planId:'plan'}),{viewer:{}})).rejects.toMatchObject({code:'invalid_participant_launch_ref'});
 // Staleness is semantic: a v1 ref with an older revision or another target digest still launches the item.
 expect((await provider.resolve(legacyRefFor({revision:1}),{viewer:{}})).roster).toHaveLength(2);
 expect((await provider.resolve(legacyRefFor({targetDigest:'a'.repeat(64)}),{viewer:{}})).roster).toHaveLength(2);
 // Another occurrence of the series has no list: not found.
 await expect(provider.resolve(refFor({occurrenceId:`${SERIES}/2026-12-20`}),{viewer:{}})).rejects.toMatchObject({code:'launch_not_found'});
 // The item's action changed under the reference: refused.
 await expect(provider.resolve(refFor({action:'display'}),{viewer:{}})).rejects.toMatchObject({code:'invalid_participant_launch_ref'});
 // The item left the list: refused.
 plan.list.sections[0].items=[];
 await expect(provider.resolve(refFor(),{viewer:{}})).rejects.toMatchObject({code:'launch_not_found'});
});

function validatorWithDoubles(factory,{provider,setupResolver}) {
 if (!provider.validateRoster) provider.validateRoster=async()=>[];
 if (!provider.resolveTarget) provider.resolveTarget=async()=>({});
 if (!setupResolver.registry) setupResolver.registry={resolve:()=>null};
 return factory({provider,setupResolver});
}

it('uses shared setup preparation for Admin activity validation without retaining',async()=>{
 const {createAgendaActivityValidator}=await import('./AgendaParticipantContextProvider.mjs');
 const seen=[];const provider={resolveDraft:async({itemUid})=>({itemUid})};
 const setupResolver={resolve:async({resolvedSource})=>{seen.push(resolvedSource.itemUid);if(resolvedSource.itemUid==='bad')throw Object.assign(Error('Incomplete'),{code:'invalid_session_setup',field:'settings'});}};
 const validate=validatorWithDoubles(createAgendaActivityValidator,{provider,setupResolver});
 const result=await validate({plan:{activity_settings:{good:{},bad:{}}},viewer:{}});
 expect(seen).toEqual(['good','bad']);expect(result).toEqual({valid:false,errors:[{field:'activity_settings.bad.settings',message:'Incomplete',code:'invalid_session_setup'}]});
});

it('passes the retained item and action to the authority boundary',async()=>{
 let requested;
 const provider=providerFor({plan:writtenList(),authorize:async value=>{requested=value;return true;}});
 await provider.authorizeAccess(refFor(),{action:'open',viewer:{id:'viewer'}});expect(requested).toMatchObject({itemUid:'item',action:'open',viewer:{id:'viewer'}});
});

it('propagates temporary service failure during Admin validation',async()=>{
 const {createAgendaActivityValidator}=await import('./AgendaParticipantContextProvider.mjs');
 const validate=validatorWithDoubles(createAgendaActivityValidator,{provider:{resolveDraft:async()=>({})},setupResolver:{resolve:async()=>{throw Object.assign(Error('Unavailable'),{code:'service_unavailable'});}}});
 await expect(validate({plan:{activity_settings:{item:{}}},viewer:{}})).rejects.toMatchObject({code:'service_unavailable'});
});

it('drops a person the directory does not know from a launch (logged), and Admin validation still reports them at their roster path',async()=>{
 const {createAgendaActivityValidator}=await import('./AgendaParticipantContextProvider.mjs');
 const plan=writtenList({participants:[...structuredClone(people),{id:'e3',person:{kind:'guest',id:'missing'},display:{name:'Saved',avatar:null}}]});
 const warned=[];
 const provider=providerFor({plan,logger:{warn:(event,data)=>warned.push([event,data]),info(){}}});
 const source=await provider.resolve(refFor(),{viewer:{}});
 expect(source.roster.map(entry=>entry.key)).toEqual(['user:parent-1','user:child-1']);
 expect(warned).toContainEqual(['agenda.participant.unresolved',{itemId:'item',ref:'guest:missing'}]);
 const validate=validatorWithDoubles(createAgendaActivityValidator,{provider,setupResolver:{resolve:async()=>{throw Error('unexpected')}}});
 expect(await validate({plan,viewer:{}})).toMatchObject({valid:false,errors:[{code:'invalid_participant_context',field:'participants.2.person'}]});
});

it('maps shared selector errors to the authored activity selector in Admin validation',async()=>{
 const {createAgendaActivityValidator}=await import('./AgendaParticipantContextProvider.mjs');
 const provider={resolveDraft:async()=>({})};const setupResolver={resolve:async()=>{throw Object.assign(Error('Empty'),{code:'participant_context_required',field:'selector.keys'});}};
 const validate=validatorWithDoubles(createAgendaActivityValidator,{provider,setupResolver});
 expect(await validate({plan:{activity_settings:{item:{}}},viewer:{}})).toMatchObject({valid:false,errors:[{code:'participant_context_required',field:'activity_settings.item.participants.ids'}]});
});

it('launches through the capability with the date\'s named people: anonymous and unknown seats are left out and logged',async()=>{
 const {MemoryLaunchRepository,LaunchContext}=await import('../../../../../__capabilities/content-catalog/server/participant-launch.mjs');
 const plan=writtenList({participants:[
  ...structuredClone(people),
  {id:'e3',anonymous:true,display:{name:'Visitor',avatar:null}},
  {id:'e4',person:{kind:'guest',id:'unknown'},display:{name:'Saved',avatar:null}},
 ]});
 const contexts=[];
 const consumer=fakeConsumer({prepareSetup:async({participantContext,settings})=>{contexts.push({participantContext,settings});return {schema:'participant-prepared-setup/v1',consumer:{id:'fake',version:1},setup:{schema:'fake/v1',data:{}},preview:{schema:'preview/v1',data:{}},artifacts:[],confirmation:'required'};}});
 const registry=registryOf(consumer);
 const warned=[];
 const store={inspect:async(_,build)=>build([]),reserve:async(_,build)=>build([])};
 const provider=providerFor({plan,registry,store,logger:{warn:(event,data)=>warned.push([event,data]),info(){}}});
 const service=new LaunchContext({repository:new MemoryLaunchRepository(),registry,providers:[provider],resolveDirectTarget:async()=>appTarget,logger:{info(){}}});
 const ref={schema:'participant-launch-ref/v1',provider:'agenda',ref:refFor()};
 await service.inspect({ref,action:'open',viewer:{}});
 expect(contexts).toHaveLength(1);
 expect(contexts[0].participantContext.participants.map(entry=>entry.key)).toEqual(['user:parent-1','user:child-1']);
 expect(contexts[0].settings).toMatchObject({itemType:'fake',item:{},perParticipant:{}});
 expect(warned).toContainEqual(['agenda.participant.unnamed',{itemId:'item',count:1}]);
 expect(warned).toContainEqual(['agenda.participant.unresolved',{itemId:'item',ref:'guest:unknown'}]);
});

it('refuses a launch nobody named can take part in, at runtime and in Admin validation',async()=>{
 const {createAgendaActivityValidator}=await import('./AgendaParticipantContextProvider.mjs');
 const {ParticipantSetupResolver}=await import('../../../../../__capabilities/content-catalog/server/participant-launch.mjs');
 const plan=writtenList({participants:[{id:'e3',anonymous:true,display:{name:'Visitor',avatar:null}}]});
 const registry=registryOf();
 const provider=providerFor({plan,registry});
 await expect(provider.resolve(refFor(),{viewer:{}})).rejects.toMatchObject({code:'participants_out_of_range'});
 const validate=validatorWithDoubles(createAgendaActivityValidator,{provider,setupResolver:new ParticipantSetupResolver({registry})});
 expect(await validate({plan,viewer:{}})).toMatchObject({valid:false,errors:[{code:'participants_out_of_range'}]});
});

it('validates the roster even without activity bindings',async()=>{
 const {createAgendaActivityValidator}=await import('./AgendaParticipantContextProvider.mjs');
 const provider=agendaLaunchWiring({registry:registryOf(),resolveTarget:async()=>({})}).provider;
 const validate=createAgendaActivityValidator({provider,setupResolver:{resolve:async()=>{throw Error('unexpected')},registry:{resolve:()=>null}}});
 const plan={household_id:'home',plan_id:'p',revision:1,participants:[{id:'r',person:{kind:'guest',id:'missing'},display:{name:'Visitor',avatar:null}}],list:{sections:[]},activity_settings:{}};
 expect(await validate({plan,viewer:{}})).toMatchObject({valid:false,errors:[{field:'participants.0.person',code:'invalid_participant_context'}]});
});
it('requires an authored binding for registered targets and leaves ordinary media unprepared',async()=>{
 const {createAgendaActivityValidator}=await import('./AgendaParticipantContextProvider.mjs');let prepares=0;
 const provider=agendaLaunchWiring({registry:registryOf(),resolveTarget:async({item})=>({kind:'content',id:item.uid})}).provider;
 const setupResolver={registry:{resolve:({target})=>target.id==='aware'?{id:'fake',version:1}:null},resolve:async()=>{prepares++;}};
 const validate=validatorWithDoubles(createAgendaActivityValidator,{provider,setupResolver});
 const plan={household_id:'home',plan_id:'p',revision:1,participants:[],list:{sections:[{items:[{uid:'aware',play:'a'},{uid:'ordinary',play:'b'}]}]},activity_settings:{}};
 expect(await validate({plan,viewer:{}})).toMatchObject({valid:false,errors:[{field:'activity_settings.aware',code:'participant_setup_required'}]});expect(prepares).toBe(0);
});

it('validates ordinary list navigation without preparing participants',async()=>{
 const {createAgendaActivityValidator}=await import('./AgendaParticipantContextProvider.mjs');
 const seen=[];const provider={validateRoster:async()=>{},resolveTarget:async input=>{seen.push(input.action);return {kind:'content',source:'menu',capabilities:{listable:{action:'list'}}};}};
 const registry={resolve:()=>null};const validate=createAgendaActivityValidator({provider,setupResolver:{registry,resolve:async()=>{throw Error('must not prepare');}}});
 const result=await validate({plan:{list:{sections:[{items:[{uid:'nav',list:{contentId:'menu:songs'}}]}]},activity_settings:{}},viewer:{}});
 expect(result.valid).toBe(true);expect(seen).toEqual(['list']);
});

describe('a list written for one meeting date', () => {
  it('launches while its meeting is the current one, labelled by the meeting date', async () => {
    const source = await providerFor({ plan: writtenList(), currentDate: DATE }).resolve(refFor(), { viewer: {} });
    expect(source.sourceLabel).toBe('Sun Dec 13');
  });

  it('does not launch for another meeting date, or once held', async () => {
    const refused = { code: 'agenda_not_launchable' };
    await expect(providerFor({ plan: writtenList(), currentDate: '2026-12-20' }).resolve(refFor(), { viewer: {} })).rejects.toMatchObject(refused);
    const held = writtenList({ status: 'held' });
    await expect(providerFor({ plan: held, currentDate: DATE }).resolve(refFor(), { viewer: {} })).rejects.toMatchObject(refused);
  });
});

it('a v1 ref (menus open at deploy time) reaches the same scope as the v2 ref for the same item',async()=>{
 const provider=providerFor({plan:writtenList()});
 const fresh=await provider.authorizeAccess(refFor(),{action:'open',viewer:{}});
 const legacy=await provider.authorizeAccess(legacyRefFor(),{action:'open',viewer:{}});
 expect(legacy.scope_key).toBe(fresh.scope_key);
 expect(JSON.parse(fresh.scope_key)).toEqual(['home',SERIES,LAUNCH_PLAN_ID,'item','open']);
});

it('the launch source carries no list revision: the scope is the occurrence, unversioned (F2)',async()=>{
 const plan=writtenList({revision:9});
 const source=await providerFor({plan}).resolve(refFor(),{viewer:{}});
 expect(source).not.toHaveProperty('sourceRevision');
 expect(source.scope).toEqual({provider:'agenda',id:LAUNCH_PLAN_ID,revision:0});
 expect(JSON.stringify(source.provenance)).not.toMatch(/revision/);
});

describe('plain rows (Phase 9)', () => {
  const plainTarget = {kind:'app',appId:'plain-app'};
  it('a plain row resolves as a plain launch: its target and return, nobody seated', async () => {
    const plan = writtenList({binding:null});
    const source = await providerFor({plan, target:plainTarget}).resolve(refFor(), {viewer:{}});
    expect(source).toEqual({
      plain:true, action:'open', target:plainTarget,
      returnTo:{kind:'content',content_id:AgendaContentId.forOccurrence(OccurrenceId.of(SERIES, DATE)).toString(),item_uid:'item'},
      sourceLabel:expect.any(String),
    });
  });

  it('ItemLaunched marks the ref\'s occurrence, a further meeting of a day (a bonus, Phase 9) its own', async () => {
    const marked = [];
    const provider = providerFor({plan:writtenList({binding:null}), target:plainTarget, onLaunched:async(input)=>{marked.push(input);}});
    await provider.itemLaunched(refFor());
    await provider.itemLaunched(codec.encode({householdId:'home',occurrenceId:`${OCCURRENCE}-1`,itemId:'item',action:'open'}));
    expect(marked.map(({householdId, occurrenceId}) => [householdId, occurrenceId.toString()])).toEqual([['home', OCCURRENCE], ['home', `${OCCURRENCE}-1`]]);
  });
});
