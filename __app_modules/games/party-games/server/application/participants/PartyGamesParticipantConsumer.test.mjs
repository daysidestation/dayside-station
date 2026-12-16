import { describe, it, expect, vi } from 'vitest';
import { createParticipantContext } from '../../../../../../__capabilities/household-identity/portable/participants.mjs';
import { PartyGamesParticipantConsumer } from './PartyGamesParticipantConsumer.mjs';
import { activityPartyRuleModule } from '../../../../../../__capabilities/gaming/portable/rulesets/activity-party/index.mjs';
import { PARTY_GAMES_PARTICIPANT_KEY } from '../../../portable/participantConsumer.mjs';

const target = { definitionId: 'charades:test', surfaceId: 'party-games' };
const roster = [
  {key:'a',participant_id:'alex',identity:{kind:'user',id:'alex'},display:{name:'Alex',avatar:{kind:'user-avatar',userId:'alex'}}},
  {key:'b',participant_id:'guest:visitor',identity:{kind:'guest',id:'visitor'},display:{name:'Visitor',avatar:{kind:'user-avatar',userId:'visitor'}}},
  {key:'c',participant_id:'anon:plan:slot',identity:{kind:'anonymous',scope_id:'plan',slot_id:'slot'},display:{name:'Guest',avatar:null}},
];
const definition = {experience:{id:'charades',version:1},rule_module:{id:'activity-party',version:1},competition:false,rounds:1,clues_per_turn:1,presentation:{image_participants:[]},challenges:[{id:'t',prompt:'word'},{id:'r',category:'early-reader',prompt:'run'},{id:'i',decoder:{image:'x'},prompt:'image'}]};
const loaded = {definition,hash:'a'.repeat(64),artifacts:{rules_definition:{id:target.definitionId,hash:'b'.repeat(64)},content_pack:{id:target.definitionId,hash:'c'.repeat(64)}}};
// The live manifest's capabilities: the participant launch reads its setup fields from them.
const manifest = {id:'charades',version:1,hash:'d'.repeat(64),surfaces:[{id:'party-games',authority_modes:['remote']}],capabilities:{per_participant_presentation:{setup_field:'charades_presentation',schema:'charades-presentation/v1',modes:['text','reader','image']},clue_history:{setup_field:'charades_history_ids'},history_policy:{legacy_setup_field:'charades_history_policy'}}};
// The launch payload's parameters, keyed by each participant's key.
const settings = {itemType:'party-games',schemaVersion:1,item:{autostart:false},perParticipant:{b:{clue_mode:'reader'},c:{clue_mode:'image'}}};
async function fixture(participants=roster, override={}) {
 const context=await createParticipantContext({scope:{provider:'agenda',id:'plan',revision:1},participants});
 const definitions={getCurrent:vi.fn(async()=>structuredClone(loaded)),pin:vi.fn(async x=>x)};
 const executionPort={createReserved:vi.fn(async ({sessionId})=>({header:{session_id:sessionId}})),resume:vi.fn(async()=>({header:{status:'active'}}))};
 // The definition's rule module, as composition looks it up from the registered rulesets.
 const ruleModuleOf=reference=>reference?.id===activityPartyRuleModule.id && reference.version===activityPartyRuleModule.version ? activityPartyRuleModule : null;
 const consumer=new PartyGamesParticipantConsumer({definitions,executionPort,manifestStore:{get:()=>structuredClone(manifest)},clueHistory:{list:vi.fn(async()=>[{clue_id:'t'}])},ruleModuleOf,...override});
 return {context,definitions,executionPort,consumer};
}
describe('Party Games participant consumer',()=>{
 it('prepares display snapshots and modes without archiving; retains the exact inspected artifact',async()=>{
  const {consumer,context,definitions}=await fixture();
  const prepared=await consumer.prepareSetup({target,settings,participantContext:context,viewer:{role:'host'}});
  expect(prepared.preview).toEqual({schema:PARTY_GAMES_PARTICIPANT_KEY.previewSchema,data:{participants:[{name:'Alex',avatar:{kind:'user-avatar',userId:'alex'},clue_mode:'text'},{name:'Visitor',avatar:{kind:'user-avatar',userId:'visitor'},clue_mode:'reader'},{name:'Guest',avatar:null,clue_mode:'image'}]}});
  expect(prepared.setup.data.seats.map(x=>x.id)).toEqual(['alex','guest:visitor','anon:plan:slot']);
  expect(prepared.setup.data.seats[1].members[0]).toMatchObject({id:'guest:visitor',name:'Visitor',avatar:{kind:'user-avatar',userId:'visitor'}});
  expect(prepared.setup.data.setup.charades_presentation.by_participant).toEqual({alex:'text','guest:visitor':'reader','anon:plan:slot':'image'});
  expect(prepared.setup.data.setup.charades_history_ids).toEqual(['t']);
  // Clue history is read for the manifest's own experience id and the target definition.
  expect(consumer.clueHistory.list).toHaveBeenCalledWith(manifest.id,target.definitionId);
  expect(definitions.pin).not.toHaveBeenCalled();
  await consumer.retainPrepared({prepared,viewer:{role:'host'}}); expect(definitions.pin).toHaveBeenCalledOnce();
 });
 it('a person with no mode of their own plays the item default_clue_mode',async()=>{
  const {consumer,context}=await fixture();
  const prepared=await consumer.prepareSetup({target,settings:{...settings,item:{autostart:false,default_clue_mode:'image'},perParticipant:{b:{clue_mode:'reader'}}},participantContext:context,viewer:{role:'host'}});
  expect(prepared.setup.data.setup.charades_presentation.by_participant).toEqual({alex:'image','guest:visitor':'reader','anon:plan:slot':'image'});
 });
 it('honors selected order and rejects empty, unknown and missing pools without household fallback',async()=>{
  const {consumer}=await fixture(); const context=(await fixture([roster[2],roster[0]])).context;
  const selected={...settings,perParticipant:{c:{clue_mode:'image'}}};
  const prepared=await consumer.prepareSetup({target,settings:selected,participantContext:context,viewer:{role:'host'}});
  expect(prepared.setup.data.seats.map(x=>x.id)).toEqual(['anon:plan:slot','alex']);
  await expect(consumer.prepareSetup({target,settings,participantContext:context,viewer:{role:'host'}})).rejects.toThrow(/unknown/i);
  await expect(consumer.prepareSetup({target,settings:selected,participantContext:(await fixture([])).context,viewer:{role:'host'}})).rejects.toThrow();
  const missing=await fixture(roster,{definitions:{getCurrent:async()=>({...loaded,definition:{...definition,challenges:[]}})}});
  await expect(missing.consumer.prepareSetup({target,settings,participantContext:missing.context,viewer:{role:'host'}})).rejects.toThrow(/pool/i);
 });
 it('asks the definition\'s rule module whether it can present every seat, in seat order',async()=>{
  const check=vi.fn();
  const {consumer,context}=await fixture(roster,{ruleModuleOf:reference=>(reference.id==='activity-party' ? {checkParticipantPresentation:check} : null)});
  await consumer.prepareSetup({target,settings,participantContext:context,viewer:{role:'host'}});
  expect(check).toHaveBeenCalledExactlyOnceWith(definition,{turnOrder:['alex','guest:visitor','anon:plan:slot'],imageParticipantIds:['anon:plan:slot'],readerParticipantIds:['guest:visitor']});
 });
 it('a rule module that declares no check is not asked; a definition with no rule module is refused',async()=>{
  const quiet=await fixture(roster,{ruleModuleOf:()=>({})});
  await expect(quiet.consumer.prepareSetup({target,settings,participantContext:quiet.context,viewer:{role:'host'}})).resolves.toMatchObject({schema:'participant-prepared-setup/v1'});
  const none=await fixture(roster,{ruleModuleOf:()=>null});
  await expect(none.consumer.prepareSetup({target,settings,participantContext:none.context,viewer:{role:'host'}})).rejects.toMatchObject({code:'prepared_artifact_unavailable'});
 });
 it('derives a reserved ID and seed, and does not recreate a missing resumed runtime',async()=>{
  const {consumer,context,executionPort}=await fixture(); const prepared=await consumer.prepareSetup({target,settings,participantContext:context,viewer:{role:'host'}});
  const snapshot={launch_id:'launch',consumer:PARTY_GAMES_PARTICIPANT_KEY.consumer,snapshot_hash:'hash',participant_context:context,target,prepared};
  const result=await consumer.begin({snapshot,executionKey:'secret',viewer:{role:'host'}});
  expect(result.output.data.definition_id).toBe(target.definitionId); expect(result.runtime_ref.id).toBe('game:pl:fa7f2aea91d8eb4e29bdd8695f591bf43c223641c3c08c8dfb95e691669fe23f');
  expect(executionPort.createReserved).toHaveBeenCalledWith(expect.objectContaining({sessionId:result.runtime_ref.id,seed:3544280011,creationKey:'secret'}));
  executionPort.resume.mockResolvedValue(null);
  await expect(consumer.resume({snapshot,receipt:{runtime_ref:result.runtime_ref},viewer:{role:'host'}})).rejects.toMatchObject({code:'runtime_unavailable'});
  expect(executionPort.createReserved).toHaveBeenCalledOnce();
 });
 it('remaps only owned keys and drops deleted entries',async()=>{
  const {consumer}=await fixture(); const legacy={schema:'party-games-participant-setup/v1',autostart:false,charades:{default_clue_mode:'text',clue_modes:{b:'reader',c:'image'}}}; expect(consumer.remapParticipantKeys({settings:legacy,keyMap:{b:'new',c:null}}).charades.clue_modes).toEqual({new:'reader'});
 });
});

