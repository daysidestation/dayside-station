import { isParticipantLaunchable } from '../../../portable/participantEligibility.mjs';
import { createExperienceCapabilities } from '../runtime/experienceCapabilities.mjs';
import { remapParticipantKeys } from '../../../portable/participantSettings.mjs';
import { PARAMETER_SCHEMA_VERSION, parameterSchema, migrateParameters, settingsOf } from '../../../portable/parameters.mjs';
import { validateParticipantContext } from '../../../../../../__capabilities/household-identity/portable/participants.mjs';

const ref = Object.freeze({id:'party-games',version:1});
const modes = ['text','reader','image'];
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value);
const clone = value => structuredClone(value);
function fail(code,message) { throw Object.assign(new Error(message),{code}); }
function validTarget(target) { if (!target || !validId(target.definitionId) || target.surfaceId !== 'party-games') fail('invalid_target','Invalid Party Games target'); }
function host(viewer) { if (viewer?.role !== 'host') fail('authorization_denied','Host authority is required'); }
export { PARAMETER_SCHEMA_VERSION, parameterSchema, migrateParameters } from '../../../portable/parameters.mjs';
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function parametersValue(parameters) {
 const valid = isRecord(parameters) && parameters.schemaVersion === PARAMETER_SCHEMA_VERSION
  && isRecord(parameters.item) && isRecord(parameters.perParticipant)
  && (parameters.item.autostart === undefined || typeof parameters.item.autostart === 'boolean')
  && (parameters.item.default_clue_mode === undefined || modes.includes(parameters.item.default_clue_mode))
  && Object.values(parameters.perParticipant).every(entry => isRecord(entry) && (entry.clue_mode === undefined || modes.includes(entry.clue_mode)));
 if (!valid) fail('invalid_session_setup', 'Invalid Party Games parameters');
 return parameters;
}
/** `parameters` is the launch payload's: `perParticipant` is keyed by each participant's `key`. */
/**
 * `capabilities` are the experience manifest's (see experienceCapabilities.mjs): the
 * presentation goes in its `per_participant_presentation.setup_field`, the played clues
 * in its `clue_history.setup_field` when it declares one. `ruleModule` is the
 * definition's: when it declares `checkParticipantPresentation`, it is asked whether it
 * can present every seat (it throws when it cannot).
 */
export function buildPartyGameSetup({target,parameters,participantContext,definition,clueHistoryIds,capabilities={},ruleModule=null}) {
 validTarget(target); parametersValue(parameters); validateParticipantContext(participantContext);
 if (!participantContext.participants.length) fail('invalid_session_setup','Participants are required');
 if (!isParticipantLaunchable({definition,capabilities})) fail('invalid_session_setup','Target is not a casual game that takes per-person presentation');
 const keys = new Set(participantContext.participants.map(p=>p.key));
 for (const key of Object.keys(parameters.perParticipant)) if (!keys.has(key)) fail('invalid_session_setup',`Unknown participant key ${key}`);
 const participants = participantContext.participants.map(p=>{
  if (!validId(p.participant_id)) fail('invalid_session_setup','Invalid gaming participant ID');
  return {id:p.participant_id,participant_id:p.participant_id,name:p.display.name,avatar:clone(p.display.avatar),identity:clone(p.identity)};
 });
 const seats = participants.map(p=>({id:p.id,participant_id:p.id,name:p.name,avatar:clone(p.avatar),members:[clone(p)]}));
 const fallback = parameters.item.default_clue_mode ?? parameterSchema.item.default_clue_mode.default;
 const by_participant = Object.fromEntries(participantContext.participants.map(p=>[p.participant_id,parameters.perParticipant[p.key]?.clue_mode ?? fallback]));
 const imageParticipantIds=Object.keys(by_participant).filter(id=>by_participant[id]==='image');
 const readerParticipantIds=Object.keys(by_participant).filter(id=>by_participant[id]==='reader');
 ruleModule?.checkParticipantPresentation?.(definition,{turnOrder:seats.map(s=>s.id),imageParticipantIds,readerParticipantIds});
 if (!Array.isArray(clueHistoryIds) || clueHistoryIds.some(id=>typeof id !== 'string')) fail('invalid_session_setup','Invalid clue history');
 const presentation=capabilities.per_participant_presentation; const clues=capabilities.clue_history;
 if (Object.values(by_participant).some(mode=>!presentation.modes.includes(mode))) fail('invalid_session_setup','A clue mode is not one the experience presents');
 return {participants,seats,setup:{[presentation.setup_field]:{schema:presentation.schema,by_participant},...(clues ? {[clues.setup_field]:clone(clueHistoryIds)} : {})}};
}
function artifactRefs(loaded) {
 if (!loaded || !/^[a-f0-9]{64}$/.test(loaded.hash) || !loaded.artifacts || !Object.keys(loaded.artifacts).length) fail('prepared_artifact_unavailable','Definition artifacts unavailable');
 return [{role:'definition_bundle',id:loaded.artifacts.rules_definition?.id,hash:loaded.hash},...Object.entries(loaded.artifacts).map(([role,value])=>({role,...clone(value)}))];
}
function ready(snapshot,id) { return {schema:'participant-launch-result/v1',kind:'ready',launch_id:snapshot.launch_id,consumer:ref,snapshot_hash:snapshot.snapshot_hash,participant_context:clone(snapshot.participant_context),output:{schema:'party-games-launch-result/v1',data:{session_id:id,definition_id:snapshot.target.definitionId}},runtime_ref:{provider:'gaming',id}}; }
/**
 * Tell an engaged game from browsing or a quick test. A game comes back only when it is
 * unfinished, at least two clues have been played by two different performers, and it
 * has exactly tonight's people. Anything less starts a new game.
 */
