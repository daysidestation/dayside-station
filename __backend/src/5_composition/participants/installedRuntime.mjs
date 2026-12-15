import {SCREEN_APP_IDS} from '../../../../__capabilities/screen-host/portable/appIds.mjs';
import {ItemTypeRegistry,LaunchContext,LAUNCH_EXPIRE_INTERVAL_MS,createParticipantLaunchesRouter} from '../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import {EmbeddedListCodec} from '../../../../__capabilities/content-catalog/server/list-codec.mjs';
import {ListMenuProjector} from '../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import {createListArtworkResolver} from '../../../../__capabilities/content-catalog/server/list-artwork.mjs';
import {ContentSequenceService} from '../../../../__capabilities/content-catalog/server/composition/api-context.mjs';
import {createPeopleRouter} from '../../../../__capabilities/household-identity/server/public.mjs';
import {createAgendaRuntime,AgendaResourceAliases,createContentPlayability} from '../../../../__app_modules/household/agenda/server/composition.mjs';
import {createAdminAgendasRouter} from '../../../../__app_modules/household/agenda/server/agenda.mjs';
import {createPartyGamesParticipantConsumer,createPartyGamesTargetResolver,createLegacyPeopleItemTypes} from '../../../../__app_modules/games/party-games/server/participants.mjs';
import {createContentTargetResolver,createParticipantTargetResolver} from './targetResolver.mjs';
import {NodeApplicationScheduler} from '../../1_adapters/scheduling/NodeApplicationScheduler.mjs';

export function installParticipantRuntime({
 enabled, configService, peopleDirectory, contentRegistry, contentServices, gaming, logger, clock, ownership,
 // 'shadow' only when serverMain read a marked DAYLIGHT_DATA_PATH tree; the live tests require it.
 dataRoot = 'household',
 resourceAliases = ownership?.aliases ?? new AgendaResourceAliases(),
 scheduler = new NodeApplicationScheduler(),
}) {
 const householdId=configService.getDefaultHouseholdId();
 if (enabled !== true) return {participantRouter:createParticipantLaunchesRouter({householdId,service:null,logger}),peopleRouter:createPeopleRouter({householdId,directory:peopleDirectory ?? null,logger}),agenda:{adminRouter:createAdminAgendasRouter({householdId,planning:null,logger,dataRoot})}};
 const registry=new ItemTypeRegistry();
 registry.register({consumer:createPartyGamesParticipantConsumer({definitions:gaming.definitions,manifestStore:gaming.manifestStore,clueHistory:gaming.clueHistory,gamingApplication:gaming.gamingApplication})});
 const isHouseholdViewer=viewer=>Boolean(viewer?.participant_id && viewer.householdId===householdId);
 const resolveContent=createContentTargetResolver({...contentServices,authorize:async({viewer})=>isHouseholdViewer(viewer)});
 const party=createPartyGamesTargetResolver({gamingApplication:gaming.gamingApplication,householdId});
 const apps=Object.fromEntries(SCREEN_APP_IDS.filter(id=>id!=='party-games').map(appId=>[appId,async({path,viewer})=>{
  if (!isHouseholdViewer(viewer)) throw Object.assign(Error('Household authority required'),{code:'authorization_denied'});
  if (path != null && (typeof path !== 'string' || /[\u0000-\u001f]/.test(path))) throw Object.assign(Error('Invalid app path'),{code:'invalid_target'});
  return {kind:'app',appId,path};
 }]));
 apps['party-games']=party;
 const resolveDirectTarget=createParticipantTargetResolver({apps,resolveContent});
 const resolveTarget=({item,action,viewer})=>resolveDirectTarget({target:{kind:'authored-action',value:item[action]},action,viewer});
 const artwork=createListArtworkResolver({mediaDir:configService.getMediaDir()});
 const sequenceSource=new ContentSequenceService({registry:contentRegistry});
 // Background writers run only where the household config turns them on (the installed server).
 const programJobs=configService.getHouseholdAppConfig?.(householdId,'agenda')?.program_jobs === true;
 const playability=createContentPlayability({registry:contentRegistry});
 const listProjector=new ListMenuProjector({registry:contentRegistry,artworkForUid:uid=>artwork({item:{uid}})});
 const agenda=createAgendaRuntime({
  configService, peopleDirectory, listCodec:EmbeddedListCodec, listProjector, consumerRegistry:registry,
  gaming:{resolveTarget,resolveItemImage:artwork,resourceAliases},
  logger, clock, ownership, sequenceSource, scheduler, programJobs, playability, dataRoot,
  // Housekeeping moves people out of Party Games definitions; only Party Games knows their shape.
  housekeepingItemTypes:createLegacyPeopleItemTypes(),
 });
 contentRegistry.register(agenda.contentAdapter);
 // The launch context (Phase 9): its launches live in the agenda-configured runtime repository.
 const service=new LaunchContext({registry,providers:[agenda.contextProvider],resolveDirectTarget,logger,repository:agenda.launchRepository,retentionMinimumMs:agenda.launchRetentionMinimumMs,...(clock ? {clock} : {})});
 // Stale reservations expire and launches past retention go, where the background jobs run.
 if (programJobs && scheduler) {
  const expire=()=>service.expire().catch(error=>logger.warn?.('participant.launch.expire_failed',{code:error?.code ?? null,message:error?.message}));
  scheduler.after(0,expire);
  scheduler.every(LAUNCH_EXPIRE_INTERVAL_MS,expire);
 }
 return {participantRouter:createParticipantLaunchesRouter({householdId,service,logger}),peopleRouter:createPeopleRouter({householdId,directory:peopleDirectory,logger,references:agenda.personReferences}),agenda,registry,service};
}