it('rejects changed artifacts before retention and does not permit untrusted creators',async()=>{
 const {consumer,context,definitions}=await fixture();
 const prepared=await consumer.prepareSetup({target,settings,participantContext:context,viewer:{role:'host'}});
 definitions.getCurrent.mockResolvedValue({...loaded,hash:'d'.repeat(64)});
 await expect(consumer.retainPrepared({prepared,viewer:{role:'host'}})).rejects.toMatchObject({code:'prepared_artifact_unavailable'});
 expect(definitions.pin).not.toHaveBeenCalled();
 await expect(consumer.prepareSetup({target,settings,participantContext:context,viewer:{role:'participant',participant_id:'alex'}})).rejects.toMatchObject({code:'authorization_denied'});
});

it('reports unavailable when an inspected image can no longer be retained',async()=>{
 const {consumer,context,definitions}=await fixture();
 const prepared=await consumer.prepareSetup({target,settings,participantContext:context,viewer:{role:'host'}});
 definitions.pin.mockRejectedValue(new Error('Clue image changed'));
 await expect(consumer.retainPrepared({prepared,viewer:{role:'host'}})).rejects.toMatchObject({code:'prepared_artifact_unavailable'});
});

it('reports unavailable without pinning when rereading the inspected definition fails',async()=>{
 const {consumer,context,definitions}=await fixture();
 const prepared=await consumer.prepareSetup({target,settings,participantContext:context,viewer:{role:'host'}});
 const cause=new Error('content artifact charades:test is required');
 definitions.getCurrent.mockRejectedValue(cause);
 await expect(consumer.retainPrepared({prepared,viewer:{role:'host'}})).rejects.toMatchObject({code:'prepared_artifact_unavailable',cause});
 expect(definitions.pin).not.toHaveBeenCalled();
});

