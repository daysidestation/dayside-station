import {SCREEN_APP_IDS} from '../../../../__capabilities/screen-host/portable/appIds.mjs';
import {ItemTypeRegistry,LaunchContext,MemoryLaunchRepository,DEFAULT_LAUNCH_RETENTION_MIN_HOURS,HOUR_MS,createParticipantLaunchesRouter} from '../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import {RuntimeLaunchRepository} from '../../../../__capabilities/content-catalog/server/adapters/persistence/RuntimeLaunchRepository.mjs';
import {EmbeddedListCodec} from '../../../../__capabilities/content-catalog/server/list-codec.mjs';
import {ListMenuProjector} from '../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import {createListArtworkResolver} from '../../../../__capabilities/content-catalog/server/list-artwork.mjs';
import {ContentSequenceService} from '../../../../__capabilities/content-catalog/server/composition/api-context.mjs';
import {createPeopleRouter} from '../../../../__capabilities/household-identity/server/public.mjs';
import {createAgendaRuntime,AgendaResourceAliases,createContentPlayability} from '../../../../__app_modules/household/agenda/server/composition.mjs';
import {createAdminAgendasRouter} from '../../../../__app_modules/household/agenda/server/agenda.mjs';
import {createPartyGamesParticipantConsumer,createPartyGamesTargetResolver,createLegacyPeopleItemTypes,createLegacyCapabilityItemTypes} from '../../../../__app_modules/games/party-games/server/participants.mjs';
import {createContentTargetResolver,createParticipantTargetResolver} from './targetResolver.mjs';
import {NodeApplicationScheduler} from '../../1_adapters/scheduling/NodeApplicationScheduler.mjs';

/** How often stale reservations are expired and launches past retention removed: a dead reservation holds a date's close at most this long past its TTL, for one directory read a run. */
const LAUNCH_EXPIRE_INTERVAL_MS = 15 * 60 * 1000;
/** Where launch records live when the household names no folder: under the machine's runtime cache (the container temp dir). */
const DEFAULT_LAUNCH_RUNTIME_DIR = 'agenda-launches';
const RELATIVE_DIR = /^[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*)*$/;

/**
 * The launch context's repository for this household (Phase 9, owner decision 9). Its root comes
 * from config through the path resolver: the agenda config's `launch_runtime_dir` (a relative
 * folder, default `agenda-launches`) under `configService.getRuntimeCachePath`, the machine-local
 * temp space, so launch records are lost on redeploy by design. `launch_retention_min_hours` is
 * the retention minimum (H10). A config service with no runtime cache path (a test double) keeps
 * launches in memory and says so. Returns `{repository, root, retentionMinimumMs}`.
 */
export function createLaunchRepository({configService, householdId = configService.getDefaultHouseholdId(), logger = console}) {
  const settings = configService.getHouseholdAppConfig?.(householdId, 'agenda') ?? {};
  const hours = Number(settings.launch_retention_min_hours);
  const retentionMinimumMs = (Number.isFinite(hours) && hours >= 0 ? hours : DEFAULT_LAUNCH_RETENTION_MIN_HOURS) * HOUR_MS;
  let folder = settings.launch_runtime_dir ?? DEFAULT_LAUNCH_RUNTIME_DIR;
  if (typeof folder !== 'string' || !RELATIVE_DIR.test(folder) || folder.split('/').includes('..')) {
    logger.warn?.('agenda.launch.runtime_dir_refused', {value: typeof folder === 'string' ? folder.slice(0, 64) : typeof folder, reason: 'must be a relative folder'});
    folder = DEFAULT_LAUNCH_RUNTIME_DIR;
  }
  if (typeof configService.getRuntimeCachePath !== 'function') {
    logger.warn?.('agenda.launch.runtime_dir_unavailable', {reason: 'no runtime cache path; launches are kept in memory'});
    return {repository: new MemoryLaunchRepository(), root: null, retentionMinimumMs};
  }
  const root = configService.getRuntimeCachePath(folder, householdId);
  return {repository: new RuntimeLaunchRepository({root, logger}), root, retentionMinimumMs};
}

export function installParticipantRuntime({
 enabled, configService, peopleDirectory, contentRegistry, contentServices, gaming, logger, clock, ownership,
 // 'shadow' only when serverMain read a marked DAYSIDE_DATA_PATH tree; the live tests require it.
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
 const launches=createLaunchRepository({configService,householdId,logger});
 const agenda=createAgendaRuntime({
  configService, peopleDirectory, listCodec:EmbeddedListCodec, listProjector, consumerRegistry:registry,
  gaming:{resolveTarget,resolveItemImage:artwork,resourceAliases},
  logger, clock, ownership, sequenceSource, scheduler, programJobs, playability, dataRoot, launches:launches.repository,
  // Housekeeping moves people out of Party Games definitions and writes capabilities into its
  // manifests; only Party Games knows their shape.
  housekeepingItemTypes:{...createLegacyPeopleItemTypes(),...createLegacyCapabilityItemTypes()},
 });
 contentRegistry.register(agenda.contentAdapter);
 // The launch context (Phase 9): its launches live in the runtime repository placed above.
 const service=new LaunchContext({registry,providers:[agenda.contextProvider],resolveDirectTarget,logger,repository:launches.repository,retentionMinimumMs:launches.retentionMinimumMs,...(clock ? {clock} : {})});
 // Stale reservations expire and launches past retention go, where the background jobs run.
 if (programJobs && scheduler) {
  const expire=()=>service.expire().catch(error=>logger.warn?.('participant.launch.expire_failed',{code:error?.code ?? null,message:error?.message}));
  scheduler.after(0,expire);
  scheduler.every(LAUNCH_EXPIRE_INTERVAL_MS,expire);
 }
 return {participantRouter:createParticipantLaunchesRouter({householdId,service,logger}),peopleRouter:createPeopleRouter({householdId,directory:peopleDirectory,logger,references:agenda.personReferences}),agenda,registry,service};
}