export function isEngagedGame(runtime, participantIds = null) {
  if (!['active','suspended'].includes(runtime?.header?.status)) return false;
  const played = Number(runtime.state?.challenge_index);
  if (!Number.isInteger(played) || played < 2) return false;
  const performers = new Set((runtime.state?.turn_order || []).slice(0, played));
  if (performers.size < 2) return false;
  if (Array.isArray(participantIds)) {
    const saved = new Set((runtime.header.participants || []).map(p => p.participant_id || p.id));
    if (saved.size !== participantIds.length || participantIds.some(id => !saved.has(id))) return false;
  }
  return true;
}

/** Label for a resumable game, from its own saved header (source label and saved roster). */
export function resumeLabel(header) {
  const names=(header?.participants || []).map(p=>p.name).filter(name=>typeof name==='string' && name.trim());
  const details=[header?.launch?.participant_launch?.source_label, names.join(', ')].filter(Boolean);
  return details.length ? `Resume game — ${details.join(' — ')}` : 'Resume game';
}

export class PartyGamesParticipantConsumer {
 id='party-games'; version=1; targets=[{action:'open',kind:'app',appId:'party-games'}];
 /** `ruleModuleOf(reference)`: the registered rule module a definition's `rule_module` names, or null. */
 constructor({definitions,clueHistory,executionPort,manifestStore,capabilitiesOf=null,ruleModuleOf=()=>null,logger=null}) { if (!definitions || !executionPort || !manifestStore) throw new Error('Definition and execution ports are required'); Object.assign(this,{definitions,clueHistory,executionPort,manifestStore,ruleModuleOf}); this.capabilitiesOf=capabilitiesOf || createExperienceCapabilities({logger}); }
 schemaVersion=PARAMETER_SCHEMA_VERSION;
 describe(target) { validTarget(target); return {participantRequirement:'optional',minParticipants:1,maxParticipants:128,selectorSupport:['all','explicit'],settingsSchema:'party-games-participant-setup/v1',editorKey:'party-games',parameterSchema:clone(parameterSchema),participants:{requirement:'optional',min:1,max:128},resumable:true}; }
 migrate(parameters, from) { return migrateParameters(parameters, from); }
 async prepareSetup({target,settings,participantContext,viewer}) {
  host(viewer); validTarget(target);
  const loaded=await this.definitions.getCurrent(target.definitionId); if (!loaded) fail('definition_not_found','Definition unavailable');
  const artifacts=artifactRefs(loaded);
  const manifest=this.manifestStore.get(loaded.definition?.experience?.id,loaded.definition?.experience?.version);
  const surface=manifest?.surfaces?.find(entry=>entry.id===target.surfaceId);
  if (!manifest || !/^[a-f0-9]{64}$/.test(manifest.hash || '') || !surface?.authority_modes?.includes('remote')) fail('prepared_artifact_unavailable','Experience manifest or surface unavailable');
  const capabilities=this.capabilitiesOf(manifest);
  // Unregistered rules check nothing here; the session runtime refuses them when the game is created.
  const ruleModule=this.ruleModuleOf(loaded.definition?.rule_module);
  const history=capabilities.clue_history ? await this.clueHistory?.list(manifest.id,target.definitionId) ?? [] : [];
  const data=buildPartyGameSetup({target,parameters:settings,participantContext,definition:loaded.definition,clueHistoryIds:history.map(x=>String(x.clue_id)),capabilities,ruleModule});
  return {schema:'participant-prepared-setup/v1',consumer:clone(ref),setup:{schema:'party-games-frozen-setup/v1',data:{...data,pinnedArtifacts:{hash:loaded.hash,artifacts:clone(loaded.artifacts),manifest:clone(manifest),surface:clone(surface)}}},artifacts,preview:{schema:'party-games-preview/v2',data:{participants:data.participants.map(({id,name,avatar})=>({name,avatar,clue_mode:data.setup[capabilities.per_participant_presentation.setup_field].by_participant[id]}))}},confirmation:(settings.item.autostart ?? parameterSchema.item.autostart.default)?'none':'required'};
 }
 async retainPrepared({prepared,viewer}) {
  host(viewer); const expected=prepared.setup.data.pinnedArtifacts; const definitionId=prepared.artifacts.find(x=>x.role==='definition_bundle')?.id;
  let currentManifest; try { currentManifest=this.manifestStore.get(expected.manifest.id,expected.manifest.version); } catch (error) { throw Object.assign(new Error('Inspected manifest could not be reread',{cause:error}),{code:'prepared_artifact_unavailable'}); }
  if (JSON.stringify(currentManifest)!==JSON.stringify(expected.manifest)) fail('prepared_artifact_unavailable','Inspected manifest is unavailable');
  let loaded; try { loaded=await this.definitions.getCurrent(definitionId); } catch (error) { throw Object.assign(new Error('Inspected definition could not be reread', {cause:error}),{code:'prepared_artifact_unavailable'}); }
  if (!loaded || loaded.hash!==expected.hash || JSON.stringify(loaded.artifacts)!==JSON.stringify(expected.artifacts)) fail('prepared_artifact_unavailable','Inspected definition is unavailable');
  let pinned; try { pinned=await this.definitions.pin(loaded); } catch (error) { throw Object.assign(new Error('Inspected artifacts could not be retained', {cause:error}),{code:'prepared_artifact_unavailable'}); }
  if (pinned.hash!==expected.hash || JSON.stringify(pinned.artifacts)!==JSON.stringify(expected.artifacts)) fail('prepared_artifact_unavailable','Retained definition differs from inspected artifacts');
 }
 async begin({snapshot,executionKey,executionMetadata,viewer}) {
  host(viewer); if (typeof executionKey!=='string' || !executionKey) fail('invalid_execution_key','Execution key required');
  const digest=async prefix=>new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(`${prefix}\0${executionKey}`)));
  const idHash=await digest('participant-game-id/v1'); const seedHash=await digest('participant-game-seed/v1');
  const sessionId='game:pl:'+Array.from(idHash, byte=>byte.toString(16).padStart(2,'0')).join(''); const seed=new DataView(seedHash.buffer,seedHash.byteOffset,seedHash.byteLength).getUint32(0);
  const {pinnedArtifacts,participants,seats,setup}=clone(snapshot.prepared.setup.data);
  await this.executionPort.createReserved({sessionId,seed,pinnedArtifacts,participants,seats,setup,creationKey:executionKey,participantEvidence:{schema:'participant-execution-evidence/v1',snapshot:clone(snapshot),metadata:executionMetadata ? clone(executionMetadata) : null},viewer});
  return ready(snapshot,sessionId);
 }
 async findResumable({receipts,viewer,participantIds=null}) {
  const result=[];
  for (const receipt of receipts) {
   if (receipt.runtime_ref?.provider !== 'gaming') continue;
   if (typeof this.executionPort.inspect !== 'function') fail('participant_discovery_unavailable','Read-only game discovery is unavailable');
   try {
    const runtime=await this.executionPort.inspect(receipt.runtime_ref.id,viewer);
    if (runtime && isEngagedGame(runtime, participantIds)) {
     result.push({launch_id:receipt.launch_id,runtime_ref:clone(receipt.runtime_ref),label:resumeLabel(runtime.header)});
    }
   } catch (error) {
    if (error.code !== 'runtime_unavailable' && error.code !== 'session_not_found') throw error;
   }
  }
  return result;
 }
 async resume({snapshot,receipt,viewer}) {
  host(viewer); const runtimeRef=receipt?.runtime_ref; if (runtimeRef?.provider!=='gaming' || !validId(runtimeRef.id)) fail('runtime_unavailable','Saved game is unavailable');
  let runtime; try { runtime=await this.executionPort.resume(runtimeRef.id,viewer); } catch (error) { if (error.code==='session_not_found' || error.code==='runtime_unavailable') fail('runtime_unavailable','Saved game is unavailable'); throw error; }
  if (!runtime) fail('runtime_unavailable','Saved game is unavailable'); return ready(snapshot,runtimeRef.id);
 }
 remapParticipantKeys({settings,keyMap}) {
  return remapParticipantKeys({settings,keyMap});
 }
 /** The stored settings document these parameters are (the inverse of the version-0 migration), over `settings`. */
 settingsOf({parameters,settings}) {
  return settingsOf({parameters,settings});
 }
}