it('freezes the inspected manifest and rejects changes before retention',async()=>{
 let current=structuredClone(manifest);
 const {consumer,context}=await fixture(roster,{manifestStore:{get:()=>current}});
 const prepared=await consumer.prepareSetup({target,settings,participantContext:context,viewer:{role:'host'}});
 expect(prepared.setup.data.pinnedArtifacts.manifest).toEqual(manifest);
 current={...current,hash:'e'.repeat(64)};
 await expect(consumer.retainPrepared({prepared,viewer:{role:'host'}})).rejects.toMatchObject({code:'prepared_artifact_unavailable'});
});

it('discovers resumable games only through a read-only port and fails closed when absent',async()=>{
 const {consumer,executionPort}=await fixture();
 const receipts=[{launch_id:'launch',runtime_ref:{provider:'gaming',id:'game:one'}}];
 await expect(consumer.findResumable({receipts,viewer:{role:'host'}})).rejects.toMatchObject({code:'participant_discovery_unavailable'});
 expect(executionPort.resume).not.toHaveBeenCalled();
 executionPort.inspect=vi.fn(async()=>({header:{status:'active'},state:{challenge_index:2,turn_order:['a','b','c']}}));
 expect(await consumer.findResumable({receipts,viewer:{role:'host'}})).toEqual([{launch_id:'launch',runtime_ref:{provider:'gaming',id:'game:one'},label:'Resume game'}]);
 expect(executionPort.inspect).toHaveBeenCalledOnce();expect(executionPort.resume).not.toHaveBeenCalled();
 executionPort.inspect.mockResolvedValue({header:{status:'complete'},state:{challenge_index:18}});
 // A finished game is never offered back (owner's rule): with auto-start it would open its result instead of a new game.
 expect(await consumer.findResumable({receipts,viewer:{role:'host'}})).toEqual([]);
});
it('declares its parameters and migrates the settings stored before them',async()=>{
 const {consumer}=await fixture();
 expect(consumer.schemaVersion).toBe(1);
 expect(consumer.describe(target)).toMatchObject({parameterSchema:{item:{default_clue_mode:{type:'enum',values:['text','reader','image'],default:'text'}},perParticipant:{clue_mode:{type:'enum',values:['text','reader','image']}}},participants:{requirement:'optional',min:1,max:128},resumable:true});
 const legacy={schemaVersion:0,item:{schema:'party-games-participant-setup/v1',autostart:true,charades:{default_clue_mode:'text',clue_modes:{'user:child-1':'reader'}}},perParticipant:{}};
 expect(consumer.migrate(legacy,0)).toEqual({itemType:'party-games',schemaVersion:1,item:{autostart:true,default_clue_mode:'text'},perParticipant:{'user:child-1':{clue_mode:'reader'}}});
 expect(consumer.migrate({schemaVersion:0,item:{}},0)).toEqual({itemType:'party-games',schemaVersion:1,item:{},perParticipant:{}});
});
it('an absent autostart asks for no confirmation; an absent clue mode is text',async()=>{
 const {consumer,context}=await fixture();
 const prepared=await consumer.prepareSetup({target,settings:{schemaVersion:1,item:{},perParticipant:{}},participantContext:context,viewer:{role:'host'}});
 expect(prepared.confirmation).toBe('none');
 expect(Object.values(prepared.setup.data.setup.charades_presentation.by_participant)).toEqual(['text','text','text']);
});
it('rejects incomplete settings at publication preparation',async()=>{
 const {consumer,context}=await fixture();
 await expect(consumer.prepareSetup({target,settings:{},participantContext:context,viewer:{role:'host'}})).rejects.toMatchObject({code:'invalid_session_setup'});
});
it('remaps incomplete consumer settings safely and reports malformed fields',async()=>{
 const {consumer}=await fixture();expect(consumer.remapParticipantKeys({settings:{},keyMap:{a:null}})).toEqual({});
 expect(()=>consumer.remapParticipantKeys({settings:{charades:{clue_modes:null}},keyMap:{a:null}})).toThrow(expect.objectContaining({code:'invalid_session_setup',field:'settings.charades.clue_modes'}));
});
describe('legacy agenda settings (version-0 parameters) through the agenda launch path',()=>{
 const resolved={...target,kind:'app',appId:'party-games',participantConsumer:PARTY_GAMES_PARTICIPANT_KEY.consumer};
 const directory={resolve:async({person})=>person.id==='parent-1'?{active:true,display:{name:'Parent 1',avatar:null}}:null};
 const planWith=(settings,planId)=>({schema:'agenda-plan/v2',plan_id:planId,series_id:'series-a',household_id:'home',revision:1,meeting_on:'2026-11-15',status:'open',title:'Together',participants:[{id:'p',person:{kind:'user',id:'parent-1'},display:{name:'Parent 1',avatar:null}}],list:{sections:[{uid:'s',items:[{uid:'i',title:'Game',open:'party-games/charades:test'}]}]},activity_settings:{i:{schema:'agenda-activity-setup/v1',action:'open',participants:{mode:'plan'},consumer:PARTY_GAMES_PARTICIPANT_KEY.consumer,settings}}});
 async function wiring() {
  const {createAgendaActivityValidator}=await import('../../../../../household/agenda/server/agenda.mjs');
  const {agendaLaunchWiring}=await import('../../../../../household/agenda/server/testing/launchWiring.mjs');
  const {writtenPlanId}=await import('../../../../../household/agenda/server/testing/writtenListIds.mjs');
  const {ParticipantConsumerRegistry,ParticipantSetupResolver}=await import('../../../../../../__capabilities/content-catalog/server/participant-launch.mjs');
  const {consumer}=await fixture();const registry=new ParticipantConsumerRegistry();registry.register({consumer});
  const {provider}=agendaLaunchWiring({registry,directory,resolveTarget:async()=>structuredClone(resolved)});
  return {planId:writtenPlanId('2026-11-15'),provider,validateActivities:createAgendaActivityValidator({provider,setupResolver:new ParticipantSetupResolver({registry})})};
 }
 it('the agenda activity validator accepts incomplete consumer settings: they launch with the schema defaults',async()=>{
  const {planId,provider,validateActivities}=await wiring();
  const plan=planWith({},planId);
  expect(await validateActivities({plan,viewer:{role:'host'}})).toEqual({valid:true,errors:[]});
  const source=await provider.resolveDraft({plan,itemUid:'i',viewer:{role:'host'}});
  expect(source.settings).toMatchObject({itemType:'party-games',schemaVersion:1,item:{autostart:true,default_clue_mode:'text'},perParticipant:{'user:parent-1':{}}});
 });
 it('re-keys complete legacy settings by participant reference and migrates them',async()=>{
  const {planId,provider,validateActivities}=await wiring();
  const plan=planWith({schema:'party-games-participant-setup/v1',autostart:false,charades:{default_clue_mode:'text',clue_modes:{p:'reader'}}},planId);
  expect(await validateActivities({plan,viewer:{role:'host'}})).toEqual({valid:true,errors:[]});
  const source=await provider.resolveDraft({plan,itemUid:'i',viewer:{role:'host'}});
  expect(source.settings).toMatchObject({itemType:'party-games',schemaVersion:1,item:{autostart:false},perParticipant:{'user:parent-1':{clue_mode:'reader'}}});
 });
});
it('passes frozen snapshot and retained source metadata to reserved creation',async()=>{
 const {consumer,context,executionPort}=await fixture();
 const prepared=await consumer.prepareSetup({target,settings,participantContext:context,viewer:{role:'host'}});
 const snapshot={launch_id:'launch',consumer:PARTY_GAMES_PARTICIPANT_KEY.consumer,snapshot_hash:'hash',participant_context:context,target,prepared};
 const executionMetadata={schema:'participant-execution-metadata/v1',source_ref:{schema:'participant-launch-ref/v1',provider:'agenda',ref:'opaque'},return_to:{kind:'content',content_id:'agenda:s/plans/p',item_uid:'item'}};
 await consumer.begin({snapshot,executionKey:'key',executionMetadata,viewer:{role:'host'}});
 expect(executionPort.createReserved.mock.calls[0][0].participantEvidence).toEqual({schema:'participant-execution-evidence/v1',snapshot,metadata:executionMetadata});
});
it('an interrupted creation writes failed, and the next tap is a new attempt that threads the source into the Gaming journal',async()=>{
 const {LaunchContext,ItemTypeRegistry,MemoryLaunchRepository}=await import('../../../../../../__capabilities/content-catalog/server/participant-launch.mjs');
 const {GameSessionCoordinator,GameRuntime,defineRuleModule,SessionActorAuthorization}=await import('../../../../../../__capabilities/gaming/portable/kernel/index.mjs');
 const {createGamingSessionRuntime}=await import('../../../../../../__capabilities/gaming/server/composition/session-runtime.mjs');
 const {mkdtempSync,readdirSync,readFileSync,rmSync}=await import('node:fs');const {tmpdir}=await import('node:os');const path=await import('node:path');
 const dir=mkdtempSync(path.join(tmpdir(),'participant-inspect-'));
 try {
 const {GamingApplication}=await import('../runtime/GamingApplication.mjs');
 const rules=defineRuleModule({id:'activity-party',version:1,validateDefinition:()=>({valid:true,errors:[]}),createInitialState:(_d,{setup})=>({status:'active',saved:setup.charades_presentation}),handleCommand:()=>({error:{code:'invalid',message:'invalid'}}),project:state=>({state})});
 const definitions={getCurrent:vi.fn(async()=>structuredClone(loaded)),pin:vi.fn(async value=>value),getPinned:vi.fn(async()=>structuredClone(definition))};
 const gamingRuntime=createGamingSessionRuntime({definitions,snapshotsDir:path.join(dir,'snapshots'),journalsDir:path.join(dir,'journals'),rulesets:[rules],createIds:()=>({session:()=>'',seed:()=>1}),clock:{now:()=>new Date('2026-01-01')}});
 const {coordinator,journal,snapshots}=gamingRuntime;
 const put=snapshots.put.bind(snapshots);snapshots.put=vi.fn().mockRejectedValueOnce(Error('snapshot interrupted')).mockImplementation(put);
 const app=new GamingApplication({coordinator,definitions,manifestStore:{get:()=>manifest},ruleModules:[rules]});
 const {createPartyGamesParticipantConsumer}=await import('../../participants.mjs');
 const consumer=createPartyGamesParticipantConsumer({definitions,manifestStore:{get:()=>structuredClone(manifest)},gamingApplication:app,clueHistory:{list:async()=>[]}});
 const canonicalTarget={...target,kind:'app',appId:'party-games',participantConsumer:PARTY_GAMES_PARTICIPANT_KEY.consumer};
 const source={scope:{provider:'agenda',id:'plan',revision:1},roster,selector:{schema:'participant-selector/v1',mode:'explicit',keys:['c','b']},action:'open',target:canonicalTarget,consumer:PARTY_GAMES_PARTICIPANT_KEY.consumer,settings,sourceLabel:'Week of 2026-11-16',returnTo:{kind:'content',content_id:'agenda:s/plans/p',item_uid:'i'}};
 const repository=new MemoryLaunchRepository();
 const registry=new ItemTypeRegistry(); registry.register({consumer});
 const service=new LaunchContext({registry,repository,providers:[{id:'agenda',authorizeAccess:async()=>({scope_key:'scope'}),resolve:async()=>source}],resolveDirectTarget:async()=>canonicalTarget,logger:{info(){},warn(){}}});
 const ref={schema:'participant-launch-ref/v1',provider:'agenda',ref:'opaque'}, input={ref,action:'open',intent:'new',requestId:'same',viewer:{role:'host'}};
 const inspect=await service.inspect({...input});input.expectedSetupHash=inspect.setup_hash;
 await expect(service.begin(input)).rejects.toThrow('snapshot interrupted');
 // F1b: the error after reserve wrote the attempt failed; it is never reused.
 const [failed]=await repository.all();
 expect(failed.state).toBe('failed');
 const journalFile=readdirSync(path.join(dir,'journals'))[0];const before=readFileSync(path.join(dir,'journals',journalFile),'utf8');
 snapshots.put.mockClear();
 await service.inspect(input);
 expect(snapshots.put).not.toHaveBeenCalled();
 expect(readdirSync(path.join(dir,'snapshots'))).toEqual([]);expect(readFileSync(path.join(dir,'journals',journalFile),'utf8')).toBe(before);
 // The next tap (the same request) begins a new attempt with its own launch id and session.
 const result=await service.begin(input); const saved=(await journal.read(result.runtime_ref.id))[0];
 expect(result.launch_id).not.toBe(failed.id);
 expect(result.runtime_ref.id).not.toBe(journalFile.slice(0,-6));
 expect((await repository.all()).map(launch=>launch.state).sort()).toEqual(['failed','started']);
 expect(saved.header.launch.participant_launch).toMatchObject({launch_id:result.launch_id,snapshot_hash:result.snapshot_hash,source_ref:ref,source_label:'Week of 2026-11-16',return_to:source.returnTo});
 expect(saved.participant_evidence.snapshot.participant_context.participants.map(p=>p.participant_id)).toEqual(['anon:plan:slot','guest:visitor']);
 expect(saved.setup.charades_presentation.by_participant).toEqual({'anon:plan:slot':'image','guest:visitor':'reader'});
 expect((await journal.read(result.runtime_ref.id))).toHaveLength(1);
 source.sourceLabel='Week of 2026-11-23';
 // A game opened and left before anyone played is not offered back; the next start is a new game.
 expect(await consumer.findResumable({receipts:[{launch_id:result.launch_id,runtime_ref:result.runtime_ref}],viewer:{role:'host'}})).toEqual([]);
 // Its label still comes from its own saved header, not the live source.
 const {resumeLabel}=await import('./PartyGamesParticipantConsumer.mjs');
 expect(resumeLabel(saved.header)).toBe('Resume game — Week of 2026-11-16 — Guest, Visitor');
 } finally {rmSync(dir,{recursive:true,force:true});}
});
it('labels a saved game with its saved roster',async()=>{
 const {consumer}=await fixture(); consumer.executionPort.inspect=async()=>({header:{status:'active',launch:{participant_launch:{source_label:'Week of 2026-11-16'}},participants:[{name:'Saved guest'},{name:'Saved player'}]},state:{challenge_index:2,turn_order:['a','b']}});
 const [choice]=await consumer.findResumable({receipts:[{launch_id:'l',runtime_ref:{provider:'gaming',id:'game:one'}}],viewer:{role:'host'}});
 expect(choice.label).toBe('Resume game — Week of 2026-11-16 — Saved guest, Saved player');
});

it('installs the read-only Gaming discovery port', async () => {
 const {createPartyGamesParticipantConsumer}=await import('../../participants.mjs');
 const gamingApplication={inspectSession:vi.fn(),resumeSession:vi.fn(),createReserved:vi.fn()};
 const consumer=createPartyGamesParticipantConsumer({definitions:{},manifestStore:{},gamingApplication});
 await consumer.executionPort.inspect('session',{role:'host'});
 expect(gamingApplication.inspectSession).toHaveBeenCalledWith('session',{role:'host'});
 expect(gamingApplication.resumeSession).not.toHaveBeenCalled();
});

it('resolves a Party Games app target from authorized owner metadata', async () => {
 const {createPartyGamesTargetResolver}=await import('../../participants.mjs');
 const gamingApplication={getLaunchDescriptor:vi.fn(async()=>({definition_id:'charades:test',surface:{id:'party-games'},participantConsumer:PARTY_GAMES_PARTICIPANT_KEY.consumer}))};
 const resolve=createPartyGamesTargetResolver({gamingApplication,householdId:'home'});
 await expect(resolve({path:'charades:test',viewer:{role:'host',participant_id:'u',householdId:'home'}})).resolves.toEqual({kind:'app',appId:'party-games',definitionId:'charades:test',surfaceId:'party-games',participantConsumer:PARTY_GAMES_PARTICIPANT_KEY.consumer});
 expect(gamingApplication.getLaunchDescriptor).toHaveBeenCalledWith('charades:test',{surfaceId:'party-games',authorityMode:'remote'});
 await expect(resolve({path:'charades:test',viewer:{role:'host',participant_id:'u',householdId:'other'}})).rejects.toMatchObject({code:'authorization_denied'});
 await expect(resolve({path:'charades:test?x=1',viewer:{role:'host',participant_id:'u',householdId:'home'}})).rejects.toMatchObject({code:'invalid_target'});
});

it('resumes only an engaged game: two clues by two performers, unfinished, same people', async () => {
  const { isEngagedGame } = await import('./PartyGamesParticipantConsumer.mjs');
  const people = ['dad', 'mom', 'kid'];
  const game = (status, index, order = ['dad', 'mom', 'kid', 'dad'], ids = people) => ({ header: { status, participants: ids.map(id => ({ id })) }, state: { challenge_index: index, turn_order: order } });
  expect(isEngagedGame(game('active', 0), people)).toBe(false);            // opened, nothing played
  expect(isEngagedGame(game('active', 1), people)).toBe(false);            // one test clue
  expect(isEngagedGame(game('active', 2, ['dad', 'dad', 'mom']), people)).toBe(false); // one performer only
  expect(isEngagedGame(game('active', 2), people)).toBe(true);
  expect(isEngagedGame(game('suspended', 11), people)).toBe(true);
  expect(isEngagedGame(game('complete', 18), people)).toBe(false);         // finished
  expect(isEngagedGame(game('active', 5, undefined, ['dad', 'mom', 'kid', 'grandpa']), people)).toBe(false); // different people
});

// A manifest without capabilities (no key, null) or with malformed ones reads as having none.
// The row settings panel (describe) never reads the manifest; such a game is never offered a
// participant launch (the descriptor reads the same capabilities), and a prepare that reaches
// the consumer anyway is a coded refusal, never a crash, warned of once.
describe.each([
 ['absent',(m)=>{delete m.capabilities;return m;},'absent'],
 ['null',(m)=>({...m,capabilities:null}),'absent'],
 ['malformed',(m)=>({...m,capabilities:{per_participant_presentation:{setup_field:'picks'}}}),'malformed'],
])('a manifest whose capabilities are %s',(_label,alter,reason)=>{
 it('describes the row as usual, and refuses a participant prepare with a coded error',async()=>{
  const warnings=[];
  const current=alter(structuredClone(manifest));
  const {consumer,context,definitions}=await fixture(roster,{manifestStore:{get:()=>structuredClone(current)},logger:{warn:(event,data)=>warnings.push({event,data})}});
  expect(consumer.describe(target)).toMatchObject({participantRequirement:'optional'});
  for (let i=0;i<2;i++) await expect(consumer.prepareSetup({target,settings,participantContext:context,viewer:{role:'host'}})).rejects.toMatchObject({code:'invalid_session_setup'});
  expect(definitions.pin).not.toHaveBeenCalled();
  expect(warnings).toEqual([{event:'party-games.capability.missing',data:expect.objectContaining({experienceId:'charades',version:1,reason})}]);
 });
});
