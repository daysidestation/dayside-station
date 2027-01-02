import { markHttpMiddleware } from '#system/http/terminalHttpMount.mjs';
import { contentAccessMiddleware } from '#composition/access/contentAccess.mjs';
import { mountInspectableRouter } from '#system/http/inspectableRouterMount.mjs';
import { ActivityPublisher } from './3_applications/devices/services/ActivityPublisher.mjs';
import { createSavedWaypointsReader } from '../../__capabilities/lifelog/server/composition.mjs';
import { createLocationModule } from '../../__capabilities/location/server/public.mjs';
import { createSpeechModule } from '../../__capabilities/speech/server/public.mjs';
import { createAudioMixModule } from '../../__capabilities/audio-mix/server/public.mjs';
import { createDeviceTrustModule } from '../../__capabilities/device-trust/server/public.mjs';
import { isFreshDevice } from '#domains/notification/services/PushRoute.mjs';
import { createGatheringsModule } from '../../__capabilities/gathering/server/composition.mjs';
import { createApprovalsModule } from '../../__capabilities/approvals/server/public.mjs';
// The approvals request type an admin's phone confirms their presence at a kiosk with.
const PARENT_PRESENCE_APPROVAL_TYPE = 'parent.presence';
const TABLET_ESCAPE = 'tablet.escape';
// A browser nobody signed in asks an admin to open one meeting on a screen.
const MEETING_JOIN = 'meeting.join';
import { createNotesRouter } from './4_api/v1/routers/notes.mjs';
import { createNotes } from '../../__app_modules/personal/notes/server/composition.mjs';
import {hostname} from 'node:os';
import {createKnowledgeRuntime,createAuthoredJournalEvidence,createJournalKnowledgeSource} from '../../__app_modules/personal/lifelog/server/knowledge-runtime.mjs';
import { createTriageRuntime } from '../../__app_modules/personal/triage/server/composition.mjs';
import { GoogleGmailClientFactory } from '#adapters/google/GoogleGmailClientFactory.mjs';
import { InMemoryReleasedStreamSessions } from '#adapters/proxy/InMemoryReleasedStreamSessions.mjs';
import {createWorkRuntime,resolveWorkHarvestScope} from '../../__app_modules/personal/work/server/runtime.mjs';
import {installParticipantRuntime} from './5_composition/participants/installedRuntime.mjs';
import {screenOrUserViewerFor} from './4_api/utils/participantHttp.mjs';
import {createPianoBoardGameDayRuntime} from '../../__app_modules/learning/piano/server/composition/board-game-day.mjs';
import {createInstalledPrintableSheets} from '#composition/modules/printableSheets.mjs';
import {createInstalledWeeklyMeasures} from '#composition/modules/weeklyMeasures.mjs';
import { createArtContentRuntime } from '../../__app_modules/media/art/server/composition/installed-runtime.mjs';
import { createArtAdminService } from '../../__app_modules/media/art/server/composition/admin-runtime.mjs';
import { createCanvasRuntime } from '../../__app_modules/media/art/server/composition/canvas-runtime.mjs';
import { createArtScreenPresets } from '../../__app_modules/media/art/server/composition/screen-presets.mjs';
import { createSchoolLearnerDirectory } from '../../__app_modules/learning/school/server/composition/learner-directory.mjs';
import { restrictedInstructionSession } from '#api/middleware/restrictedInstructionSession.mjs';
import { wireInstructRouter, designatedInstallation, pageVisitKind, visitCallKind, visitPlaces } from './5_composition/instruct.mjs';
import { isSchoolLifecycleEnabled, isSchoolConfigured } from '../../__app_modules/learning/school/server/lifecycle-runtime.mjs';
import { createSchoolLearnerWork } from '../../__app_modules/learning/school/server/composition/learner-work.mjs';
import { getScreenOverrideService } from '#composition/modules/screenOverride.mjs';
import { createGamePlayers } from '#composition/modules/gamePlayers.mjs';
import { createLaunch } from '#composition/modules/launch.mjs';
import { LaunchOrders } from '../../__capabilities/device-dispatch/server/application/LaunchOrders.mjs';
import { configureLifelogArchive } from "../../__app_modules/personal/lifelog/server/composition/archive.mjs";
import { createLifelogWeightService } from "../../__app_modules/wellness/health/server/composition/lifelog-weight.mjs";
import { registerFeedHeadlineHarvester } from "../../__app_modules/media/feed/server/composition/harvester.mjs";
import { installAutomotiveRelay } from "../../__app_modules/household/auto/server/composition/ingress.mjs";
import {createEconomyEarningsRuntime,createEvidenceChangedHook,startEconomyJobs} from "../../__app_modules/money/economy/server/composition/earnings.mjs";
import {studyDayFor,isInWindow,dayOffTier as schoolDayOffTier} from "../../__app_modules/learning/school/server/study-calendar.mjs";
import {createChessRuntime} from "../../__app_modules/games/chess/server/composition/runtime.mjs";
import {createEmulatorRuntime,createGameSending,emulatorLibraryLinks,emulatorSettingsReader} from "../../__app_modules/games/emulator/server/composition/runtime.mjs";
import { createHomeEvents } from "../../__app_modules/household/home/server/composition/events.mjs";
import { startHomeAmbient } from "../../__app_modules/household/home/server/composition/ambient.mjs";
import { registerCameraJobs } from "../../__app_modules/household/camera/server/composition/jobs.mjs";
import { installWeeklyReview } from "../../__app_modules/personal/weekly-review/server/composition.mjs";
import { installLivestream } from "../../__app_modules/media/livestream/server/composition.mjs";
import { installFeedApi } from "../../__app_modules/media/feed/server/composition/http-runtime.mjs";
import { createNutribotReportRenderer } from "../../__app_modules/wellness/nutribot/server/composition/report-renderer.mjs";
import { createPartyGamesCatalogRuntime, createPartyGamesSessionRuntime, createPartyGamesHttpRuntime, gamingSessionNeedsHost } from "../../__app_modules/games/party-games/server/composition/installed-runtime.mjs";
import { registerLifeplanMaintenance } from "../../__app_modules/personal/life/server/maintenance.mjs";
import {createMediaPlayLedger} from "../../__app_modules/media/media-library/server/composition/play-ledger.mjs";
import {createMediaJobsRuntime} from "../../__app_modules/media/media-library/server/composition/jobs-runtime.mjs";
import {createMediaMemoryValidator} from "../../__app_modules/media/media-library/server/composition/memory-validation.mjs";
import { createMediaApiRuntime, mountHouseholdPlaylists, createMediaQueueCommands, createPlaybackAudiencePolicy, playbackRuleFor } from "../../__app_modules/media/media-library/server/composition/api-runtime.mjs";
import { AgendaContentId } from "../../__app_modules/household/agenda/portable/AgendaContentId.mjs";
import { homelineCallKinds } from "../../__app_modules/household/homeline/server/composition.mjs";
import { HOMELINE_TOPIC } from '#shared/contracts/media/topics.mjs';
import { createPianoLessonCalls } from "../../__app_modules/learning/piano/server/composition/lesson-calls.mjs";
import { createCallLease, createCallVolumeHoldStore } from "../../__capabilities/calling/server/composition.mjs";
import { createAmbientScheduler, createAmbienceRuntime, startAmbienceReceiver, YamlAmbienceCatalog } from "../../__app_modules/household/screens/server/ambient-runtime.mjs";
import { createHouseholdMqttInputs, mqttCredentialVerifier } from '#composition/access/householdMqttInputs.mjs';
import { inspectBrokerInputs, reconcileHouseholdBrokerInventory } from '#composition/access/brokerInventory.mjs';
import { MqttActionAdapter } from '#adapters/hardware/MqttActionAdapter.mjs';
import { createNutribotDestinationResolver } from "../../__app_modules/wellness/nutribot/server/composition/destinations.mjs";
import { createHealthMentionsApi, createHealthScanRuntime, createHealthNutritionLookup, startHealthScaleObservation, registerHealthMaintenance } from "../../__app_modules/wellness/health/server/composition/app-runtime.mjs";
import { createHealthServices } from "../../__app_modules/wellness/health/server/composition/runtime.mjs";
import { createNutribotServices } from "../../__app_modules/wellness/nutribot/server/composition/runtime.mjs";
import { YamlUserProfileDatastore } from '#adapters/persistence/yaml/YamlUserProfileDatastore.mjs';
import { EventBusEventInputSource } from '#adapters/scan/EventBusEventInputSource.mjs';
import { createSchoolReadingRuntime, registerSchoolReadingAction } from "../../__app_modules/learning/school/server/reading-runtime.mjs";
import { createFitnessIdentityRuntime, requestFitnessUnlock } from "../../__app_modules/wellness/fitness/server/identity-runtime.mjs";
import { registerFitnessPoseRuntime } from "../../__app_modules/wellness/fitness/server/pose-runtime.mjs";
import { registerFitnessBleWatchRuntime } from "../../__app_modules/wellness/fitness/server/ble-watch-runtime.mjs";
import { registerSchoolAssessmentIngress } from "../../__app_modules/learning/school/server/assessment-ingress.mjs";
import { createBooksApiRouter } from "../../__capabilities/book-catalog/server/composition/booksApi.mjs";
import { createLanguageTranscriptionService } from "#composition/bootstrap.mjs";
import { YamlUserVideoProgressStore as SchoolUserVideoProgressStore } from "../../__app_modules/learning/piano/server/adapters/YamlUserVideoProgressStore.mjs";
import { createFitnessServices } from "#composition/bootstrap.mjs";
import { createSchoolLearningRuntime } from "../../__app_modules/learning/school/server/learning-runtime.mjs";
import { createSchoolCatalogRuntime } from "../../__app_modules/learning/school/server/catalog-runtime.mjs";
import { createSchoolLanguageRuntime } from "../../__app_modules/learning/school/server/language-runtime.mjs";
import { createSchoolLessonHookRuntime } from "../../__app_modules/learning/school/server/lesson-hook-runtime.mjs";
import { createSchoolLifecycleRuntime, createSchoolLifecycleLogger } from "../../__app_modules/learning/school/server/lifecycle-runtime.mjs";
import { createFitnessServicesRuntime } from "../../__app_modules/wellness/fitness/server/services-runtime.mjs";
import { createFitnessReceiptRuntime } from "../../__app_modules/wellness/fitness/server/receipt-runtime.mjs";
import { createFitnessApiRuntime } from "../../__app_modules/wellness/fitness/server/api-runtime.mjs";
import {createPianoModule,createPianoSessions} from "../../__app_modules/learning/piano/server/composition.mjs";
import { registerPianoLessonExpectationHarvester } from "../../__app_modules/learning/piano/server/composition/lesson-expectations.mjs";
import { createPresenceLadderNotifier } from "../../__app_modules/learning/piano/server/composition/presence-ladder-notifier.mjs";
import { personDisplayName } from "#domains/notification/push/pushText.mjs";
/**
 * DDD App Factory
 *
 * Creates and configures an Express app with all DDD domain services and routers.
 * This is extracted from server.mjs to support the backend toggle system.
 *
 * @module __backend/src/app
 */

import express from 'express';
import { createPolicyAdministration } from './5_composition/access/policyAdministration.mjs';
import { CredentialScope, mountAccessMode, mountAdministration, workloadScope } from '../../__capabilities/iam/server/public.mjs';
import cors from 'cors';
import axios from 'axios';
import crypto from 'node:crypto';
import path, { join } from 'path';
import { tmpdir } from 'node:os';


import { mayStartPianoGame } from "../../__app_modules/learning/piano/server/application/mayStartPianoGame.mjs";
import { PianoConfigProjection } from "../../__app_modules/learning/piano/server/adapters/PianoConfigProjection.mjs";
import { publicResourceUrl } from '#api/v1/presenters/publicResourceRefs.mjs';

// Infrastructure imports
import { configService } from "./0_system/config/index.mjs";
import { isDemoHousehold } from "./0_system/config/demoHousehold.mjs";
import { dataService, userService } from '#composition/runtimePersistence.mjs';
import { ConfigUserResolver as UserResolver } from '#adapters/identity/ConfigUserResolver.mjs';
import { UserIdentityService } from "./2_domains/messaging/services/UserIdentityService.mjs";
import { TelegramIdentityAdapter } from "./1_adapters/messaging/TelegramIdentityAdapter.mjs";
import { HttpClient } from "./0_system/services/HttpClient.mjs";
import { PlexSessionAdapter } from "../../__capabilities/playback/server/adapters/plex/PlexSessionAdapter.mjs";
import { PlexTranscodeCensus } from "../../__capabilities/playback/server/composition/content-api.mjs";
import { PlaybackSessionRegistry } from "../../__capabilities/playback/server/public.mjs";
import { ReportPlaybackSession } from "../../__capabilities/playback/server/public.mjs";
import { createPlexSurfaceIdentityResolver } from '#composition/modules/plexSurfaceIdentity.mjs';
import { createSpotDevicePolicy } from '#composition/modules/spotDevicePolicy.mjs';

// Logging system
import { getDispatcher } from "./0_system/logging/dispatcher.mjs";
import { createLogger } from "./0_system/logging/logger.mjs";
import { formatLocalTimestamp as formatLocalTimestampWithOffset } from '#system/logging/localTimestamp.mjs';
import { DEFAULT_TIMEZONE } from '#domains/core/utils/timezone.mjs';
import { getPhoneInboxService, createDeviceTokenCheck, createHouseholdTokenLookup } from '#composition/modules/phoneInbox.mjs';
import { findDeviceFileSource } from '#composition/modules/deviceFileSource.mjs';
import { YamlPhoneInboxStore } from '#adapters/persistence/yaml/YamlPhoneInboxStore.mjs';
import { YamlHouseholdAuthReader } from '#adapters/persistence/yaml/YamlHouseholdAuthReader.mjs';
import { ingestFrontendLogs } from '#adapters/logging/FrontendLogIngestion.mjs';
import { createClientLogRouter } from './4_api/v1/routers/clientLog.mjs';
import { registerClientIngress } from '#composition/modules/clientIngress.mjs';
import { loadLoggingConfig, resolveLoggerLevel } from "./0_system/logging/config.mjs";

// Bootstrap functions
import { initializeIntegrations, loadHouseholdIntegrations, loadSystemBots, getMessagingAdapter, createContentRegistry, createMediaProgressMemory, createFeedServices, createFinanceServices, createEntropyServices, createHomeAutomationAdapters, createPlaybackHubServices, createIntakeServices, createIntakeScreens, createDeviceServices, createWakeAndLoadService, createDispatchIdempotencyService, createTranscodePrewarmService, createHardwareAdapters, createTTSAdapterInstance, createProxyService, createMessagingServices, createJournalistServices, createHomebotServices, createLifelogServices, createEventBus, createDeviceLivenessService, broadcastEvent, createHarvesterServices, createNewsReporterServices, createAgentsServices, createConciergeServices, createCostServices, createMediaServices } from "#composition/bootstrap.mjs";

import { bootstrapLifeplan } from "../../__app_modules/personal/life/server/composition.mjs";
import { createPushSender, createNotifyServiceRecipientResolver, bootstrapNotifications } from '#composition/modules/notifications.mjs';
import { createPlaybackStallDetector } from '#composition/modules/playbackStall.mjs';
import { createHubFleetBridge, getHubFleetBridge, hubTrackCredits, hubTrackWords, hubTrackTitles } from "../../__app_modules/media/media-library/server/composition/hubFleetBridge.mjs";
import { createPlexHubSessions } from "../../__app_modules/media/media-library/server/composition/plexHubSessions.mjs";
import { createArcadeBluetoothRuntime } from "../../__app_modules/games/arcade/server/composition/arcadeBluetooth.mjs";
import { createArcadeGameSessionTracking, createArcadeGameAuthorization } from "../../__app_modules/games/arcade/server/composition/arcadeGameSessions.mjs";
import { createArcadeGameSessionsRouter } from "../../__app_modules/games/arcade/server/api/arcadeGameSessions.mjs";
import { createApiRouters } from "./5_composition/modules/contentApi.mjs";
import { createPlaybackRiskMemory } from "../../__capabilities/playback/server/composition/content-api.mjs";
import { PLEX_TRANSCODE_POLICY_VERSION } from "../../__capabilities/content-catalog/server/composition/proxy-services.mjs";
import { createFitnessPlayableModule } from "../../__app_modules/wellness/fitness/server/composition-fitness-api.mjs";
import { createBooksModule } from "../../__capabilities/book-catalog/server/composition/booksApi.mjs";
import { createFinanceApiRouter } from "../../__app_modules/money/finance/server/composition/financeApi.mjs";
import { createCostApiRouter } from '#composition/modules/costApi.mjs';
import { createHomeAutomationApiRouter, createHomeDashboardApiRouter } from "../../__app_modules/household/home/server/composition/homeApi.mjs";
import { loadDeviceActivityRollout } from '#composition/modules/deviceActivityRollout.mjs';
import { activityDeviceResolver } from '#composition/modules/deviceLiveness.mjs';
import { meetingBody } from '#api/v1/routers/device.mjs';
import { meetingAskBody, createMeetingApprovalsRouter } from '#api/v1/routers/meetingApprovals.mjs';
import { createDeviceApiRouter, createDeviceFleetControlService } from '#composition/modules/deviceApi.mjs';
import { startHomeActivityWatchdog } from '#composition/modules/homeActivityWatchdog.mjs';
import { createKioskLockWatch } from '#composition/modules/kioskLockWatch.mjs';
import { createScreenChecks } from '#composition/modules/screenChecks.mjs';
import { createDeviceStartStatusService } from '#composition/modules/deviceStartStatus.mjs';
import { createTriggerApiRouter } from "../../__capabilities/device-dispatch/server/composition/triggerApi.mjs";
import { createPhoneNfcTapIngress, createPhoneNfcTagAdmin } from "../../__capabilities/device-dispatch/server/composition/phoneNfcTaps.mjs";
import { MediaPolicyInterceptor } from "../../__capabilities/device-dispatch/server/application/MediaPolicyInterceptor.mjs";
import { MediaPolicyGate, RegistryMediaPolicyCatalog } from "../../__capabilities/content-catalog/server/media-policy.mjs";
import { startPhoneDialInputs, phoneProgressPhase, phoneHubProgress } from "../../__capabilities/device-dispatch/server/composition/phoneDial.mjs";
import { createPhoneTargetAccess } from "../../__capabilities/device-dispatch/server/composition/phoneControls.mjs";
import { PhoneFeedbackService } from "../../__capabilities/device-dispatch/server/application/PhoneFeedbackService.mjs";
import { HUB_SPEAKER_ID_PREFIX, hubSpeakerColor } from '#apps/devices/services/HubSpeakerLoad.mjs';
import { declaredEntryActions } from "../../__app_modules/learning/school/server/domain-reachability.mjs";
import { reportUnreachableSchoolPrograms } from "../../__app_modules/learning/school/server/composition-school-reachability.mjs";
import { createLearnerActions } from "../../__capabilities/device-dispatch/server/application/learnerActions.mjs";
import { createScanDispatch, errText } from '#composition/modules/scanDispatch.mjs';
import { compileUrlRulesLenient } from '#domains/scan/ScanCode.mjs';





import { emit } from '#apps/scan/ScanDispatcher.mjs';
import { createGratitudeServices, createGratitudeApiRouter } from "../../__app_modules/personal/gratitude/server/public.mjs";
import { createEconomyApi } from "../../__app_modules/money/economy/server/composition/economyApi.mjs";
import { createJournalistApiRouter, createJournalShareDestination } from "../../__app_modules/personal/journalist/server/api-runtime.mjs";
import { createHomebotApiRouter } from "../../__app_modules/household/homebot/server/api-runtime.mjs";
import { createNutribotApiRouter } from "../../__app_modules/wellness/nutribot/server/composition/nutribotApi.mjs";
import { createHealthApiRouter, createHealthDashboardApiRouter, createHealthCoachAdminApiRouter } from "../../__app_modules/wellness/health/server/composition/healthApi.mjs";
import { createEntropyApiRouter } from '#composition/modules/entropyApi.mjs';
import { createLifelogApiRouter } from "../../__capabilities/lifelog/server/composition/lifelogApi.mjs";
import { createStaticApiRouter } from '#composition/modules/staticApi.mjs';
import { createVendorApiRouter } from '#composition/modules/vendorApi.mjs';
import { equipmentImageMap } from "../../__app_modules/wellness/fitness/server/application-equipment-images.mjs";
import { stravaJsonReviver } from "../../__app_modules/wellness/fitness/server/strava-json.mjs";
import { createCalendarApiRouter } from "../../__app_modules/personal/calendar/server/composition/calendarApi.mjs";
import { createScreenPresenceService } from '#composition/modules/screenPresence.mjs';
import { createPianoScreenPowerSync } from '../../__app_modules/learning/piano/server/composition/screen-power-sync.mjs';
import { createPianoMidiWake } from "../../__app_modules/learning/piano/server/composition/midi-wake.mjs";
import { createPianoBridgeSupervisor, PIANO_BRIDGE_SUPERVISOR_LOG_MODULE } from "../../__app_modules/learning/piano/server/composition/bridge-supervisor.mjs";
import { createPianoKioskIdleCheckForDevices } from "../../__app_modules/learning/piano/server/composition/kiosk-idle-check.mjs";
import { createPianoPowerDrill } from "../../__app_modules/learning/piano/server/composition/power-drill.mjs";
import { createStateGatesModule, householdOtpLoaders, createPhoneOtpEnrollment } from '#composition/modules/stateGates.mjs';
import { createHomeAssistantBridgeModule } from '#composition/modules/homeAssistantBridge.mjs';
import {randomUUID as supervisionCommandId} from 'node:crypto';
import {createPortalInputLock,createSupervisionRuntime,createDoNowSupervisionAuthority,createEnforcementIncidentNotifier,createKioskCooldownNotifier,createShutdownIncidentReporting} from '#composition/modules/supervision.mjs';
import {AccessDenied} from '../../__app_modules/household/supervision/server/index.mjs';
import { KioskFrictionTracker } from '#apps/devices/services/KioskFrictionTracker.mjs';

// AI router import
import { createAIRouter } from "./4_api/v1/routers/ai.mjs";
import { withStateGatesAuthenticationConfiguration, withLocationAuthenticationConfiguration, withDeviceTrustAuthenticationConfiguration, withApprovalsAuthenticationConfiguration, withHomeAssistantBridgeAuthenticationConfiguration } from '#apps/auth/defaultAuthenticationConfiguration.mjs';

// Health mentions router (CoachChat autocomplete)


// Native-wire agent HTTP mounter
import { mountAgentHttp } from "../../__capabilities/agent-runtime/server/api/mountAgentHttp.mjs";
import { satelliteBearerAuth } from "../../__capabilities/agent-runtime/server/api/middlewares/satelliteBearerAuth.mjs";

// Agent memory CRUD router (mounted once at /api/v1/agents)
import { createAgentMemoryRouter } from "../../__capabilities/agent-runtime/server/api/createAgentMemoryRouter.mjs";
// Agent listing + assignments router (Phase 3 T5)
import { createAgentMetaRouter } from "../../__capabilities/agent-runtime/server/api/createAgentMetaRouter.mjs";

// Feed harvester adapter for scheduler integration

// UPC Gateway for barcode lookups


import { ConfigQueryService } from '#apps/config/ConfigQueryService.mjs';
import { ConfigApiYamlSource } from '#adapters/config/ConfigApiYamlSource.mjs';

// Thermal printer registry (multi-printer support)
import { ThermalPrinterAdapter, ThermalPrinterRegistry } from '#adapters/hardware/thermal-printer/index.mjs';
import { HomeSwitchPrinterPower } from '#adapters/hardware/thermal-printer/HomeSwitchPrinterPower.mjs';
import { PrinterSelfHealing } from '#apps/printer/PrinterSelfHealing.mjs';
import { LaserPrinterAdapter } from '#adapters/hardware/laser-printer/index.mjs';

// Command-handler liveness (Task 8: gates WS-first warm-switch in WakeAndLoadService)
import { CommandHandlerLivenessService } from '#apps/devices/services/CommandHandlerLivenessService.mjs';
import { SessionControlService } from '#apps/devices/services/SessionControlService.mjs';
import { WakeScreenForBroadcast } from '#apps/devices/services/WakeScreenForBroadcast.mjs';
import { EventBusDeviceTransportGateway } from '#adapters/devices/EventBusDeviceTransportGateway.mjs';

// HTTP middleware
import { refusalForStatus, correlateTriggerLogger } from '#apps/auth/AccessTelemetry.mjs';
import { errorHandlerMiddleware, requestLoggerMiddleware, aiOriginMiddleware, withRequestContext, exceptPaths, crossSiteGuard, corsOptionsFor, originAllowList } from "./0_system/http/middleware/index.mjs";
import { runWithOrigin } from "./0_system/runtime/aiContext.mjs";
import { scopedGateway } from '#apps/common/ports/IAIGateway.mjs';
import { withCallDefaults } from '#adapters/ai/callDefaults.mjs';
import { createDevProxy } from '#api/v1/middleware/createDevProxy.mjs';
import { createFrontendStaticRouter, frameAncestorsPolicy } from '#api/middleware/platformHttp.mjs';
import { DevRequestForwarder } from '#adapters/http/DevRequestForwarder.mjs';
import { installLearning } from './5_composition/learning.mjs';
import { createApiExplorerRouter } from "./4_api/v1/routers/apiExplorer.mjs";
import { createAdminRouter } from "./4_api/v1/routers/admin/index.mjs";
import { createStudyRouter, createAdminContentSegmentsRouter, YamlSurroundSegmentWriter, libraryKindsReader } from "../../__capabilities/content-catalog/server/composition/api-context.mjs";
import { PlexRecordingPeaks } from "../../__app_modules/media/media-library/server/composition/content-api.mjs";
import { createOAuthRouter } from "./4_api/v1/routers/admin/oauth.mjs";
// Admin app-services (constructed HERE at the composition root and injected into
// the admin router; keeps 4_api/**/admin/* free of #apps imports).
import { HouseholdAdminService } from '#apps/admin/HouseholdAdminService.mjs';
import { YamlConfigFileService } from '#apps/admin/YamlConfigFileService.mjs';
import { AppsConfigService } from '#apps/admin/AppsConfigService.mjs';
import { SchedulerAdminService } from '#apps/admin/SchedulerAdminService.mjs';
import { IntegrationsQueryService } from '#apps/admin/IntegrationsQueryService.mjs';

import { AdminImageService } from '#apps/admin/AdminImageService.mjs';
import { AdminNotificationOperations } from '#apps/admin/AdminNotificationOperations.mjs';
import { DeviceRemoteAdministrationService } from '#apps/admin/DeviceRemoteAdministrationService.mjs';
import { ListManagementService } from "../../__capabilities/content-catalog/server/application/services/ListManagementService.mjs";
import { HouseholdContextService } from '#apps/common/context/HouseholdContextService.mjs';
import { resolveHousehold } from '#domains/access/services/HouseholdResolution.mjs';
import { createBrowserCutover, createInstallationRollout, legacyCredentialHousehold } from '#composition/access/browserCutover.mjs';
import { inspectBuiltBrowserSurfaces } from '#composition/access/browserSurfaceInventory.mjs';
import { checkCliDispatch } from '#composition/access/workloadPolicies.mjs';
import { createInstalledOperator } from '#composition/access/installedOperator.mjs';
import { createLiveBrowserPolicy } from '#composition/access/liveBrowserPolicy.mjs';
import { createHouseholdInstruct } from '#composition/access/householdInstruct.mjs';
import { liveActionAllowed, liveBrowserAccess } from '#api/middleware/liveBrowserAccess.mjs';
import { mayUse } from './5_composition/access/mayUse.mjs';
import { createOperatorCutover } from '#composition/access/operatorCutover.mjs';
import { sensitiveBrowserAccess } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { createScopedSocketAccess } from '#composition/access/scopedSocketAccess.mjs';
import { createLiveSwitch } from '#composition/access/liveSwitch.mjs';
import { createAccessModeRuntime } from '#composition/access/accessModeRuntime.mjs';
import { accessModelAuthority, adminRouteAuthorities, createAccessActivity, createAccessModelSources } from '#composition/access/accessModelSources.mjs';
import { createUnscopedPolicyAdministration } from '#composition/access/unscopedPolicyAdministration.mjs';
import { createHouseholdMembershipRoutes } from '#composition/access/householdMembership.mjs';
import { createPolicySeeder } from '#composition/access/seedPolicy.mjs';
import { createRefusalsReader, logStoreBase } from '#composition/access/accessWarningReport.mjs';
import { installedOperationIds } from '#composition/access/warningOperations.mjs';
import { createAccessModelRouter } from '../../__capabilities/iam/server/public.mjs';
import { createScopedAuthRuntime } from '#composition/access/scopedAuth.mjs';
import { YamlListDatastore } from "../../__capabilities/content-catalog/server/adapters/persistence/YamlListDatastore.mjs";
import { ListConfigCodec } from "../../__capabilities/content-catalog/server/adapters/providers/list/ListConfigCodec.mjs";

import { AdminImageFileStore } from '#adapters/admin/AdminImageFileStore.mjs';
import { FetchAdminImageSource } from '#adapters/admin/FetchAdminImageSource.mjs';
import { DaysideAndroidRemoteAdministrationAdapter } from '#adapters/devices/DaysideAndroidRemoteAdministrationAdapter.mjs';
import { CameraEvents, LessonPositionReporter } from "#apps/events/RealtimePublications.mjs";

import { createCameraRouter } from "../../__app_modules/household/camera/server/api/camera.mjs";
import { createPrinterRouter } from "./4_api/v1/routers/printer.mjs";
import { createPrintImagePolicy } from '#adapters/hardware/thermal-printer/printImagePolicy.mjs';

// Homeline call state tracking
import { setCallLeaseAuthority, hasActiveCall, forceEndCall } from "../../__capabilities/calling/server/public.mjs";

import { createHomelineRouter } from "../../__app_modules/household/homeline/server/api.mjs";

import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { NodeAsyncScheduler } from '#adapters/scheduling/NodeAsyncScheduler.mjs';
import { SchedulerTimestampCodec } from '#adapters/scheduling/SchedulerTimestampCodec.mjs';

import { PrinterControlService } from '#apps/printer/PrinterControlService.mjs';
import { readPrintOutcome } from '#domains/core/utils/printOutcome.mjs';



// Pose frame logging


// Fitness application services (shared between fitness router and agents router)





import { createFoodScaleRelay } from "../../__app_modules/wellness/health/server/scale-relay.mjs";
import { createOmrRelay } from '#apps/hardware/omrRelay.mjs';
import { createOmrReaderLiveness } from '#adapters/hardware/omrReaderLiveness.mjs';
import { createAppSetup } from '#composition/appSetup.mjs';
import { systemClock } from '#system/clock/index.mjs';
import { createFeatures, createFeaturePermissions } from '#composition/features.mjs';
import { createMemberAccess } from '#composition/memberAccess.mjs';
import { CONNECTABLE_SERVICES, createServiceConnections } from '#composition/serviceConnections.mjs';
import { connectionBody } from '#api/v1/routers/admin/integrations.mjs';
import { createRecordingStation } from '../../__app_modules/wellness/recording/server/composition-station.mjs';
import { createDemoReset } from './5_composition/demoReset.mjs';
import { createDemoDirectorRouter } from './5_composition/demoDirector.mjs';
import { createVirtualHardware } from './5_composition/virtualHardware.mjs';
import { createAdminRecheck, createStarterLibraryStation, installedStarterLibraryRouter, starterLibrarySettings } from '#composition/starterLibrary.mjs';
import { createRelayInputPolicy, readRelayInputConfig } from '#composition/modules/relayInputs.mjs';
import { createPressureMatRelay } from '#apps/hardware/pressureMatRelay.mjs';
import { PressureMatOperations } from '#apps/hardware/PressureMatOperations.mjs';
import { PressureMatAdapter } from '#adapters/hardware/pressure-mat/index.mjs';
import { createPressureMatRouter } from '#api/v1/routers/pressureMat.mjs';
import { createNotificationsRouter } from '#api/v1/routers/notifications.mjs';
import { createAutomotiveApi } from "../../__app_modules/household/auto/server/composition/automotiveApi.mjs";







import { normalizeScaleNutribotConfig } from "../../__app_modules/wellness/health/server/scale-config.mjs";
import { createBarcodeRelay } from '#apps/hardware/barcodeRelay.mjs';
import { createRelayWatchdog } from '#apps/hardware/relayWatchdog.mjs';
import {
  BarcodeFirmwareGateway,
  FoodScaleFirmwareGateway,
  OmrFirmwareGateway,
  RelayWatchdogFirmwareGateway,
} from '#adapters/hardware/firmware/EventBusFirmwareRelayGateways.mjs';
import { EventBusScanFramePublisher } from '#adapters/hardware/firmware/EventBusScanFramePublisher.mjs';
import { PhoneScanIngress } from '#apps/hardware/PhoneScanIngress.mjs';
import { createScanPhoneRouter } from './4_api/v1/routers/scanPhone.mjs';
import { createScanOutcomeBroadcast } from '#composition/modules/scanOutcomeBroadcast.mjs';


import { YamlMenuMemoryRepository } from '#adapters/persistence/yaml/YamlMenuMemoryRepository.mjs';





// Workout persistence (Build authors, Run performs) + the corpus index it validates against

import { YamlExerciseLibraryRepository } from "../../__capabilities/exercise-catalog/server/adapters/index.mjs";


// Scheduling domain + orchestrator
import { SchedulerService } from '#domains/scheduling/services/SchedulerService.mjs';
import { SchedulerOrchestrator } from '#apps/scheduling/SchedulerOrchestrator.mjs';
import { ScreenContentTracker } from '#apps/devices/services/ScreenContentTracker.mjs';


import { normalizeWindows } from "../../__app_modules/household/screens/server/windows.mjs";
import { loadArtmodeConfig } from "../../__app_modules/media/art/server/adapters/artmodeConfig.mjs";
import { YamlJobDatastore } from '#adapters/scheduling/YamlJobDatastore.mjs';
import { YamlStateDatastore } from '#adapters/scheduling/YamlStateDatastore.mjs';
import { createJobDispatch, currentJobPersonId, inspectInstalledCli, inspectRuntimeJobs, dispatchForScheduler } from './5_composition/access/workloadSurfaceInventory.mjs';
import { CompositeJobDatastore } from '#adapters/scheduling/CompositeJobDatastore.mjs';
import { createApplicationScheduledJobs } from '#composition/modules/applicationScheduledJobs.mjs';
import { Scheduler } from "./0_system/scheduling/Scheduler.mjs";
import { createSchedulingRouter } from "./4_api/v1/routers/scheduling.mjs";

// NewsReporter domain — scheduled, LLM-generated reports
import { createNewsReporterRouter } from "../../__app_modules/media/newsreporter/server/api.mjs";

// Canvas domain



// Screens domain
import { createScreensRouter } from "./4_api/v1/routers/screens.mjs";
import { ScreensQueryService } from "../../__capabilities/screen-host/server/application/ScreensQueryService.mjs";
import { FilesystemScreensRepository } from "../../__capabilities/screen-host/server/adapters/persistence/FilesystemScreensRepository.mjs";
import { FilesystemScreenHousekeeping } from "../../__capabilities/screen-host/server/adapters/housekeeping/FilesystemScreenHousekeeping.mjs";
import { screenHousekeepingSteps } from "../../__capabilities/screen-host/server/adapters/housekeeping/steps/index.mjs";


import { ScreenAddressResolver } from '#adapters/devices/ScreenAddressResolver.mjs';



// Auth system
import { AuthService } from '#apps/auth/AuthService.mjs';
import { AuthPublicContextService } from '#apps/auth/AuthPublicContextService.mjs';
import { ContentAccessService } from "../../__capabilities/content-catalog/server/application/ContentAccessService.mjs";
import { DataServiceAuthAccountRepository } from '#adapters/auth/DataServiceAuthAccountRepository.mjs';
import { YamlSetupClaimStore } from '#adapters/auth/YamlSetupClaimStore.mjs';
import { createDeviceOwnerCheck } from '#apps/auth/ownedDevice.mjs';
import { SetupClaims } from '#apps/auth/SetupClaims.mjs';
import { pairableScreens } from '#apps/auth/sharedScreen.mjs';
import { NodeAuthenticationPrimitives } from '#adapters/auth/NodeAuthenticationPrimitives.mjs';
import { networkTrustResolver } from '#api/middleware/networkTrustResolver.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { admittedStationRequest, roomAccess, stationIngress, screenIdentityResolver, pianoStationResolver } from '#api/middleware/screenIdentityResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { outsideDoor, OUTSIDE_DOOR_APPS } from '#api/middleware/outsideDoor.mjs';
import { statedPerson } from '#api/middleware/statedPerson.mjs';
import { arrivesFromHome, defaultGateways } from '#system/http/homeArrival.mjs';
import { currentService, serviceAccess, serviceOf } from '#api/middleware/serviceAccess.mjs';
import { featureGate } from '#api/middleware/featureGate.mjs';
import { createAuthRouter } from '#api/v1/routers/auth.mjs';
import { householdResolver } from '#api/middleware/householdResolver.mjs';
import { createRoomActivities } from './5_composition/access/roomActivities.mjs';
import { installedDispatch } from './5_composition/access/verifiedDispatch.mjs';
import { createWorkloads, serviceFacts } from './5_composition/access/workloads.mjs';
import { createPairAhead } from './5_composition/access/pairAhead.mjs';
import { storedPairings } from './5_composition/access/storedPairings.mjs';
import { phoneOfflineBinding, phoneProgress, stationRouter, workloadManagementRouter } from '#api/v1/routers/device.mjs';
import { deviceResolver, workloadResolver } from '#api/middleware/deviceResolver.mjs';

// Conversation state persistence
import { YamlConversationStateDatastore } from '#adapters/messaging/YamlConversationStateDatastore.mjs';

// Media jobs (fresh video downloads)



// Content composition use case
import { ComposePresentationUseCase } from "../../__capabilities/playback/server/application/usecases/ComposePresentationUseCase.mjs";

// Barcode scanner pipeline — ingress now routes through the unified trigger
// pipeline (TriggerDispatchService); BarcodeScanService is retired from the
// boot path here (kept in-tree for Plan 4 to delete) and no longer constructed.
import { KNOWN_COMMANDS, resolveCommand } from '#domains/barcode/BarcodeCommandMap.mjs';
import { ContentDispatcher } from "../../__capabilities/device-dispatch/server/application/ContentDispatcher.mjs";

// Weekly Review domain





// Harvest domain (data collection)
import { createHarvestRouter } from "./4_api/v1/routers/harvest.mjs";

// FileIO utilities for image saving
// API versioning
import { createApiRouter } from "./4_api/v1/routers/api.mjs";
import { createFleetRouter } from "./4_api/v1/routers/fleet.mjs";
import { createHouseholdRouter } from "./4_api/v1/routers/household.mjs";
import { controlsOn, createDeviceRegistry, heldOn, nowOn, peopleOn } from '#composition/modules/deviceRegistry.mjs';
import { createDeviceCommands, createDevicePackages, createHardwareManifests, createHardwareNames, createOperatorCheck, createStationOptions } from '#composition/modules/deviceCommands.mjs';
import { ScreenGrantService } from '#apps/devices/services/ScreenGrantService.mjs';
import { DeviceScreens } from '#apps/devices/services/DeviceScreens.mjs';
import { ScreenSwitches } from '#apps/devices/services/ScreenSwitches.mjs';
import { createScreenPairs } from '#composition/modules/screenPair.mjs';
import { DeviceReportService } from '#apps/devices/services/DeviceReportService.mjs';
import { createHardwareChecks } from '#composition/modules/hardwareChecks.mjs';

import { createFeedbackRouter } from "./4_api/v1/routers/feedback.mjs";

import { createPresentationRouter } from "./4_api/v1/routers/presentation.mjs";


import { YamlPresentationCatalog } from "./1_adapters/persistence/yaml/presentation/YamlPresentationCatalog.mjs";

import { createWikipediaRouter } from "./4_api/v1/routers/wikipedia.mjs";








import { projectHeadToHead, rivalryOpponentId } from "../../__app_modules/learning/piano/server/game-rivalry.mjs";
import { createPianoGamesModule } from "../../__app_modules/learning/piano/server/composition/pianoGames.mjs";
import { WikipediaAdapter } from "./1_adapters/reference/WikipediaAdapter.mjs";
import { WikipediaService } from '#apps/reference/WikipediaService.mjs';

import { buzzersToSelectors, makeBuzzerSelectHandler } from "../../__app_modules/games/party-games/server/application/effects/partyGamesBuzzerInput.mjs";





























/**
 * How long a shelf opened by tapping a face at the panel stays open. Long
 * enough for a child to type an ISBN, find the page they are on and save it;
 * short enough that a grant left behind on a hallway screen is worth nothing
 * by the time anyone else finds it. The printed-code door keeps the default
 * eight hours — it is paid for by paper the agenda printed and a twelve-use
 * cap (see `OpenBookShelfAtPanel`).
 */
const PANEL_BOOK_GRANT_TTL_MS = 20 * 60_000;


















import { shortId } from '#system/utils/id.mjs';
import { PresenceStore } from "./1_adapters/devices/PresenceStore.mjs";
import { ROLE_SEVERITY } from "../../__app_modules/learning/school/server/domain-access-gate.mjs";





















import { createContentFilterRuntime } from "../../__app_modules/media/media-library/server/composition/content-filter.mjs";
import { createProvenanceRuntime } from "../../__app_modules/media/media-library/server/composition/provenance.mjs";
import { shareSelfGuardedPaths } from "../../__app_modules/household/share/server/composition/share.mjs";
import { FeedbackService } from "./3_applications/common/feedback/FeedbackService.mjs";
import { NotificationConfigService } from "./3_applications/notification/NotificationConfigService.mjs";
import { YamlNotificationConfigRepository } from '#adapters/notification/YamlNotificationConfigRepository.mjs';

import { createConfigRouter } from "./4_api/v1/routers/config.mjs";





import { BuildMetadataSource } from '#adapters/runtime/BuildMetadataSource.mjs';
import { ReadalongRuntimePaths } from "../../__capabilities/playback/server/adapters/ReadalongRuntimePaths.mjs";
import { ContentPrefixConfigSource } from "../../__capabilities/content-catalog/server/adapters/ContentPrefixConfigSource.mjs";

import { HarvesterImageStore } from '#adapters/harvester/HarvesterImageStore.mjs';

import { FilesystemAssetProbe } from '#adapters/runtime/FilesystemAssetProbe.mjs';

import { HouseholdYamlDocumentStore } from '#adapters/persistence/yaml/HouseholdYamlDocumentStore.mjs';
import { FilesystemYamlDirectoryCatalog } from '#adapters/persistence/files/FilesystemYamlDirectoryCatalog.mjs';












import { ContentExpression } from "../../__capabilities/content-catalog/server/domain/ContentExpression.mjs";


import { YamlDayLogDatastore } from '#adapters/persistence/yaml/YamlDayLogDatastore.mjs';
import { YamlConfigFileStore } from '#adapters/persistence/yaml/YamlConfigFileStore.mjs';
import { YamlAdminConfigStore } from '#adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';
import * as backgroundServicePolicy from '#apps/auth/backgroundService.mjs';

const __dirname = path.dirname(new URL(import.meta.url).pathname);

/**
 * Create and configure the Express app with all DDD domain services and routers
 *
 * @param {Object} options - Configuration options
 * @param {Object} options.server - HTTP server instance (for WebSocket attachment)
 * @param {Object} options.logger - Root logger instance
 * @param {Object} options.configPaths - Resolved config paths { configDir, dataDir }
 * @param {boolean} options.configExists - Whether config files exist
 * @param {boolean} [options.enableScheduler=true] - Whether to start the scheduler (false for toggle mode)
 * @param {Object|null} [options.demo=null] - The demo's fence (demoFence.mjs); null in every other household
 * @param {boolean} [options.enableMqtt=true] - Whether to enable MQTT (false for toggle mode - legacy handles it)
 * @returns {Promise<express.Application>} Configured Express app
 */
export async function createApp({ server, logger, configPaths, configExists, enableScheduler = true, enableMqtt = true, accessObservation = null, operatorEnrollment, registerHttpPolicy, registerOperatorAuthority, registerRuntimeSurfaceInventory, contractRegistry, registerRuntimeStart, registerWarningMode, registerAccessModel, clock: installationClock = systemClock, harness = null, demo = null }) {
  const assetProbe = new FilesystemAssetProbe();
  const isDocker = assetProbe.exists('/.dockerenv');
  // Transitional legacy consumers still expect this narrow persistence object.
  // Its concrete adapter remains owned by the composition root.
  const userDataService = dataService.user;

  // ==========================================================================
  // Express App Setup
  // ==========================================================================

  const app = express();
  app.use(withRequestContext((_req, _res, next) => next(), (status, elapsedMs) => {
    scopedAuthRuntime?.accessService.telemetry.start({ elapsedMs }).finish(refusalForStatus(status));
  }));

  // Trust the reverse proxy in front of us, so `req.ip` is the CLIENT's address
  // rather than the docker peer's. Never set before, which is part of why every
  // client looked like the proxy's own address on 2026-08-16.
  //
  // Scoped, not `true`. Blanket trust makes `req.ip` whatever the caller writes
  // in X-Forwarded-For — forgeable by anyone who can reach the port. With this
  // preset Express walks the chain from the right and stops at the first address
  // that is NOT loopback/link-local/private, which is the real client whenever
  // the proxy appends rather than replaces.
  //
  // NOTE: networkTrustResolver grants roles by address, and it deliberately
  // reads the socket peer rather than req.ip so this line cannot move a trust
  // boundary. See the comment there.
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');

  // Enable SharedArrayBuffer for TF.js WASM multi-threaded SIMD
  app.use((req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    next();
  });
  // Routes that guard themselves: each refuses a request from its headers
  // before reading the body and answers no cross-origin preflight, so the
  // app-wide CORS handler and body parsers step aside for them. Every other
  // route gets all three exactly as before.
  // These are the quick-input intakes (device binding, own origin, daily
  // allowance): __docs/reference/core/quick-input.md.
  const selfGuarded = exceptPaths([
    '/api/v1/journalist/voice',
    '/api/v1/journalist/memo',
    '/api/v1/journalist/text',
    '/api/v1/nutribot/voice',
    '/api/v1/nutribot/text',
    '/api/v1/nutribot/photo',
    // The Nutribot direct-input routes log food and can call paid models on
    // a plain request by any method. They sit behind a guard of their own
    // (/text also answers the quick-input shape), and the router brings its
    // own small body parsers. __docs/reference/nutrition/README.md.
    '/api/v1/nutribot/upc',
    '/api/v1/nutribot/image',
    // The share router's quick-input intakes (/text and one per target in
    // share/config.yml): the shared quick-input route guards itself, as above.
    ...shareSelfGuardedPaths(configService),
  ]);
  // Cross-site writes are refused before any body is read, and CORS answers
  // only the configured extra origins (default none). Without these, any page
  // a household member opened could write to the API as the LAN `sysadmin`
  // (networkTrustResolver). __docs/reference/core/network-exposure.md.
  const crossSiteLogger = createLogger({ source: 'backend', app: 'api' }).child({ module: 'cross-site-guard' });
  let configuredOrigins = [];
  try { configuredOrigins = configService.get('http.allowed_origins') || []; } catch { configuredOrigins = []; }
  const allowedOrigins = originAllowList(configuredOrigins, { logger: crossSiteLogger });
  app.use(selfGuarded(crossSiteGuard({ allowedOrigins, logger: crossSiteLogger })));
  app.use(selfGuarded(cors({ ...corsOptionsFor(allowedOrigins), exposedHeaders: ['X-Request-Id'] })));
  // Strava webhooks carry 64-bit ids (object_id, owner_id) from 2027-06-01;
  // plain JSON.parse would round them to a different activity. Parsed here,
  // ahead of the general parser, which then skips the already-read body.
  app.use('/api/v1/fitness/provider/webhook', markHttpMiddleware(express.json({ reviver: stravaJsonReviver })));
  // Keep parser errors (which may quote fragments of a code or a proof)
  // out of the general error reporter and constrain this sensitive payload.
  app.use(meetingBody);
  app.use(meetingAskBody);
  app.use(markHttpMiddleware(connectionBody));
  const parseOtp = express.json({ limit: '4kb', inflate: false });
  app.use((req, res, next) => {
    if (!/^\/api\/v1\/device\/[^/]+\/(?:otp\/enroll|tablet-escape)\/?$/i.test(req.path)) return next();
    res.set('Cache-Control', 'private, no-store');
    const invalid = () => res.status(400).json({ ok: false, code: 'REFUSED' });
    if (req.method !== 'POST' || !req.is('application/json')) return invalid();
    return parseOtp(req, res, err => err ? invalid() : next());
  });
  app.use(selfGuarded(express.json({ limit: '50mb' })));
  app.use(selfGuarded(express.urlencoded({ limit: '50mb', extended: true })));
  // AI usage origin (`http:METHOD /path`) for every ledger row a request
  // causes. After the body parsers on purpose: they finish on a stream event
  // outside any context opened before them.
  app.use(withRequestContext(aiOriginMiddleware()));

  // Skip WebSocket paths from Express middleware
  app.use((req, res, next) => {
    if (req.path.startsWith('/ws')) {
      return next('route');
    }
    next();
  });

  // Build metadata: Docker bakes /build.txt (local build time + GitHub commit
  // URL) at image-build time. In dev there is no baked file, so report the
  // working tree's HEAD instead.
  app.get('/build.txt', (req, res) => {
    res.type('text/plain');
    const metadata = new BuildMetadataSource({ checkoutDirectory: __dirname }).read();
    return metadata.kind === 'file' ? res.sendFile(metadata.path) : res.send(metadata.value);
  });

  if (!configExists) {
    // Express 5: '/{*splat}' (optional named wildcard) replaces the bare '*' catch-all
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/ws/')) return next();
      res.status(500).json({ error: 'Application not configured. Ensure system.yml exists.' });
    });
    return app;
  }

  // Update logging with final config
  let loggingConfig = loadLoggingConfig();
  const dispatcher = getDispatcher();
  dispatcher.setLevel(resolveLoggerLevel('backend', loggingConfig));
  dispatcher.componentLevels = loggingConfig.loggers || {};

  let rootLogger = createLogger({
    source: 'backend',
    app: 'api',
    context: { env: process.env.NODE_ENV }
  });

  // ==========================================================================
  // Auth System
  // ==========================================================================

  const authService = new AuthService({
    accounts: new DataServiceAuthAccountRepository({ dataService, configService, logger: rootLogger }),
    authentication: new NodeAuthenticationPrimitives(),
    setupClaims: new SetupClaims({ store: new YamlSetupClaimStore({ dataService }), authentication: new NodeAuthenticationPrimitives() }),
    logger: rootLogger.child({ module: 'auth' }),
  });
  // A fresh install gets the default role map and a signing secret before the
  // gate is built, so the admin routes are never unmapped (public).
  const installedAuth = authService.ensureAuthenticationConfiguration();
  const authConfig = withHomeAssistantBridgeAuthenticationConfiguration(withApprovalsAuthenticationConfiguration(withDeviceTrustAuthenticationConfiguration(withLocationAuthenticationConfiguration(withStateGatesAuthenticationConfiguration(installedAuth)))));
  const jwtSecret = authConfig?.jwt?.secret || '';
  // Study links, game tickets and the like. Sign-ins keep the plain secret.
  const grantSecret = demo ? demo.grantSecret(jwtSecret) : jwtSecret;
  const jwtConfig = authConfig?.jwt || { issuer: 'dayside-station', expiry: '10y', algorithm: 'HS256' };
  const rollout = createInstallationRollout({
    ids: configService.getAllHouseholdIds(), iam: authConfig.iam, dataService,
  });
  const { scopedHouseholds } = rollout;
  const legacyHousehold = legacyCredentialHousehold(configService.getAllHouseholdIds(), authConfig.iam);
  configService.setLegacyCredentialHousehold(legacyHousehold);
  if (rollout.required) {
    // Boot for local inventory and recovery, but hold every public route closed
    // before workload dispatch, legacy authentication or household reads.
    app.use((_req, res, next) => rollout.available() ? next()
      : res.status(503).json({ code: 'access_surface_unavailable' }));
  }
  const browserCutover = scopedHouseholds.length ? createBrowserCutover({
    dataService, householdExists: id => configService.householdExists(id),
    rollout, configuredMode: () => 'observe', logger: rootLogger.child({ module: 'access-cutover' }),
  }) : null;
  let operatorAuthority;
  const startRuntime = registerRuntimeStart ?? (start => start());
  const selectedContracts = typeof contractRegistry === 'function'
    ? contractRegistry({ configService, dataService, scopedHouseholds }) : contractRegistry;
  const ownerOfDevice = deviceId => configService.getDeviceConfig?.(deviceId)?.owner ?? null;
  const pairings = storedPairings({ dataService, householdIds: () => [configService.getDefaultHouseholdId()], logger: rootLogger });
  const scopedAuthRuntime = scopedHouseholds.length ? createScopedAuthRuntime({
    browserCutover, contractRegistry: selectedContracts, deferContractInstall: Boolean(registerRuntimeStart),
    clock: installationClock.epoch,
    operator: operatorEnrollment ? { consumeBootstrap: (...args) => operatorAuthority.consumeBootstrap(...args) } : null,
    configService, dataService, enabledHouseholds: scopedHouseholds, logger: rootLogger.child({ module: 'access' }),
    deviceLost: deviceId => deviceTrustModule.isLost(deviceId),
    deviceOwner: ownerOfDevice, pairingHolds: pairings.holds,
    // Asked at each decision, long after device trust below is built.
    deviceUnlocks: ({ deviceId, username }) => configService.getDeviceConfig?.(deviceId)?.owner === username
      && deviceTrustModule.hasActiveKey(deviceId, 'unlock'),
  }) : null;

  if (scopedAuthRuntime) registerHttpPolicy?.({
    runtime: scopedAuthRuntime, primary: configService.getDefaultHouseholdId(), enforce: rollout.required,
  });
  const domainConfig = dataService.system.read('config/domains') || {};
  const mediaOwner = configService.getDefaultHouseholdId();
  let playbackPolicy;
  const socketAccess = createScopedSocketAccess({
    scopedAuth: scopedAuthRuntime, domainConfig, requireIsolation: rollout.required, 
    live: createLiveSwitch({ ids: configService.getAllHouseholdIds(), dataService, logger: rootLogger.child({ module: 'access' }) }),
    media: {
      ownerId: mediaOwner,
      authorizePlayback: input => playbackPolicy().authorizePlayback(input),
      execute: (command, checkQueue) => createMediaQueueCommands({
        queues: mediaServices.mediaQueueService, createQueueId: crypto.randomUUID,
        authorizeCommand: () => ({ checkQueue }),
        publications: { changed: payload => eventBus.broadcastScoped({
          householdId: mediaOwner, topic: 'media:queue', payload,
          action: 'media.queue', projectionId: 'media.queue.live',
          resource: { householdId: mediaOwner, type: 'media', id: '/queue' },
        }) },
      }).execute(command),
    },
  });
  const liveEnforced = () => Boolean(socketAccess) && socketAccess.enforced?.() !== false;
  if (operatorEnrollment && scopedAuthRuntime) {
    const cutover = createOperatorCutover({
      configService, dataService, scopedAuth: scopedAuthRuntime, inventoryOptions: operatorEnrollment.inventoryOptions,
      mountedOperations: () => {
        const report = operatorEnrollment.inspectSurfaces?.();
        return report?.opaque?.length === 0 ? report.mounted : null;
      },
      surfaceReady: (_id, surface) => ['admin', 'finance-household'].includes(surface),
    });
    operatorAuthority = createInstalledOperator({
      options: {
        ...operatorEnrollment,
        ...(operatorEnrollment.captureCatalogs && { inspectSurfaces: async () => ({
          ...operatorEnrollment.inspectSurfaces(), ...await operatorEnrollment.captureCatalogs(),
        }) }),
        checkCliDispatch: request => checkCliDispatch({
          dispatch: jobDispatch, catalog: scopedAuthRuntime.catalog, householdId: configService.getDefaultHouseholdId(),
          dataRoot: configService.getDataDir(), ready: () => rollout.available(),
        }, request),
        primaryHousehold: () => configService.getDefaultHouseholdId(),
        sendRecoveryAlert: username => notificationStack.notificationService.send({
          title: 'Dayside emergency recovery',
          body: 'An operator used emergency recovery. Review administrator access now.',
          category: 'household_alert', urgency: 'normal', metadata: { username },
        }),
      }, dataService, scopedAuth: scopedAuthRuntime, cutover,
    });
    registerOperatorAuthority(operatorAuthority, scopedAuthRuntime.catalog);
  }

  // 0. Request logging, ahead of the auth pipeline on purpose: a request the
  // permission gate rejects is still a request, and a 403 storm is a signal we
  // would rather see than not. Until now nothing logged HTTP traffic globally
  // — the one router that mounted this middleware hooked res.json, which both
  // hot paths of the 2026-08-16 storm (a redirect and a pipe) bypass entirely.
  // Successful responses are budgeted; failures always go out. Never bodies.
  app.use('/api/v1', markHttpMiddleware(requestLoggerMiddleware()));

  // Auth middleware pipeline — runs on all /api/v1/* requests
  // 0b. deviceResolver stamps req.deviceId / req.deviceIdSource. Mounted beside
  //     householdResolver because it answers the sibling question: that one says
  //     WHICH HOUSEHOLD, this one says WHICH MACHINE. The request logger above
  //     reads both at res 'finish', which is after this has run.
  const deviceScreens = new DeviceScreens({ list: () => configService.getDevicesWithScreens() });
  const activityRollout = loadDeviceActivityRollout({configService,dataService,logger:rootLogger});
  const canonicalActivityDevice = activityDeviceResolver({configService,dataService,logger:rootLogger});
  app.use('/api/v1', markHttpMiddleware(deviceResolver()), markHttpMiddleware((req,_res,next) => {
    req.activityRollout = activityRollout;
    req.canonicalActivityDevice = canonicalActivityDevice;
    // False in the off and warn access modes: a router with rules of its own must not
    // refuse what today's checks let in (__docs/reference/iam/warning-mode.md).
    req.accessEnforced = Boolean(rollout.required);
    // Scoped sign-in has its own gate. Preserve the existing household
    // projection until enforcement. Pair-ahead supplies its own reader below.
    if (scopedAuthRuntime && !req.accessEnforced) req.rewardReader = () => ({ home: true });
    next();
  }));

  // 1. householdResolver sets req.householdId from Host header
  const householdContext = new HouseholdContextService({
    defaultHouseholdId: () => configService.getDefaultHouseholdId(),
    householdExists: (id) => configService.householdExists(id),
    getHousehold: (id) => ({
      id,
      users: configService.getHouseholdUsers(id),
      timezone: configService.getHouseholdTimezone(id),
    }),
    getTimezone: (id) => configService.getHouseholdTimezone(id),
    listHouseholdIds: () => configService.getAllHouseholdIds(),
  });
  app.use('/api/v1', markHttpMiddleware(householdResolver({
    domainConfig,
    householdContext,
    resolveHousehold,
    configuredHouseholds: configService.getAllHouseholdIds(),
    enrolled: scopedAuthRuntime?.registry.enrolled ?? (() => dataService.system.readStrictEntry('auth/home-registry').found),
    observe: accessObservation?.recordResolution,
  })));

  const workloads = scopedAuthRuntime && createWorkloads({
    runtime: scopedAuthRuntime, dataService, householdIds: () => scopedHouseholds, sealWith: grantSecret,
    logger: rootLogger.child({ module: 'workloads' }),
  });
  const gateways = defaultGateways();
  const isDeclaredScreen = (id, hid) => {
    const device = configService.getDeviceConfig(id, hid ?? null);
    return Boolean(device && (device.content_control || device.fleet === true));
  };
  const pairAhead = scopedAuthRuntime || rollout.required ? null : createPairAhead({
    fromHome: req => arrivesFromHome(req, { gateways }), isDeclaredScreen,
    dataService, householdId: configService.getDefaultHouseholdId(), clock: installationClock.epoch,
    roles: authConfig?.roles, sealWith: grantSecret, logger: rootLogger.child({ module: 'workloads' }),
  });
  // What paired screens say about themselves, and what they are told to do.
  const deviceReports = new DeviceReportService({ scheduler: new NodeApplicationScheduler(), logger: rootLogger.child({ module: 'device-reports' }) });
  // Which of two screens in a room is in charge. Built once the devices are; asked for only when a screen calls.
  let pairService = null;
  let switchableDevices = null;
  let switchStatus = null;
  const screenPairs = { answer: id => pairService?.answer(id), displays: id => pairService?.displays(id) ?? [],
    screens: id => pairService?.screens(id) ?? [], view: id => pairService?.view(id), heldBy: id => pairService?.heldBy(id) ?? null };
  // The screens a remote can switch on and off. The devices are built further down; until then every state is unknown.
  const screenSwitches = new ScreenSwitches({
    recordOf: id => configService.getHouseholdDevices()?.devices?.[id] ?? null,
    screensOf: id => deviceScreens.list().find(({ deviceId }) => deviceId === id)?.screens ?? [],
    deviceOf: id => switchableDevices?.get(id) ?? null, onChange: id => switchStatus?.statusChanged(id),
    clock: { now: () => Date.now() }, logger: rootLogger.child({ module: 'screen-switches' }),
  });
  const screenGrants = new ScreenGrantService({ householdId: configService.getDefaultHouseholdId(),
    clock: installationClock, answer: screenPairs.answer, logger: rootLogger.child({ module: 'screen-grant' }) });
  const jobDispatch = createJobDispatch({
    registry: workloads, householdId: configService.getDefaultHouseholdId(), runtime: scopedAuthRuntime,
    bindings: configService.getSystemAuth('dayside', 'jobs'), legacyHousehold,
    resolveScope: input => {
      const scope = scopedAuthRuntime.resolveScope(input);
      const member = scopedAuthRuntime.directory.member(scope.ownerId, scope.personId);
      if (!member?.active || member.storageKey !== scope.personId ||
          configService.getDefaultHouseholdId() !== scope.ownerId) return null;
      return scope;
    },
  });
  const hardwareNames = createHardwareNames({ reports: deviceReports, dataService, logger: rootLogger.child({ module: 'hardware-names' }) });
  const hardwareManifests = createHardwareManifests({ names: hardwareNames, dataService, logger: rootLogger.child({ module: 'hardware-manifests' }) });
  const devicePackages = createDevicePackages({ folder: path.join(tmpdir(), 'dayside-device-packages') });
  const stationOptions = createStationOptions({ reports: deviceReports, packages: devicePackages, names: hardwareNames, manifests: hardwareManifests, pairs: screenPairs, screens: deviceScreens,
    recoveryRoles: authConfig?.hardwareRecoveryRoles, logger: rootLogger.child({ module: 'station-hardware' }) });
  if (workloads) {
    app.post('/api/v1/device/:deviceId/offline-binding', phoneOfflineBinding(workloads, {
      leaseDays: deviceId => configService.getDeviceConfig?.(deviceId)?.offline_lease_days,
    }));
    scopedAuthRuntime.catalog.registerAction({ id: 'media.offline-progress', scope: 'household',
      surfaces: ['service'], callerKinds: ['device'], proof: ['device'] });
    app.post('/api/v1/device/:deviceId/offline-progress', phoneProgress({
      registry: workloads, householdId: mediaOwner,
      runAuthorized: scopedAuthRuntime.accessService.runAuthorized.bind(scopedAuthRuntime.accessService),
      record: body => contentServices.recordPlaybackProgress.execute(body),
    }));
    app.use('/api/v1/device/station', stationIngress(), stationRouter(workloads, stationOptions));
    app.use('/api/v1', markHttpMiddleware(workloadResolver(workloads, workloadScope)), markHttpMiddleware(installedDispatch({
      runtime: scopedAuthRuntime, dataService, householdId: configService.getDefaultHouseholdId(),
    })));
  } else if (pairAhead) {
    app.use('/api/v1/device/station', stationIngress({ enforce: false, logger: rootLogger.child({ module: 'workloads' }) }), stationRouter(pairAhead.registry, stationOptions));
    app.use('/api/v1/device', pairAhead.activities());
  }

  // 2. networkTrustResolver assigns household roles for LAN requests
  app.use('/api/v1', markHttpMiddleware(networkTrustResolver({
    requireIsolation: rollout.required, householdRoles: authConfig?.household_roles || {}, scopedSessions: scopedAuthRuntime?.tokenOptions,
  })));

  // 3. tokenResolver parses JWT, merges roles
  const { DataServiceAuthSessionStore } = await import('#adapters/auth/DataServiceAuthSessionStore.mjs');
  const authSessionStore = scopedAuthRuntime?.sessionStore ?? new DataServiceAuthSessionStore({
    dataService, logger: rootLogger.child({ module: 'auth-sessions' }), deviceLost: deviceId => deviceTrustModule.isLost(deviceId),
    deviceOwner: ownerOfDevice, pairingHolds: pairings.holds,
  });
  const resolveToken = tokenResolver({
    jwtSecret, jwtConfig, sessionStore: authSessionStore, scopedSessions: scopedAuthRuntime?.tokenOptions,
  });
  app.use('/api/v1', markHttpMiddleware(resolveToken));
  // Who a socket's headers are signed in as, asked anew each time: an ended session answers nobody.
  const signedIn = headers => {
    const req = { headers, householdId: configService.getDefaultHouseholdId(), householdBinding: { mapped: true, ingressKind: 'browser' } };
    resolveToken(req, null, () => {});
    return req.user ?? null;
  };
  app.use('/api/v1', markHttpMiddleware(statedPerson({
    headOfHousehold: () => configService.getHeadOfHousehold(), logger: rootLogger.child({ module: 'auth' }),
  })));
  app.use('/api/v1', markHttpMiddleware(restrictedInstructionSession));

  // Who is at home is said once, by the access layer. Every check after this asks it.
  if (pairAhead) app.use('/api/v1', pairAhead.home());
  const fromHome = pairAhead ? req => req.openAtHome === true : req => arrivesFromHome(req, { gateways });

  // Health data is nobody's from outside without a sign-in, whatever the access
  // rules are set to. Where they are enforced, personalAccess decides instead.
  app.use('/api/v1', markHttpMiddleware(outsideDoor({
    apps: OUTSIDE_DOOR_APPS, roles: authConfig?.roles || {}, fromHome,
    skip: req => Boolean(scopedAuthRuntime?.routes.enabledFor(req)),
    logger: rootLogger.child({ module: 'outsideDoor' }),
  })));

  // Screens never sign in. A declared screen (devices.yml, the Fleet rule
  // `content_control || fleet === true`) sending its fleet device id over the house
  // network gets req.screen, never req.user. Only routes that opt in accept it:
  // screenOrUserViewerFor (__docs/reference/content/participant-launch.md) and
  // liveBrowserAccess's screen_reads (__docs/reference/iam/browser-policy.md).
  const identifyScreen = screenIdentityResolver({
    scoped: req => scopedAuthRuntime?.routes.enabledFor(req),
    isDeclaredScreen,
    logger: rootLogger.child({ module: 'auth' }),
    observe: accessObservation?.recordStation,
  });

  const activity = createAccessActivity({ householdId: configService.getDefaultHouseholdId(), clock: installationClock.epoch });
  // Instruct's checks while the household has no scoped sign-in.
  let householdInstruct = null;
  if (scopedAuthRuntime) {
    const { catalog, accessService, delegation, routes } = scopedAuthRuntime;
    for (const id of ['media.play', 'media.queue', 'media.history', 'media.progress']) {
      if (!catalog.action(id)) catalog.registerAction({
        id, scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'],
      });
    }
    playbackPolicy = req => createPlaybackAudiencePolicy({
        ownerId: mediaOwner,
        runAuthorized: accessService.runAuthorized.bind(accessService),
        participationFor: delegation.participationFor.bind(delegation),
        current: identity => identity.stationId ? req.currentMediaStation() :
          identity.serviceId ? currentService(req) :
          routes.isCurrent(identity) && !!authSessionStore.resolve({
            householdId: identity.householdId, accountId: identity.actor.id, sid: identity.session.id,
          }),
        evaluator: {
          async check(input) {
            const { resource, audience, action } = input;
            const requirements = playbackRuleFor(
              dataService.household.readStrictEntry('auth/media', mediaOwner).value, input)?.requirements;
            if (!requirements) return null;
            if (!requirements.length) return { effect: 'allow' };
            return accessService.domains['state-gates']?.check({
              action, resource: { ...resource, householdId: mediaOwner },
              ctx: { gateContext: { dependentId: audience, hostId: mediaOwner, requirements } },
            });
          },
        },
      });
    app.use('/api/v1', markHttpMiddleware((req, res, next) => {
      if (!routes.enabledFor(req)) return next();
      const policy = playbackPolicy(req);
      req.authorizePlayback = (itemId, operation) => {
        const stationId = req.currentMediaStation && req.screen.id;
        const serviceId = serviceOf(req);
        const actor = stationId ? { stationId, householdId: req.householdId }
          : serviceId ? { serviceId, householdId: req.householdId }
            : { ...req.authIdentity, surface: 'browser' };
        if (actor.householdId !== req.householdId || (!stationId && !serviceId && !actor.session)) return { ok: false };
        const audience = stationId ? 'station:' + stationId : serviceId ? 'service:' + serviceId : actor.membership?.personId;
        return policy.authorizePlayback({ actor, itemId, operation, audience });
      };
      next();
    }));
    app.use('/api/v1', serviceAccess({ backgroundService: backgroundServicePolicy, activity,
      registry: workloads, scopedAuth: scopedAuthRuntime, installationHousehold: configService.getDefaultHouseholdId(),
      facts: serviceFacts({ configService }), appRoutes: authConfig?.app_routes,
    }));
    app.use('/api/v1', roomAccess({ sharedScreen: sharedScreenPolicy,
      activitySeats: createRoomActivities({ runtime: scopedAuthRuntime, dataService, dataDir: configService.getDataDir(), clock: installationClock.epoch }),
      registry: workloads, scopedAuth: scopedAuthRuntime,
      installationHousehold: configService.getDefaultHouseholdId(), appRoutes: authConfig?.app_routes,
    }));
    app.use('/api/v1', sensitiveBrowserAccess({
      watchBrowserEntry: accessObservation?.watchBrowserEntry,
      installationHousehold: configService.getDefaultHouseholdId(),
      scopedAuth: scopedAuthRuntime, browserCutover, appRoutes: authConfig?.app_routes,
      sessionCurrent: ({ householdId, actor, session }) => Boolean(authSessionStore.resolve({
        householdId, accountId: actor.id, sid: session.id,
      })),
    }));
    app.use('/api/v1', markHttpMiddleware(identifyScreen));
  } else {
    // Before the policy: it may grant a named screen one read (devices.yml screen_reads).
    app.use('/api/v1', markHttpMiddleware(identifyScreen));
    const logger = rootLogger.child({ module: 'live-browser-access' });
    const policy = createLiveBrowserPolicy({ dataService, configService, sessionStore: authSessionStore, logger, clock: installationClock.epoch });
    householdInstruct = createHouseholdInstruct({ policy, clock: installationClock.epoch, logger,
      householdId: configService.getDefaultHouseholdId(), tokenOptions: { jwtSecret, jwtConfig, sessionStore: authSessionStore },
      homeSocket: pairAhead?.homeSocket ?? (req => arrivesFromHome(req, { gateways })) });
    app.use('/api/v1', liveBrowserAccess({
      watchBrowserEntry: accessObservation?.watchBrowserEntry,
      policy, instruct: true,
      appRoutes: authConfig?.app_routes, logger, fromHome,
      screenMayRead: (id, householdId, grant) => {
        const reads = configService.getDeviceConfig(id, householdId)?.screen_reads;
        return Array.isArray(reads) && reads.includes(grant);
      },
    }));
  }

  // 4. permissionGate enforces role-based access (auth endpoints are exempt — they're unrestricted in app_routes)
  app.use('/api/v1', markHttpMiddleware(permissionGate({
    requireAdmission: rollout.required,
    inheritedAdmission: (req, res, next) => scopedAuthRuntime?.inheritedAdmission
      ? scopedAuthRuntime.inheritedAdmission(req, res, next) : res.sendStatus(503),
    roles: authConfig?.roles || {},
    appRoutes: authConfig?.app_routes || {},
    // Routes whose router checks a phone's own device credential (the location
    // ingest): a phone outside the house network reaches that check.
    deviceRoutes: [...(authConfig?.device_routes || []), 'POST device/*/otp/enroll', 'POST device/*/tablet-escape'],
    logger: rootLogger.child({ module: 'permissionGate' })
  })));

  // 5. featureGate refuses calls for an app this household has switched off
  const features = createFeatures({ configService, logger: rootLogger.child({ module: 'features' }) });
  app.use('/api/v1', markHttpMiddleware(featureGate({ features })));

  // 6. The caller's content limits: which items a permitted call may name or return.
  if (scopedAuthRuntime) app.use('/api/v1', markHttpMiddleware(contentAccessMiddleware({
    readPolicy: household => scopedAuthRuntime.policies.readForDecision(household),
    enabledFor: req => scopedAuthRuntime.routes.enabledFor(req), catalog: scopedAuthRuntime.catalog,
    itemFor: (source, id) => contentRegistry.get(source)?.getItem(`${source}:${id}`),
    films: {
      permits: async (key, access) => (await contentRegistry.get('plex')?.permittedContent([{ id: `plex:${key}` }], access))?.length > 0,
      itemForPart: id => contentRegistry.get('plex')?.itemIdForPart?.(id)?.slice('plex:'.length) ?? null,
    },
  })));

  // ==========================================================================
  // Initialize Integration System (Config-Driven Adapter Loading)
  // ==========================================================================

  // Discover available adapters and prepare for config-driven loading
  // This replaces hardcoded adapter imports with manifest-based discovery
  let integrationSystem = null;
  let householdAdapters = null;
  const defaultHouseholdId = configService.getDefaultHouseholdId() || 'default';

  // Durable per-call AI spend trail (tokens, model, cost) — the log store only
  // keeps 7 days, so every AI adapter also appends to a monthly file here.
  const { createAiUsageLedger } = await import('#adapters/ai/AiUsageLedger.mjs');
  const aiUsageLedger = createAiUsageLedger({
    dir: path.join(configService.getDataDir(), 'system', 'history', 'ai-usage'),
    // Per-writer files: the data tree is Dropbox-synced, and prod + a dev
    // machine appending to one file is the backend.log conflict loop again.
    source: process.env.DAYSIDE_ENV || 'docker',
    logger: rootLogger.child({ module: 'ai-usage-ledger' }),
  });
  // Agent (Mastra) turns price themselves and append to the same ledger; every
  // MastraAdapter the composition builds receives this as `usageRecorder`.
  const { createAgentUsageRecorder } = await import('#composition/agentUsageRecorder.mjs');
  const agentUsageRecorder = createAgentUsageRecorder({
    ledger: aiUsageLedger,
    logger: rootLogger.child({ module: 'agent-usage' }),
  });

  // Structured wire layer: every AI adapter is wrapped once where it is built,
  // so all consumers (and every scoped view) get it without knowing. Inert
  // unless integrations.yml sets ai[].wire.mode. See ai-structured-wire-layer.md.
  const { StructuredWireLayer } = await import('#adapters/ai/StructuredWireLayer.mjs');
  const { readAiWireConfig } = await import('#composition/aiWireConfig.mjs');
  const aiWire = readAiWireConfig(configService.getIntegrationsConfig?.(defaultHouseholdId));
  const aiWireLogger = rootLogger.child({ module: 'ai-wire' });
  const wrapAiWire = (adapter, logger = aiWireLogger) => (adapter ? new StructuredWireLayer(adapter, { ...aiWire, logger }) : adapter);
  rootLogger.info('ai.wire.config', aiWire);

  try {
    integrationSystem = await initializeIntegrations({
      configService,
      logger: rootLogger.child({ module: 'integrations' })
    });

    // Load adapters for the default household
    householdAdapters = await loadHouseholdIntegrations({
      householdId: defaultHouseholdId,
      httpClient: axios,
      logger: rootLogger.child({ module: 'integrations' }),
      aiUsageLedger,
      decorateAdapter: (capability, adapter) => (capability === 'ai' ? wrapAiWire(adapter) : adapter)
    });

    rootLogger.info('integrations.loaded', {
      householdId: defaultHouseholdId,
      capabilities: householdAdapters?.providers ?
        ['media', 'ai', 'home_automation', 'messaging', 'finance'].filter(c => householdAdapters.has(c)) :
        []
    });
  } catch (err) {
    // Integration system is optional - fall back to hardcoded adapters
    rootLogger.warn('integrations.fallback', {
      reason: err.message,
      message: 'Falling back to hardcoded adapter initialization'
    });
  }

  // ==========================================================================
  // Shared AI Gateway (single OpenAI adapter for all consumers)
  // ==========================================================================

  const openaiApiKey = configService.getSecret('OPENAI_API_KEY') || '';

  // Create shared AI adapter (used by all bots, voice transcription, harvesters)
  // Prefer config-driven adapter from integration system, fall back to hardcoded creation
  // Note: .get() returns NoOp adapter if not configured, so check .has() first
  let sharedAiGateway = householdAdapters?.has?.('ai') ? householdAdapters.get('ai') : null;
  if (!sharedAiGateway && openaiApiKey) {
    const { OpenAIAdapter } = await import('#adapters/ai/OpenAIAdapter.mjs');
    sharedAiGateway = wrapAiWire(new OpenAIAdapter({ apiKey: openaiApiKey }, { httpClient: axios, logger: rootLogger.child({ module: 'shared-ai' }), aiUsageLedger }));
    rootLogger.debug('ai.adapter.fallback', { reason: 'Using hardcoded OpenAI adapter creation' });
  }

  // Typed-decision model (IDecisionGateway, TypeSafe Jev). Config-driven when
  // integrations.yml declares `decision`; otherwise the system `jev` credential.
  let decisionGateway = householdAdapters?.has?.('decision') ? householdAdapters.get('decision') : null;
  const jevApiKey = configService.getSystemAuth?.('jev', 'api_key');
  if (!decisionGateway && jevApiKey) {
    const { JevAdapter } = await import('#adapters/ai/JevAdapter.mjs');
    decisionGateway = new JevAdapter({ apiKey: jevApiKey }, { httpClient: axios, logger: rootLogger.child({ module: 'jev' }), aiUsageLedger });
  }
  rootLogger.info('decision.gateway', { configured: !!decisionGateway });

  // ==========================================================================
  // Initialize Services
  // ==========================================================================

  const dataBasePath = configService.getDataDir();
  const mediaBasePath = configService.getMediaDir();
  const householdId = configService.getDefaultHouseholdId() || 'default';
  const householdDir = dataService.household.resolveDir('', householdId);

  // DevProxy for forwarding webhooks to local dev machine
  const devHost = configService.get('LOCAL_DEV_HOST') || configService.getSecret('LOCAL_DEV_HOST');
  const dataDir = configService.getDataDir();
  const devProxy = createDevProxy({
    // Forwarding precedes each webhook handler's provider-specific checks and
    // has no scoped dispatch authority. Disable it for the whole installation.
    allowForwarding: !scopedAuthRuntime && !rollout.required,
    logger: rootLogger,
    forwarder: new DevRequestForwarder({ dataDir, devHost, logger: rootLogger.child({ module: 'dev-proxy' }) }),
  });

  // UserResolver for platform identity -> system username mapping
  const userResolver = new UserResolver(configService, {
    logger: rootLogger.child({ module: 'user-resolver' })
  });

  // Domain identity service (replaces UserResolver for identity resolution)
  const userIdentityService = new UserIdentityService(
    configService.getIdentityMappings()
  );

  // EventBus (WebSocket)
  const eventBus = await createEventBus({
    socketAccess,
    httpServer: server,
    path: '/ws',
    logger: rootLogger,
    observeUpgrade: accessObservation?.record,
    refuseUpgrade: demo?.refusesSocket,
    // Same allow-list as the HTTP cross-site guard: pages from other sites
    // may not open the bus. __docs/reference/core/network-exposure.md.
    allowedOrigins,
  });

  registerRuntimeSurfaceInventory?.('ws', () => eventBus.surfaceInventory());

  // DoNow's household-level composition module isn't constructed until well
  // after this point (it needs `wakeAndLoadService`/home-automation/playback-
  // hub seams that don't exist yet) — but the WS message handler just below,
  // which taps `ingestFrontendLogs` for `FitnessPresenceTracker` (Task 7's
  // documented one-line hook), is registered here and only ever RUNS at
  // request time, long after boot completes. Declared here, assigned once
  // `createDonow` resolves further down — the closure below reads the
  // current value at call time, never a snapshot from registration time.
  let donowModule = null;
  let callLeaseService = null;

  // The one production client-ingress path (subscription/message authorizers,
  // the inline message router, the BT + kiosk-launch relays, and the playback-
  // state relay) — shared with the acceptance fixture via
  // __backend/src/5_composition/modules/clientIngress.mjs so fixture success
  // proves production. See ClientIngressService for the routing policy.
  const launchOrders = new LaunchOrders({ newId: () => crypto.randomUUID(), clock: installationClock.epoch });
  registerClientIngress({
    eventBus,
    launchOrders,
    signedIn,
    deviceScreens,
    getCallLeaseService: () => callLeaseService,
    frontendLogIngestion: { ingest: ingestFrontendLogs },
    getFitnessPresence: () => donowModule?.presence?.fitness,
    logger: rootLogger,
  });

  // The phone app has no socket: its commands wait in an inbox it long-polls, and
  // what it reports over HTTP reaches the bus as if sent on one (device-state for the
  // fleet and the picker, device-ack for the dispatch). Only devices whose
  // content_control.provider is phone-inbox are served.
  const householdAuthReader = new YamlHouseholdAuthReader({ configService });
  // Asked at request time, once the device trust module below is there.
  const isLostDevice = deviceId => deviceTrustModule.isLost(deviceId);
  // The one check that a request carries a device's own token, for every route that takes it.
  const ownDeviceTokenCheck = module => createDeviceTokenCheck({
    isLost: isLostDevice,
    tokenFor: createHouseholdTokenLookup({
      configService,
      readFresh: (ref) => householdAuthReader.read(ref),
      authRefFor: (deviceId) => configService.getDeviceConfig?.(deviceId)?.content_control?.auth_ref,
    }),
    logger: rootLogger.child?.({ module }) ?? rootLogger,
  });
  getPhoneInboxService({ logger: rootLogger.child?.({ module: 'phone-inbox' }) ?? rootLogger }).connect({
    serves: (deviceId) => configService.getDeviceConfig?.(deviceId)?.content_control?.provider === 'phone-inbox',
    publish: (message) => eventBus.publishAsClient?.(`phone-inbox:${message.deviceId}`, message),
    // A poll, ack or keep report speaks for the phone with its own token (the one its
    // build holds: household auth `dayside-android`, or content_control.auth_ref). On a
    // miss (at most once a minute per device) the token is asked for again: an entry
    // served from Infisical is refreshed there (at most once per 30 s, in the
    // background, so a later request sees it: the phone waits 5 min after a 401, so up
    // to five minutes after a rotation); one served from a file provider (plain or
    // encrypted) is re-read from its file at once (at most once per 30 s per file).
    // Either way a rotated token needs no restart. A request with
    // NO token is let in while content_control.allow_unauthenticated is not false
    // (default true: the transition to phone builds that send one; logged). A token
    // that is present and wrong: 401.
    authorize: ownDeviceTokenCheck('phone-inbox'),
    allowUnauthenticated: (deviceId) => !isLostDevice(deviceId) && configService.getDeviceConfig?.(deviceId)?.content_control?.allow_unauthenticated !== false,
    // "Keep on this phone" commands, installs and what the phone says it keeps
    // survive a restart. An unreadable file leaves the inbox read-only, never empty.
    store: new YamlPhoneInboxStore({ resolvePath: (rel) => dataService.household.resolvePath(rel) }),
  });

  // DeviceLivenessService — caches last-known device-state snapshots and
  // synthesizes `offline` broadcasts when heartbeats stop. Also wires
  // itself into the event bus so new subscribers get a replayed snapshot.
  const devicePresenceGateway = new EventBusDeviceTransportGateway({ eventBus, screens: deviceScreens });
  const { livenessService: deviceLivenessService } = createDeviceLivenessService({
    activityRollout,
    deviceScreens,
    screensFor: id => screenPairs.screens(id),
    switchesFor: id => screenSwitches.list(id),
    canonicalize:canonicalActivityDevice,
    configService, eventBus,
    presenceGateway: devicePresenceGateway,
    logger: rootLogger.child({ module: 'device-liveness' })
  });

  // DeviceStartStatusService — folds WakeAndLoad's homeline:<id> step stream
  // into one start status per screen on device-start:<id>, replayed to new
  // subscribers, so every house view sees start progress / last failure.
  const { startStatusService: deviceStartStatusService } = createDeviceStartStatusService({
    activityService: deviceLivenessService.activityService,
    eventBus,
    logger: rootLogger.child({ module: 'device-start-status' }),
  });

  // HubFleetBridge — translates playback-hub:status lane snapshots into
  // device-state:speaker-<lane> broadcasts so Bluetooth speaker lanes appear
  // live in the /media Devices (fleet) view. After liveness so the cache is
  // already subscribed to device-state:*.
  createHubFleetBridge({
    activityService: deviceLivenessService.activityService,
    eventBus,
    logger: rootLogger.child({ module: 'hub-fleet-bridge' })
  });

  // SessionControlService — HTTP→WS command bridge for remote transport /
  // queue / config control of screen devices (Fleet "Remote" in /media).
  // Without this every /device/:id/session/* endpoint 501s.
  const sessionControlService = new SessionControlService({
    transportGateway: devicePresenceGateway,
    livenessService: deviceLivenessService,
    logger: rootLogger.child({ module: 'session-control' })
  });

  // Food-scale relay — ingests the ESP32 BLE-scale bridge's weight/button
  // stream (source: 'food-scale-relay') and re-broadcasts on the `food-scale`
  // topic; a decoupled subscriber persists settled measurements + button
  // presses to history/hardware/food-scale/. See __platforms/esp32/targets/kitchen-relay.
  // Relay history roots are resolved HERE, in the composition root, and handed
  // down absolute. The relays used to each carry their own
  // `household/<domain>/log` literal and join it onto dataDir, which put
  // storage layout in the application layer. `persistence.dir` (a
  // data-relative override in the domain's config file) is honoured the same
  // way it always was — the resolution just happens at the wiring seam now.
  const relayHistoryRoot = (cfg, domainPath) => {
    const override = cfg?.persistence?.dir;
    return override
      ? path.join(dataDir, ...String(override).replace(/^\/+/, '').split('/'))
      : configService.getHouseholdPath(domainPath, householdId);
  };
  // D5: relays never touch fs. Each gets an append-only day-log store rooted
  // where its history lives — five private read-modify-write copies replaced
  // by one adapter.
  const relayDayLog = (cfg, domainPath, eventPrefix) => new YamlDayLogDatastore({
    root: relayHistoryRoot(cfg, domainPath),
    timezone: configService.getHouseholdTimezone?.(householdId),
    eventPrefix,
    logger: rootLogger.child({ module: eventPrefix }),
  });

  const acceptsRelay = createRelayInputPolicy(configService);
  const scalesConfig = readRelayInputConfig(configService, householdId, 'scales');
  if (acceptsRelay(scalesConfig)) createFoodScaleRelay({
    relayGateway: new FoodScaleFirmwareGateway({
      eventBus,
      config: scalesConfig,
      timezone: configService.getHouseholdTimezone?.(householdId),
    }),
    dayLog: relayDayLog(scalesConfig, 'nutrition/log', 'food_scale'),
    logger: rootLogger.child({ module: 'food-scale-relay' }),
  });

  // Pressure-mat relay — ingests the TrampleTek Blue's analog voltage,
  // derived occupancy, and press/release events. Voltage is deliberately kept
  // as voltage: the textile response is nonlinear and is not a calibrated
  // scale. See __platforms/esp32/targets/pressure-mat-relay.
  const pressureMatConfig = readRelayInputConfig(configService, householdId, 'pressure-mats');
  const pressureMatAdapter = new PressureMatAdapter({
    eventBus,
    config: acceptsRelay(pressureMatConfig) ? pressureMatConfig : {},
    logger: rootLogger.child({ module: 'pressure-mat-relay' }),
  });
  if (acceptsRelay(pressureMatConfig)) createPressureMatRelay({
    pressureMatGateway: pressureMatAdapter.start(),
    dayLog: relayDayLog(pressureMatConfig, 'hardware/pressure-mats/log', 'pressure_mat'),
    timezone: configService.getHouseholdTimezone?.(householdId),
    logger: rootLogger.child({ module: 'pressure-mat-relay' }),
  });

  // OMR relay — ingests the ESP32 bubble-sheet relay's decoded card records
  // (source: 'omr-relay') off a Chatsworth OMR-1100 and re-broadcasts on the
  // `omr` topic; a decoupled subscriber persists completed reads to
  // history/omr/<reader-id>/. The relay reports WHICH POSITIONS WERE MARKED and
  // nothing more — scoring is the consuming app's job, since the mapping from
  // columns to answers is form-specific. See __platforms/esp32/targets/omr-relay.
  const omrReadersConfig = readRelayInputConfig(configService, householdId, 'omr-readers');
  if (acceptsRelay(omrReadersConfig)) createOmrRelay({
    relayGateway: new OmrFirmwareGateway({
      eventBus,
      config: omrReadersConfig,
      timezone: configService.getHouseholdTimezone?.(householdId),
    }),
    dayLog: relayDayLog(omrReadersConfig, 'hardware/omr/log', 'omr'),
    logger: rootLogger.child({ module: 'omr-relay' }),
  });

  // OMR reader liveness — a DIFFERENT failure mode than relayWatchdog's
  // silence check: on 2026-08-25 a reader flapped, and on some reconnects
  // the backend held a live socket for it that never subscribed to its own
  // topic. The reader believed it was online; a scan produced no backend
  // event at all. relayWatchdog can't catch this (a connected-but-mute
  // socket looks identical to a quiet one); this is a short-grace-period
  // check on the connect->subscribe handshake instead, so it fires within
  // seconds rather than hours and never pages for ordinary term-time quiet.
  const omrReaderLiveness = createOmrReaderLiveness({
    eventBus,
    logger: rootLogger.child({ module: 'omr-reader-liveness' }),
  });
  const omrReaderLivenessTimer = setInterval(() => omrReaderLiveness.check(), 2000);
  omrReaderLivenessTimer.unref?.();

  // Quiz-sheet decoder — the form-specific consumer of those scans. Subscribes
  // to the same topic and double-processes each card: the relay keeps the raw
  // byte-faithful manifest, this writes the meaningful version (7-digit test ID
  // + answers for 50 questions) to household/apps/quizzes/<reader-id>/.
  await registerSchoolAssessmentIngress({ omrReadersConfig, dataDir, configService, householdId, EventBusEventInputSource, eventBus, relayHistoryRoot, rootLogger });

  // Automotive relay — ingests the in-car Freematics device's trip/snapshot
  // stream (source: 'obd-relay') whenever the car is on home WiFi and
  // re-broadcasts on the `automotive` topic; a decoupled persister writes
  // trips + snapshots to history/automotive/. See __platforms/esp32/targets/obd-relay.
  const vehiclesRelayConfig = readRelayInputConfig(configService, householdId, 'vehicles');
  if (acceptsRelay(vehiclesRelayConfig)) installAutomotiveRelay({ eventBus, vehiclesRelayConfig, configService, householdId, relayHistoryRoot, relayDayLog, rootLogger });

  // Content barcode input (now produced by the shared food-scale/content-barcode
  // ESP32, source: 'barcode-relay') is wired
  // later, once the trigger pipeline's triggerDispatchService exists, so BLE
  // scans flow through the same queue/play/open → TV-wake path the retired USB
  // scanner used. See the "Barcode ingress" block + the relay wiring next to
  // createTriggerApiRouter() below. (__platforms/esp32/targets/content-barcode-relay)

  // Fingerprint unlock service — binds the unlock broker to the live bus so
  // `fitness.unlock.request` broadcasts reach the garage client and inbound
  // `fitness.unlock.result` replies settle the pending request (Task 2.3).
  // Task 2.4's HTTP endpoint imports requestUnlock from this module.
  // The agenda migration guard is gone (Phase 10): shared files are written as they always were with no migration configured.
  const allowWrite=()=>{};
  const { fingerprintProfileWriter } = await createFitnessIdentityRuntime({ eventBus, YamlUserProfileDatastore, configService, assertIdentityWritable:allowWrite });

  // The event bus admin router (restart, broadcast, status) is mounted only at
  // /api/v1/admin/ws, behind the auth pipeline (see 4_api/v1/routers/admin).

  // Content domain
  // Get media library credentials (currently Plex, could be Jellyfin, etc.)
  const mediaLibConfig = configService.getServiceCredentials('plex', householdId);
  // Get Immich gallery credentials (household auth uses 'token', adapter expects 'apiKey')
  const immichHost = configService.resolveServiceUrl('immich');
  const immichAuth = configService.getHouseholdAuth('immich', householdId);
  const immichConfig = immichHost && immichAuth?.token ? { host: immichHost, apiKey: immichAuth.token } : null;
  // Additional Immich servers. Each name is a services.yml key and a household
  // auth file (`auth/<name>.yml`, `token:`), and becomes the content id prefix
  // and proxy route (`<name>:<asset>`, `/api/v1/proxy/<name>`). A server with no
  // URL or token is left out.
  const immichInstances = ['familyphotos'].flatMap((name) => {
    const host = configService.resolveServiceUrl(name);
    const token = configService.getHouseholdAuth(name, householdId)?.token;
    return host && token ? [{ name, host, apiKey: token }] : [];
  });

  // Get Audiobookshelf credentials (ebooks/audiobooks)
  const audiobookshelfHost = configService.resolveServiceUrl('audiobookshelf');
  const audiobookshelfAuth = configService.getHouseholdAuth('audiobookshelf', householdId);
  const audiobookshelfConfig = audiobookshelfHost && audiobookshelfAuth?.token
    ? { host: audiobookshelfHost, token: audiobookshelfAuth.token }
    : null;

  // Get nomusic overlay config from fitness app settings
  const fitnessConfig = configService.getAppConfig('fitness');
  const fitnessContent = fitnessConfig?.content || fitnessConfig?.plex;
  const nomusicLabels = fitnessContent?.nomusic_labels || [];
  const musicOverlayPlaylist = fitnessContent?.music_overlay_playlist || null;

  // Canvas art display config - filesystem path for art images
  const canvasConfig = configService.getAppConfig('canvas') || {};
  const defaultCanvasPath = mediaBasePath ? `${mediaBasePath}/img/art` : null;
  const canvas = {
    filesystem: {
      basePath: canvasConfig.filesystem?.basePath || defaultCanvasPath
    },
    immich: canvasConfig.immich || null,
    proxyPath: canvasConfig.proxyPath || '/api/v1/canvas/image'
  };

  // watchlistPath removed - lists now in content/lists/ directory (managed by ListAdapter)
  const contentPath = `${dataBasePath}/content`;  // LocalContentAdapter expects content/ subdirectory
  const mediaMemoryPath = `${householdDir}/media/memory`;

  // Media progress path - use household-scoped path (SSOT for media progress)
  const mediaProgressPath = configService.getPath('watchState') || `${householdDir}/media/memory`;
  const mediaProgressMemory = createMediaProgressMemory({ mediaProgressPath });

  // Progress sync — bidirectional progress sync for remote media servers
  let progressSyncService = null;
  if (audiobookshelfConfig) {
    const { AudiobookshelfClient } = await import("../../__capabilities/content-catalog/server/adapters/providers/readable/audiobookshelf/AudiobookshelfClient.mjs");
    const { ABSProgressAdapter } = await import("../../__capabilities/playback/server/adapters/audiobookshelf/ABSProgressAdapter.mjs");
    const { ProgressWriteRuntime } = await import("#system/scheduling/ProgressWriteRuntime.mjs");
    const { ProgressSyncService } = await import("../../__capabilities/playback/server/application/services/ProgressSyncService.mjs");
    const absClient = new AudiobookshelfClient(audiobookshelfConfig, { httpClient: axios });
    const remoteProgressProvider = new ABSProgressAdapter(absClient);
    progressSyncService = new ProgressSyncService({
      remoteProgressProvider,
      mediaProgressMemory,
      progressWriteRuntime: new ProgressWriteRuntime(),
      clock: { now: () => new Date(), epoch: () => Date.now() },
      // Local wall clock with its offset, household zone: never bare UTC beside the
      // household-local stamps play/log writes.
      stamp: (date) => formatLocalTimestampWithOffset(date, DEFAULT_TIMEZONE),
      logger: rootLogger.child({ module: 'progress-sync' })
    });
  }

  // Singalong/Readalong adapters - point to canonical data directories (no symlinks)
  const singalongConfig = {
    dataPath: path.join(contentPath, 'singalong'),  // hymn, primary
    mediaPath: path.join(mediaBasePath, 'audio', 'singalong')
  };
  const readalongConfig = new ReadalongRuntimePaths({ contentPath, mediaPath: mediaBasePath }).read();

  // Load content prefix config early — needed by both createContentRegistry and createApiRouters
  // Colocated under media/ (task-13 — media owns content addressing; was config/content-prefixes)
  const contentPrefixesPath = configService.getHouseholdPath('media/content-prefixes');
  const contentPrefixes = new ContentPrefixConfigSource({ filePath: contentPrefixesPath }).read();
  const prefixAliases = contentPrefixes.aliases || {};
  const storagePaths = contentPrefixes.storagePaths || {};

  // Optional signed packs. Null (nothing mounted) unless this station configures or has installed one.
  const starterLibrary = mediaBasePath ? createStarterLibraryStation({
    ...starterLibrarySettings(process.env, rootLogger), dataRoot: dataBasePath, mediaRoot: mediaBasePath,
    logger: rootLogger.child({ module: 'starter-library' }),
  }) : null;

  // Komga (magazines, comics): one host and key for the catalog source and the image proxy.
  const komgaProxyAuth = configService.getHouseholdAuth('komga', householdId);
  const komgaProxyHost = configService.resolveServiceUrl('komga');
  const komgaConfig = komgaProxyHost ? { host: komgaProxyHost, apiKey: komgaProxyAuth?.token } : null;

  const { registry: contentRegistry, savedQueryService, sequenceStore } = createContentRegistry({
    starterLibrary: starterLibrary?.installedLibrary,
    komga: komgaConfig,  // Page-based documents (readable_paged)
    mediaBasePath,
    plex: mediaLibConfig,  // Bootstrap key stays 'plex' for now
    immich: immichConfig,  // Gallery source (photos/videos)
    immichInstances,       // Additional Immich servers (own prefix + proxy route)
    audiobookshelf: audiobookshelfConfig,  // Ebooks/audiobooks
    canvas,  // Canvas art display (filesystem-based)
    dataPath: contentPath,
    listDataPath: dataBasePath,  // ListAdapter needs root data path for content/lists/
    mediaMemoryPath,
    nomusicLabels,
    musicOverlayPlaylist,
    singalong: singalongConfig,  // Sing-along content (hymns, primary songs)
    readalong: readalongConfig,  // Follow-along readalong content (scripture, talks, poetry)
    games: {  // Game launcher (RetroArch adapter)
      config: configService.getHouseholdAppConfig(null, 'games'),
      catalogReader: () => dataService.household.read('gaming/retroarch/catalog'),
      libraryLink: emulatorLibraryLinks({ configService, logger: rootLogger.child({ module: 'emulator-links' }) })
    },
    storagePaths,                // Collection → media_memory filename mapping
  }, {
    httpClient: axios,
    mediaProgressMemory,
    app,
    configService,
    logger: rootLogger,
  });

  // Create proxy service for content domain (used for media library passthrough)
  // Released stream sessions (spec S4): written by the release route, read by the Plex
  // proxy (410 for a released session), so one store serves both.
  const releasedStreamSessions = new InMemoryReleasedStreamSessions();
  const contentProxyService = createProxyService({
    plex: mediaLibConfig,  // Bootstrap key stays 'plex' for now
    immich: immichConfig,  // Photo/video gallery
    immichInstances,
    audiobookshelf: audiobookshelfConfig,  // Ebooks/audiobooks
    komga: komgaConfig,
    releasedStreamSessions,
    logger: rootLogger.child({ module: 'content-proxy' })
  });

  // Import FileIO functions for content domain (replaces legacy io.mjs)
  // Content routers use household-scoped paths
  const contentDocuments = new HouseholdYamlDocumentStore({ householdDirectory: householdDir });
  const contentLoadFile = contentDocuments.load;
  const contentSaveFile = contentDocuments.save;

  // Create compose presentation use case for multi-track content composition
  const composePresentationUseCase = new ComposePresentationUseCase({
    contentSourceRegistry: contentRegistry,
    logger: rootLogger.child({ module: 'compose-presentation' })
  });

  const progressSyncSources = progressSyncService ? new Set(['abs']) : null;

  // Files RetroArch keeps on the device (playlists, saves, thumbnails), read
  // through whichever provider the device's `file_server` block names.
  const retroarchAppConfig = configService.getHouseholdAppConfig(null, 'games');
  const deviceFileSource = findDeviceFileSource({
    configService,
    httpClient: axios,
    logger: rootLogger.child({ module: 'device-files' }),
  });
  const retroarchProxy = (deviceFileSource && retroarchAppConfig?.source?.thumbnails_path)
    ? { fileSource: deviceFileSource, thumbnailsPath: retroarchAppConfig.source.thumbnails_path }
    : null;

  // Household economy — per-user wallets, earn/deposit, metered spend sessions.
  // Built here (before the content routers) because the play /log route needs
  // `economyService` to fire the piano lesson-complete earn-hook (Task 8). The
  // router itself is mounted below where the other v1Routers are assembled.
  const economyApi = createEconomyApi({
    configService,
    // The same setting the weekly measures read; the earnings preview takes
    // its study calendar from here, so passes and the preview share "today".
    timezone: configService.getHouseholdTimezone?.(householdId) || 'UTC',
    // Writes that move coins publish `economy.coins-changed`; School forwards
    // it to the Portal's bank strip.
    eventBus,
    logger: rootLogger.child({ module: 'economy-api' })
  });

  // Present each media surface to Plex as a real client: a live session while
  // someone is actually watching, visible on the Plex dashboard and to anything
  // reading /status/sessions (Tautulli). Verified 2026-09-16 — a session needs
  // only ratingKey/key/state/time/duration plus identity; NO play queue.
  //
  // Strictly ONE-WAY. Nothing Plex reports is read back, so it can never
  // overwrite a school or piano completion.
  const plexSessionLogger = rootLogger.child({ module: 'plex-session' });
  const reportPlaybackSession = mediaLibConfig?.host
    ? new ReportPlaybackSession({
      sessionRegistry: new PlaybackSessionRegistry(),
      sessionGateway: new PlexSessionAdapter(
        { host: mediaLibConfig.host, token: mediaLibConfig.token },
        { httpClient: new HttpClient({ logger: plexSessionLogger }), logger: plexSessionLogger },
      ),
      // Surface -> Plex identity. Extracted to its own module because this
      // logic is worth testing: as an inline closure it returned null for every
      // non-fleet caller, so a fitness video played in a browser reported
      // progress every 10s and appeared nowhere in Plex.
      identityFor: createPlexSurfaceIdentityResolver({
        configService,
        householdId,
        logger: plexSessionLogger,
      }),
      logger: plexSessionLogger,
    })
    : null;

  const {playLedger,loadOriginHints}=await createMediaPlayLedger({configService,householdId,rootLogger,eventBus});

  // Playback risk memory: start rungs the client quality ladder learned, keyed
  // by the transcode policy version (a bump forgets them). Store and player
  // config are read once here; the play path reads the in-memory snapshot.
  // Capacity admission reads Plex's running encodes (read-only census) and the
  // host load before a new encode, and only then.
  const plexTranscodeCensus = mediaLibConfig?.host
    ? new PlexTranscodeCensus(
      { host: mediaLibConfig.host, token: mediaLibConfig.token },
      { httpClient: new HttpClient({ logger: rootLogger.child({ module: 'plex-transcode-census' }) }) },
    )
    : null;
  const playbackRiskMemory = await createPlaybackRiskMemory({
    countActiveEncodes: plexTranscodeCensus ? () => plexTranscodeCensus.countActiveVideoEncodes() : null,
    filePath: configService.getHouseholdPath('playback/risk-memory.yml', householdId),
    loadPlayerConfig: new ConfigApiYamlSource({ playerConfigPath: path.join(configService.getHouseholdPath('', householdId), 'player', 'config') }).loadPlayerConfig,
    environmentVersion: PLEX_TRANSCODE_POLICY_VERSION,
    logger: rootLogger,
  });
  const { routers: contentRouters, services: contentServices } = createApiRouters({
    scopedAuth: scopedAuthRuntime,
    starterAssetAliases: starterLibrary?.starterAssetAliases,
    playbackRiskMemory,
    registry: contentRegistry,
    viewerForRequest: req => { try { return screenOrUserViewerFor(req,householdId); } catch { return null; } },
    sequenceStore,
    menuMemoryRepository: new YamlMenuMemoryRepository({
      filePath: configService.getHouseholdPath('history/menu_memory', householdId),
    }),
    mediaProgressMemory,
    progressSyncService,
    progressSyncSources,
    loadFile: contentLoadFile,
    saveFile: contentSaveFile,
    cacheBasePath: mediaBasePath ? `${mediaBasePath}/img/cache` : null,
    dataPath: dataBasePath,
    mediaBasePath,
    proxyService: contentProxyService,
    releasedStreamSessions,
    retroarchProxy,
    composePresentationUseCase,
    configService,
    prefixAliases,
    singalong: singalongConfig,
    savedQueryService,
    eventBus,
    lessonGoodFaithGateway: scopedGateway(decisionGateway, { app: 'piano', feature: 'lesson-good-faith' }),
    searchIntentGateway: scopedGateway(decisionGateway, { app: 'media', feature: 'search-intent' }),
    genreWordsGateway: scopedGateway(sharedAiGateway, { app: 'media', feature: 'genre-words' }),
    // Owner push at the top of a lesson's presence ladder: the head of
    // household's HA notify service, as harvester health. Off unless
    // videos.practice.presence_ladder.notify_top_rung is true (read per push).
    presenceLadderNotifier: createPresenceLadderNotifier({
      isEnabled: () => configService.getHouseholdAppConfig?.(null, 'piano')?.videos?.practice?.presence_ladder?.notify_top_rung === true,
      // Built before the notification stack: resolved at send time.
      sendPush: createPushSender({
        notificationService: { send: (intent) => notificationStack.notificationService.send(intent) },
        category: 'household_alert', source: 'piano-presence-ladder',
        recipient: () => configService.getHeadOfHousehold?.() || null,
      }),
      getDisplayName: (userId) => personDisplayName(userService.getProfile(userId), userId),
      timezone: configService.getTimezone?.() || null,
      logger: rootLogger.child({ module: 'piano-presence-ladder' }),
    }),
    economyService: economyApi.economyService,
    reportPlaybackSession,
    playLedger,
    isKnownSpotDevice: createSpotDevicePolicy({ configService, householdId, logger: rootLogger.child({ module: 'content' }) }),
    spotNameOf: id => (id.startsWith('fleet:') ? `fleet:${deviceScreens.deviceOf(id.slice(6))}` : id),
    logger: rootLogger.child({ module: 'content' })
  });
  // Search indexes (media file names, sing-along titles) build now, in the
  // background, so the first search after a restart does not pay for them.
  contentServices.contentQueryService?.prepareSearch?.().catch(() => {});

  // Keep live Plex sessions alive, and end the ones whose surface went quiet.
  //
  // Client pings alone are not dependable enough: measured `play/log` cadence
  // is a median of 3.7s but reaches 21.5s, past what Plex tolerates, so a
  // session driven only by pings can lapse mid-play. And a surface that
  // crashes never sends a stop, which would leave Plex showing a child
  // watching something forever — the reaper is what prevents that.
  if (reportPlaybackSession) {
    const plexSessionTimer = setInterval(() => {
      const now = Date.now();
      Promise.resolve()
        // Reap first, then ping — pinging a session one tick before ending it
        // would tell Plex it is alive and immediately contradict that.
        .then(() => reportPlaybackSession.sweep({ now, ttlMs: 60_000 }))
        .then(() => reportPlaybackSession.keepAlive())
        .catch((error) => plexSessionLogger.warn?.('plex.session.tick_failed', { error: error.message }));
    }, 10_000);
    plexSessionTimer.unref?.();
  }

  // The playback-hub is headless — no Player, so no `play/log` heartbeat ever
  // arrives and music on the speakers reached no dashboard. It publishes lane
  // status every ~3s instead, which this turns into sessions. Wired here
  // because neither context may import the other.
  createPlexHubSessions({
    eventBus,
    reportPlaybackSession,
    logger: plexSessionLogger,
  });

  // Health domain
  const healthServices = createHealthServices({
    dataService,
    configService,
    logger: rootLogger
  });

  // Finance domain
  const financeServices = createFinanceServices({
    configService,
    defaultHouseholdId,
    // Config-driven adapter from integration system (use .has() to avoid NoOp)
    financeProvider: householdAdapters?.has?.('finance') ? householdAdapters.get('finance') : null,
    // AI gateway for transaction categorization
    aiGateway: householdAdapters?.has?.('ai') ? scopedGateway(householdAdapters.get('ai'), { app: 'finance' }) : null,
    // Typed-decision model: Jev category judge (shadow unless the finance config promotes it)
    decisionGateway: scopedGateway(decisionGateway, { app: 'finance' }),
    httpClient: axios,
    logger: rootLogger.child({ module: 'finance' })
  });

  // Feed domain (FreshRSS reader + headline harvesting)
  const freshrssHost = configService.resolveServiceUrl('freshrss');
  if (!freshrssHost) {
    rootLogger.info('feed.freshrss.disabled', { reason: 'FreshRSS service URL not configured' });
  }
  const feedServices = createFeedServices({
    dataService,
    configService,
    freshrssHost: freshrssHost || null,
    decisionGateway: scopedGateway(decisionGateway, { app: 'feed' }),
    logger: rootLogger.child({ module: 'feed' }),
  });

  // Cost domain
  const costDataRoot = configService.getHouseholdPath('cost');
  const costServices = createCostServices({
    dataRoot: costDataRoot,
    // budgetRepository not yet implemented - will be added when YamlBudgetDatastore is created
    logger: rootLogger.child({ module: 'cost' })
  });

  // Entropy domain - use DataService for user-specific data (replaces legacy io.mjs)
  const userLoadFile = (username, service) => dataService.user.read(`lifelog/${service}`, username);
  const userLoadCurrent = (username, service) => dataService.user.read(`current/${service}`, username);
  const { ArchiveService, loadArchiveConfig } = await configureLifelogArchive({ dataService, configService, rootLogger });
  const entropyServices = createEntropyServices({
    io: { userLoadFile, userLoadCurrent, userFileSignature: (username, service, source) => dataService.user.signature(`${source}/${service}`, username) },
    archiveService: ArchiveService,
    configService,
    logger: rootLogger.child({ module: 'entropy' })
  });

  const workConfiguration=()=>configService.getHouseholdAppConfig(householdId,'work')??{};
  const workTimezone=username=>configService.getUserProfile(username)?.timezone??configService.getHouseholdTimezone(configService.getUserHouseholdId(username));
  let workRuntime=null;
  const workActivityReader=workConfiguration()?.work?.enabled===true?{read:input=>workRuntime?.activities?.read(input)??Promise.resolve([])}:null;
  const pianoSessionReader = createPianoSessions({ configService, householdId, logger: rootLogger });
  // Lifelog domain
  const lifelogServices = createLifelogServices({
    userLoadFile,workActivityReader,pianoSessionReader,userTimezone:workTimezone,
    logger: rootLogger.child({ module: 'lifelog' })
  });

  // Notification stack (app/websocket + telegram + HA push channels).
  // The default telegram adapter is constructed later in createMessagingServices,
  // so it's late-bound here and assigned after that call.
  const notificationTelegram = { adapter: null };
  // Absolute base URL for Telegram inline deep-link buttons (e.g. the ceremony
  // "Begin" action). No dedicated ConfigService getter exists, so read it from the
  // system app config; an unset value ⇒ text-only nudges (no button).
  const notificationPublicBaseUrl = configService.getAppConfig('system')?.public_url ?? null;
  // A producer whose config names an HA notify target: the user it belongs to
  // (profiles), else the head of household — the recipient for the Android route.
  const recipientForNotifyService = createNotifyServiceRecipientResolver({
    listUsernames: () => (configService.getHouseholdUsers(configService.getDefaultHouseholdId()) || [])
      .map((u) => (typeof u === 'string' ? u : (u?.username || u?.userId || u?.name))).filter(Boolean),
    profileNotifyService: (username) => userService.getProfile(username)?.identities?.homeassistant?.notify_service ?? null,
    headOfHousehold: () => configService.getHeadOfHousehold(),
  });
  // Device trust (__docs/reference/device-trust/README.md): the Keystore keys a
  // household device enrolls, the owner's confirmation of each, and the proofs
  // those keys sign. Keys live in household/device-trust/keys.yml; the allowed
  // app packages and signers in household/device-trust/config.yml. The owner's
  // push for a pending key is wired once the notification stack exists.
  let deviceTrustOwnerPush = null;
  const deviceTrustModule = createDeviceTrustModule({
    keysPath: () => configService.getHouseholdPath('device-trust/keys'),
    ownerOf: (deviceId) => configService.getDeviceConfig?.(deviceId)?.owner ?? null,
    checkDeviceToken: ownDeviceTokenCheck('device-trust'),
    readConfig: () => configService.reloadHouseholdAppConfig?.(null, 'device-trust')
      ?? configService.getHouseholdAppConfig(null, 'device-trust'),
    endAccess: (deviceId) => {
      notificationStack.pushDevices.forgetDevice(deviceId);
      authSessionStore.revokeDevice(deviceId);
    },
    sendOwnerPush: (push) => deviceTrustOwnerPush?.(push),
    logger: rootLogger,
  });
  const notificationStack = bootstrapNotifications({
    eventBus,
    telegramAdapter: () => notificationTelegram.adapter,
    publicBaseUrl: notificationPublicBaseUrl,
    resolveChatId: (username) =>
      userService.getProfile(username)?.identities?.telegram?.user_id
        ?? configService.resolvePlatformId('telegram', username),
    haGateway: householdAdapters?.has?.('home_automation') ? householdAdapters.get('home_automation') : null,
    // HA mobile push requires a per-user notify service name in the profile:
    // identities.homeassistant.notify_service (e.g. 'mobile_app_kc_phone')
    resolveNotifyService: (username) =>
      userService.getProfile(username)?.identities?.homeassistant?.notify_service ?? null,
    // System-category alerts are about the house, not about a person, so they
    // arrive with no `metadata.username` — and every channel resolves its
    // destination from that field. household.yml already names the head of
    // household for exactly this "default user for single-user operations" case.
    resolveDefaultRecipient: () => configService.getHeadOfHousehold(),
    // A push.hello speaks for a device with that device's inbox token (as the
    // phone inbox checks it) and must name the device's owner (devices.yml `owner:`).
    checkDeviceToken: ownDeviceTokenCheck('notifications'),
    deviceOwner: (deviceId) => configService.getDeviceConfig?.(deviceId)?.owner ?? null,
    // Once a device has an active device-trust key, each connection signs a hello
    // with it; a notification action press always needs a proof.
    deviceProofs: deviceTrustModule,
    // Calendar reminders read the events GCalHarvester saves to current/calendar.
    loadCurrent: (username, service) => userLoadCurrent(username, service),
    timezone: () => configService.getTimezone?.() || null,
    configService,
    dataPath: dataBasePath,
    clock: installationClock,
    recordEffect: harness?.recordEffect,
    logger: rootLogger.child({ module: 'notifications' }),
  });
  deviceTrustOwnerPush = createPushSender({
    notificationService: notificationStack.notificationService, category: 'system', urgency: 'normal',
    source: 'device-trust', recipient: () => configService.getHeadOfHousehold(),
  });
  // Admin-facing config CRUD for household notification governance
  // (quiet hours, cooldowns). Kept separate from the runtime notificationStack.
  const notificationConfigService = new NotificationConfigService({
    repository: new YamlNotificationConfigRepository({
      configService,
      configFiles: new YamlConfigFileStore({ assertWritable:allowWrite,logger: rootLogger.child({ module: 'config-files' }) }),
    }),
    logger: rootLogger.child({ module: 'notifications', submodule: 'config' }),
  });

  // Lifeplan domain
  // Triage is built much later in boot; the coach's handle resolves it at call time.
  let triageRuntime = null;
  // Location capability (__docs/reference/integrations/location.md). Its gap
  // watch reports to the harvester health monitor, which is built further down;
  // the watch starts once that monitor exists.
  let locationHealthMonitor = null;
  const loadLocationLifelog = (username, source) => dataService.user.readStrict(`lifelog/${source}`, username);
  const locationModule = createLocationModule({
    httpClient: axios,
    getUserAuth: (service, username) => configService.getUserAuth(service, username),
    listUsers: () => (configService.getHouseholdUsers(configService.getDefaultHouseholdId()) || [])
      .map((u) => (typeof u === 'string' ? u : (u?.username || u?.userId || u?.name))).filter(Boolean),
    trackerFor: (username) => userService.getProfile(username)?.identities?.homeassistant?.device_tracker ?? null,
    haGateway: () => (householdAdapters?.has?.('home_automation') ? householdAdapters.get('home_automation') : null),
    recordSourceHealth: (event) => locationHealthMonitor?.record(event),
    scheduler: new NodeApplicationScheduler(),
    // The phone sends its own device token (the inbox token) and names itself;
    // devices.yml binds it to users with `location: {users: [...]}`.
    deviceConfig: (deviceKey) => configService.getDeviceConfig?.(deviceKey) ?? null,
    checkDeviceToken: ownDeviceTokenCheck('location'),
    ledgerPath: () => configService.getHouseholdPath('location/ingest-ledger'),
    placesPath: () => configService.getHouseholdPath('location/places'),
    publish: (topic, payload) => eventBus.publish(topic, payload),
    loadLifelog: loadLocationLifelog,
    saveLifelog: (username, source, data) => {
      if (!dataService.user.writeAtomic(`lifelog/${source}`, data, username)) {
        throw new Error('Could not save location history');
      }
    },
    timezoneFor: username => userService.getProfile(username)?.timezone || configService.getHouseholdTimezone() || 'UTC',
    // "A supervisor is home" for State Gates (claim household.supervisor-home):
    // the list is household/state-gates/supervisor-presence.yml, re-read on
    // every run so an Admin edit counts at once. Bound late: State Gates and
    // its principal are composed below, and start() runs after both exist.
    householdId,
    supervisors: () => configService.reloadHouseholdAppConfig(householdId, 'supervisor-presence'),
    publishSupervisorPresence: (assertion) => stateGatesModule.ingress.observe(householdId, supervisorPresenceStateGatesPrincipal, assertion),
    logger: rootLogger,
  });
  // Notes is built ahead of the Life bootstrap, because Life offers the Notes
  // owner their resonance notes in a review. The Notes router is mounted further down.
  const notesModule = createNotes({
    dataService,
    getHouseholdAuth: (s) => configService.getHouseholdAuth(s),
    aiFor: feature => scopedGateway(sharedAiGateway, { app: 'notes', feature }),
    decisionGateway: scopedGateway(decisionGateway, { app: 'notes', feature: 'text-layout' }),
    logger: rootLogger.child({ module: 'notes' }),
  });
  const lifeplanResult = bootstrapLifeplan({
    // Review: the profile listing for its startup check, the Notes adapter for
    // resonance notes, and its own attribution in the AI usage ledger.
    listUserProfiles: () => configService.getAllUserProfiles(),
    reviewNotes: {
      repository: notesModule.repository,
      owner: notesModule.owner,
      notebookTitle: configService.getHouseholdAppConfig(householdId, 'life')?.review?.resonance_notebook || 'Resonance',
    },
    reviewDecisionGateway: scopedGateway(decisionGateway, { app: 'life', feature: 'review' }),
    readLocationHistory: locationModule.readLocationHistory,
    readSavedWaypoints: createSavedWaypointsReader({ load: loadLocationLifelog }),
    triage: { run: (input) => (triageRuntime ? triageRuntime.pass.run(input) : Promise.resolve({ skipped: 'not_ready' })) },
    dataPath: path.join(dataBasePath, 'users'),
    aggregator: lifelogServices.lifelogAggregator,
    notificationService: notificationStack.notificationService,
    userService,
    // Household roster for the /life user switcher. getHouseholdUsers may return
    // plain usernames or richer { username } objects — normalize to usernames.
    listHouseholdUsers: () => (
      (configService.getHouseholdUsers(configService.getDefaultHouseholdId()) || [])
        .map((u) => (typeof u === 'string' ? u : (u?.username || u?.userId || u?.name)))
        .filter(Boolean)
    ),
    defaultUsername: configService.getHeadOfHousehold() || 'default',
    timezone: configService.getHouseholdTimezone(),
    // Typed-decision model for the coach's life-event suggestions (shadow by default).
    // agents config → lifeplan_guide.life_event_signals: { mode: shadow|decide|off, min_confidence }
    decisionGateway: scopedGateway(decisionGateway, { app: 'lifeplan' }),
    lifeEventSignals: configService.getAppConfig?.('agents')?.lifeplan_guide?.life_event_signals || {},
    clock: null,
    logger: rootLogger.child({ module: 'lifeplan' }),
  });

  // Gratitude domain
  const gratitudeServices = createGratitudeServices({
    dataService,
    logger: rootLogger.child({ module: 'gratitude' })
  });

  // Fitness domain
  // Earnings evidence written without a bus fact (a race or glider run, a
  // workout saved or deleted, a board game, rung, piece or Polish entry, a
  // piano challenge attempt) drops the Rewards Board's kept board at once. Built
  // here, before those writers; bound to the earnings runtime once it exists.
  const earningsEvidenceHook = createEvidenceChangedHook();
  const onEarningsEvidenceChanged = (source) => earningsEvidenceHook.notify(source);
  const { loadFitnessConfig, fitnessServices } = await createFitnessServicesRuntime({ configService, createFitnessServices, mediaBasePath, householdId, onEvidenceChanged: onEarningsEvidenceChanged, get householdAdapters() { return householdAdapters; }, scopedGateway, get sharedAiGateway() { return sharedAiGateway; }, rootLogger });

  // Media domain
  const mediaServices = createMediaServices({
    configService,
    defaultHouseholdId: householdId,
    logger: rootLogger.child({ module: 'media' })
  });

  // Legacy commands remain unavailable to scoped sockets, unless live connections are left open.
  const mediaCommands = createMediaQueueCommands({
    queues: mediaServices.mediaQueueService,
    createQueueId: crypto.randomUUID,
    publications: { changed: snapshot => eventBus.broadcast('media:queue', snapshot) },
    authorizeCommand: ({ householdId: target }) => {
      if (liveEnforced() || (target && target !== householdId)) return null;
      return { checkQueue: async queue => {
        if (queue.items.some(item => typeof item.contentId !== 'string' || !item.contentId.trim())) {
          throw new Error('Invalid media queue item');
        }
      } };
    },
  });
  eventBus.onClientMessage((clientId, message) => {
    if (message.topic !== 'media:command') return;
    const { action, contentId, householdId } = message;
    mediaCommands.execute({ action, contentId, householdId }).catch(() => {
      rootLogger.error?.('eventbus.media.command.error', { action });
    });
  });

  // Pose frame logging — streams raw keypoints to JSONL files
  await registerFitnessPoseRuntime({ configService, rootLogger, eventBus });

  // Warns when a configured ball or rope goes unwatched by the garage bridge
  await registerFitnessBleWatchRuntime({ configService, rootLogger, eventBus });

  // ==========================================================================
  // Create API v1 Routers
  // ==========================================================================
  // All DDD routers are collected here and mounted under /api/v1
  // Route names can be changed in api.mjs without affecting this file

  const v1Routers = {
    // Location capability: phone ingest (POST /location/points), places, timeline.
    location: locationModule.router,
    // Device trust: key enrollment from a device, confirmation by the owner.
    deviceTrust: deviceTrustModule.router,
    // Client log events over HTTP, for clients with no WebSocket (the Android app's
    // native screens): the same ingestion and rate limiter as the WS `logging` topic.
    clientLog: createClientLogRouter({ ingest: ingestFrontendLogs, checkDeviceToken: ownDeviceTokenCheck('client-log'), logger: rootLogger.child({ module: 'client-log' }) }),
    'pressure-mats': createPressureMatRouter({
      pressureMatOperations: new PressureMatOperations({ pressureMats: pressureMatAdapter }),
      logger: rootLogger.child({ module: 'pressure-mat-api' }),
    }),
    // New unified item API
    item: contentRouters.item,
    // Legacy content domain routers (to be deprecated)
    content: contentRouters.content,
    proxy: contentRouters.proxy,
    list: contentRouters.list,
    // The Library page: shelves grouped by use (media/library.yml), a shelf's contents
    library: contentRouters.library,
    siblings: contentRouters.siblings,
    queue: contentRouters.queue,
    play: contentRouters.play,
    playback: contentRouters.playback,
    playbackSettings: contentRouters.playbackSettings,
    localContent: contentRouters.localContent,
    // Readalong text (blocks + timing) for the phone
    text: contentRouters.text,
    // Local media browsing and streaming
    local: contentRouters.local,
    // Stream router for singalong/readalong content
    stream: contentRouters.stream,
  };
  // Fixed service-principal objects are intentionally private to composition.
  // Authenticated ingress compares object identity, so neither an HTTP body
  // nor a generic event-bus message can impersonate these publishers.
  const schoolStateGatesPrincipal = Object.freeze({ service: 'school-state-gates-producer' });
  const fitnessStateGatesPrincipal = Object.freeze({ service: 'fitness-state-gates-producer' });
  const householdPresenceStateGatesPrincipal = Object.freeze({service:'household-presence'});
  // The location capability's "a supervisor is home" (locationModule above).
  const supervisorPresenceStateGatesPrincipal = Object.freeze({ service: 'supervisor-presence' });
  const supervisionStateGatesPrincipal = Object.freeze({ service: 'supervision' });
  // Threaded to KioskFrictionTracker in a later task — see kiosk-friction-detection Task 3.
  const kioskFrictionStateGatesPrincipal = Object.freeze({ service: 'kiosk-friction-tracker' });
  // Parent approvals (__docs/reference/state-gates/approvals.md) publish their grants.
  const approvalsStateGatesPrincipal = Object.freeze({ service: 'approvals' });
  const stateGatesProducerScheduler = Object.freeze({
    schedule(delayMs, task) {
      const timer = setTimeout(task, delayMs);
      timer.unref?.();
      return () => clearTimeout(timer);
    },
  });
  // The household device file's `owner:` of each device: whose phone it is.
  // Read on each call, so a changed owner counts at once.
  const householdDevicesOwnedBy = (userId) => (typeof userId === 'string' && userId
    ? Object.entries(configService.getHouseholdDevices(householdId)?.devices ?? {})
      .filter(([, device]) => device?.owner === userId).map(([deviceId]) => deviceId)
    : []);
  // The meeting launcher the device router builds; the parent-approved ask reaches it through here.
  const meetingsRef = { current: null };
  const stateGatesModule = await createStateGatesModule({
    scopedAuth: scopedAuthRuntime,
    configService,
    eventBus,
    householdId,
    clock: { now: installationClock.epoch },
    roleIds: Object.keys(authConfig.roles ?? {}),
    producerPrincipals: {
      supervision: supervisionStateGatesPrincipal,
      'household-presence':householdPresenceStateGatesPrincipal,
      'supervisor-presence': supervisorPresenceStateGatesPrincipal,
      school: schoolStateGatesPrincipal,
      fitness: fitnessStateGatesPrincipal,
      'kiosk-friction-tracker': kioskFrictionStateGatesPrincipal,
      approvals: approvalsStateGatesPrincipal,
    },
    // Private OTP credentials and the role rule for code entry. The legacy
    // tablet secret has an independent role binding in that policy.
    approverCode: {
      ...householdOtpLoaders(configService),
      listUserIds: (id) => (configService.getHouseholdUsers(id) ?? [])
        .map((u) => (typeof u === 'string' ? u : (u?.username ?? u?.userId ?? u?.id))).filter(Boolean),
      getProfile: (userId) => userService.getProfile(userId),
      tabletPhone: {
        configured: (id, deviceId, subjectId) => id === householdId && approvalsModule.canAskBiometricSubject({
          typeId: TABLET_ESCAPE, entitlement: TABLET_ESCAPE, deviceId, subjectId,
        }),
        deviceLabel: deviceId => {
          const device = configService.getHouseholdDevices(householdId)?.devices?.[deviceId];
          return device?.label || device?.display_name || device?.name || deviceId;
        },
        canDeliver: (parent, phoneId, now) => notificationStack.pushDevices.devicesFor(parent)
          .some(device => device.deviceId === phoneId && isFreshDevice(device, now)),
        devicesOwnedBy: householdDevicesOwnedBy,
        keysOf: deviceId => deviceTrustModule.listKeys({ deviceId }),
        raise: input => approvalsModule.raise({ ...input, type: TABLET_ESCAPE }),
        withdraw: input => approvalsModule.withdraw(input),
        status: requestId => approvalsModule.status(requestId),
      },
      // An unsigned browser's meeting ask: approvals type `meeting.join` (approvers: subject,
      // tier: high, grant: handoff, entitlement meeting.join). The invitation stays in
      // ScreenLaunchApprovals; the card names only the screen. `meetingsRef` is filled when
      // the device router is built (below), and the ask is refused until then.
      screenLaunch: {
        phone: {
          configured: (id, deviceId, subjectId) => id === householdId && approvalsModule.canAskBiometricSubject({
            typeId: MEETING_JOIN, entitlement: MEETING_JOIN, deviceId, subjectId,
          }),
          canDeliver: (parent, phoneId, now) => notificationStack.pushDevices.devicesFor(parent)
            .some(device => device.deviceId === phoneId && isFreshDevice(device, now)),
          devicesOwnedBy: householdDevicesOwnedBy,
          keysOf: deviceId => deviceTrustModule.listKeys({ deviceId }),
          raise: input => approvalsModule.raise({ ...input, type: MEETING_JOIN }),
          withdraw: input => approvalsModule.withdraw(input),
          status: requestId => approvalsModule.status(requestId),
        },
        launch: {
          accepts: input => meetingsRef.current?.accepts(input) ?? false,
          label: deviceId => meetingsRef.current?.label(deviceId) ?? null,
          // Reached only from a verified approval: the parent's fingerprint is the authorization.
          run: input => meetingsRef.current?.join({ ...input, authorize: async () => true }) ?? { status: 'unavailable' },
        },
        ids: () => crypto.randomUUID(),
      },
      // An admin's own phone: approvals type `parent.presence` (approvers: subject,
      // tier: high, grant: handoff, entitlement piano.parent-unlock) in
      // household/state-gates/approvals.yml; the approval's subject is the
      // approving parent. Without it no phone is offered. Which phone: a device
      // the device file says the parent owns; which key: ApproverUnlocks reads
      // device trust's key summaries (no key material) and takes the active,
      // owner-confirmed, biometric-per-use one. No setup step.
      // approvalsModule is made below; these run only after boot.
      phone: {
        // The item is what the card says: "Unlock Games for Sam on the piano".
        raise: ({ subjectId, deviceId, item = null }) => approvalsModule.raise({ type: PARENT_PRESENCE_APPROVAL_TYPE, subjectId, deviceId, item }),
        withdraw: ({ requestId, deviceId }) => approvalsModule.withdraw({ requestId, deviceId }),
        devicesOwnedBy: (subjectId) => (approvalsModule.hasType(PARENT_PRESENCE_APPROVAL_TYPE)
          ? householdDevicesOwnedBy(subjectId) : []),
        keysOf: (deviceId) => deviceTrustModule.listKeys({ deviceId }),
      },
    },
    logger: rootLogger,
  });
  if (scopedAuthRuntime) {
    const reader = createArcadeGameAuthorization({
      biometricGateway: { requestUnlock: requestFitnessUnlock },
      readerFor({ hostId, gateHouseholdId = hostId, ctx }) {
        if (!hostId || !ctx?.actor?.id || ctx.householdId !== gateHouseholdId) return null;
        const member = scopedAuthRuntime.directory.forAccount(gateHouseholdId, ctx.actor.id);
        if (!member?.active || member.ageClass !== 'adult') return null;
        const config = configService.getHouseholdAuth('arcade-reader', hostId);
        if (!config?.public_key) return null;
        const prints = userService.getProfile(member.storageKey)?.identities?.fingerprints ?? [];
        const candidates = prints.filter(print => !print.simulated && typeof print.id === 'string' && print.id)
          .map(print => ({ uuid: print.id, username: member.personId }));
        return { publicKey: crypto.createPublicKey(config.public_key), candidates };
      },
      logger: rootLogger.child({ module: 'arcade-authorization' }),
    });
    const { exceptions } = stateGatesModule;
    app.locals.gateExceptions = Object.freeze({
      issueException: input => exceptions.issueException(input),
      approveArcade: input => reader.approveException(input, grant => exceptions.issueException(grant)),
      revoke: (id, issuer) => exceptions.revoke(id, issuer),
    });
  }

  // Parent approvals: a kiosk asks (POST /api/v1/approvals/requests), each
  // approver's phone gets a card it signs a decision on, and a grant is a State
  // Gates claim the household policy reads. Types live in
  // household/state-gates/approvals.yml; open requests in
  // household/state/approvals/requests.yml; the audit in household/history/approvals/.
  const householdUserIds = () => (configService.getHouseholdUsers(householdId) ?? [])
    .map((u) => (typeof u === 'string' ? u : (u?.username ?? u?.userId ?? u?.id))).filter(Boolean);
  const approvalsModule = createApprovalsModule({
    stateGates: {
      observe: (assertion) => stateGatesModule.ingress.observe(householdId, approvalsStateGatesPrincipal, assertion),
      getGates: () => stateGatesModule.container.getCurrentGates(householdId),
      getEntitlements: () => stateGatesModule.container.getCurrentEntitlements(householdId),
    },
    notifications: {
      send: (intent) => notificationStack.notificationService.send(intent),
      dismiss: (input) => notificationStack.dismissPush(input),
    },
    broadcast: (topic, payload) => eventBus.broadcast(topic, payload),
    deviceTrust: { issueChallenge: deviceTrustModule.issueChallenge, hasActiveKey: deviceTrustModule.hasActiveKey },
    devicesOwnedBy: householdDevicesOwnedBy,
    displayName: (userId) => userService.getProfile(userId)?.display_name ?? userService.getProfile(userId)?.name ?? null,
    readConfig: () => configService.reloadHouseholdAppConfig?.(null, 'state-gates-approvals')
      ?? configService.getHouseholdAppConfig(null, 'state-gates-approvals'),
    users: householdUserIds,
    devices: () => Object.keys(configService.getHouseholdDevices(householdId)?.devices ?? {}),
    requestsPath: () => configService.getHouseholdPath('state/approvals/requests', householdId),
    historyDir: () => configService.getHouseholdPath('history/approvals', householdId),
    timezone: () => configService.getHouseholdTimezone(householdId),
    scheduleEvery: (ms, task) => installationClock.every(ms, task),
    now: installationClock.epoch,
    // An admin's biometric approval at a kiosk goes to State Gates' parent
    // unlocks, which checks it and opens the kiosk's locked areas it was asked for.
    handoffs: {
      [TABLET_ESCAPE]: grant => stateGatesModule.tabletEscape?.approved(householdId, grant) ?? { ok: false },
      [MEETING_JOIN]: grant => stateGatesModule.screenLaunch?.approved(householdId, grant) ?? { ok: false },
      'piano.parent-unlock': (grant) => stateGatesModule.approverUnlocks?.phoneApproved(householdId, grant) ?? { ok: false, reason: 'not_wired' },
    },
    logger: rootLogger,
  });
  notificationStack.notificationActions.register(approvalsModule.actionHandler);
  v1Routers.approvals = approvalsModule.router;
  void approvalsModule.start();
  process.once('SIGTERM', () => approvalsModule.stop());
  let supervisionHaGateway=householdAdapters?.has?.('home_automation')?householdAdapters.get('home_automation'):null,supervisionIdentity=null;
  const parentActor=userId=>{
    const profile=userService.getProfile(userId);
    if(!profile || (profile.household_id??householdId)!==householdId)throw new AccessDenied('PARENT_AUTHENTICATION_REQUIRED');
    return {id:userId,roles:[...(profile.roles??[]),...(profile.type==='owner'?['owner']:[]),...((profile.roles??[]).includes('parent')?['guardian']:[])],authenticatedBy:'household-auth'};
  };
  // Which backend may write the supervision ledgers (LedgerWriterGate): DAYSIDE_ENV
  // raw, so an unset value never passes for the prod container.
  const ledgerWriterRuntime={environment:process.env.DAYSIDE_ENV,hostId:hostname(),platform:process.platform,isDocker};
  const parentalSupervision=await createSupervisionRuntime({...ledgerWriterRuntime,notificationService:notificationStack.notificationService,configService,householdId,stateGatesModule,principal:supervisionStateGatesPrincipal,modePrincipal:householdPresenceStateGatesPrincipal,httpClient:axios,
    clock:{now:installationClock.epoch},logger:rootLogger.child({module:'supervision'}),getHaGateway:()=>supervisionHaGateway,getIdentity:()=>supervisionIdentity,
    gamesCatalog:dataService.household.read('gaming/retroarch/catalog'),
    getLearners:()=> (configService.getHouseholdUsers(householdId)??[]).map(value=>typeof value==='string'?value:value.username??value.userId??value.id).filter(Boolean).map(id=>({id,label:userService.getProfile(id)?.display_name??userService.getProfile(id)?.name??id})),
    learnerName:id=>userService.getProfile(id)?.display_name??userService.getProfile(id)?.name,
    baselineEligibility:async context=>{
      const declaration=configService.getHouseholdAppConfig(householdId,'supervision')?.activities?.find(activity=>activity.id===context.activityId && activity.devices?.includes(context.deviceId));
      if(!declaration || !userService.getProfile(context.learnerId))return {allowed:false};
      if(declaration.owner==='school')return {allowed:declaration.id==='school:workspace'};
      if(declaration.owner==='arcade')return arcadeGameSessionTracking.checkEligibility?.execute({userId:context.learnerId,deviceId:context.deviceId,contentId:context.activityId})??{allowed:false};
      if(declaration.owner==='piano-game'){
        return {allowed:await mayStartPianoGame(context,{now:Date.now(),
          readEntitlements:filters=>stateGatesModule.container.getCurrentEntitlements(householdId,filters),
          readBalance:query=>pianoGameBudgetService.balance(query)})};
      }
      if(declaration.owner==='fitness-module' && ['fitness.skyline-glider','fitness.skyline-invaders','fitness.reflex-ball'].includes(declaration.baselineCapability)){
        const now=Date.now(),result=await stateGatesModule.container.getCurrentEntitlements(householdId,{capabilityId:declaration.baselineCapability,subjectKind:'learner',subjectId:context.learnerId});
        return {allowed:result.items?.some(item=>item.decision==='granted' && item.period.startsAt<=now && (item.period.endsAt==null || item.period.endsAt>now) && (item.validUntil==null || item.validUntil>now))===true};
      }
      return {allowed:false};
    },
    scheduleEvery:(ms,task)=>{const timer=setInterval(task,ms);timer.unref?.();return ()=>clearInterval(timer);},
    verifyParentCredentials:async({username,password})=>{
      if(typeof username!=='string' || !username || username.length>128 || typeof password!=='string' || !password || password.length>1024)throw new AccessDenied('PARENT_AUTHENTICATION_REQUIRED');
      const user=await authService.login(username,password);if(!user || user.householdId!==householdId)throw new AccessDenied('PARENT_AUTHENTICATION_REQUIRED');return parentActor(user.username);
    },
    authenticateParent:async req=>{if(!req.user?.sub || req.user.hid!==householdId)throw new AccessDenied('PARENT_AUTHENTICATION_REQUIRED');return parentActor(req.user.sub);},
  });
  const authorizeSupervisedAction=parentalSupervision.enabled?async(req,input={})=>{
    const actual=typeof input==='string'?{activityId:input}:input;
    const learnerValues=[req.params?.learnerId,req.params?.userId,req.body?.learnerId,req.body?.userId,req.body?.username,req.query?.learnerId,req.query?.userId,req.query?.username].filter(value=>value!=null);
    if(new Set(learnerValues).size>1)throw new AccessDenied('SUPERVISION_CONTEXT_MISMATCH');
    const learnerId=Object.hasOwn(actual,'learnerId')?actual.learnerId:learnerValues[0];
    const context = await parentalSupervision.resolveContext(req,{activityId:actual.activityId??'school:workspace',learnerId});
    const permit = await parentalSupervision.guard.authorize(context);
    return { ...permit, deviceId: context.deviceId };
  }:null;
  v1Routers.notifications = createNotificationsRouter({
    respondToNotificationAction: notificationStack.notificationActions,
    logger: rootLogger.child({ module: 'notification-actions-api' }),
  });
  v1Routers.supervision=parentalSupervision.router;
  server?.once?.('close',()=>parentalSupervision.dispose());
  v1Routers.stateGates = stateGatesModule.stateGatesRouter;
  v1Routers.entitlements = stateGatesModule.entitlementsRouter;
  rootLogger.info('content.routers.created', { keys: ['item', 'content', 'proxy', 'list', 'siblings', 'queue', 'play', 'localContent', 'local', 'stream'] });

  // Info router (action-based metadata)
  const { createInfoRouter } = await import("../../__capabilities/content-catalog/server/api/info.mjs");
  // Both metadata and display routes need the same application service.  Passing
  // only the old constructor inputs to info left contentAccessService undefined
  // and made Plex enrichment fail before it could fetch metadata.
  const contentAccessService = new ContentAccessService({
    contentIdResolver: contentServices.contentIdResolver,
    contentCatalog: contentServices.contentCatalog,
  });
  v1Routers.info = createInfoRouter({
    contentAccessService,
    mediaDescriber: contentServices.mediaDescriber,
    logger: rootLogger.child({ module: 'info-api' })
  });

  // Display router (action-based images)
  const { createDisplayRouter } = await import("../../__capabilities/content-catalog/server/api/display.mjs");
  v1Routers.display = createDisplayRouter({
    contentAccessService,
    logger: rootLogger.child({ module: 'display-api' })
  });

  // The command-handler tracker is built further down; the screen list reads what its handlers advertised through this.
  const handlerCapabilities = { of: () => null, leftAt: () => null, lastGameWordsOf: () => null };
  const { householdMediaMemory, mediaHouse, occasions: mediaOccasions } = await createMediaApiRuntime({
    configService, mediaProgressMemory, contentServices, deviceLivenessService, capabilitiesOf: (id) => handlerCapabilities.of(id), leftAt: (id) => handlerCapabilities.leftAt(id), lastGameWordsOf: (id) => handlerCapabilities.lastGameWordsOf(id), playLedger, rootLogger, v1Routers, mediaServices, eventBus, loadOriginHints, contentRegistry, notificationStack, contentProxyService,
    mayArrange: mayUse({ runtime: scopedAuthRuntime, enforced: rollout.required }, { action: 'media.write', owner: 'media' }),
    mayReadMine: mayUse({ runtime: scopedAuthRuntime, enforced: rollout.required }, { action: 'media.own.read' }),
    mayArrangeMine: mayUse({ runtime: scopedAuthRuntime, enforced: rollout.required }, { action: 'media.own.write' }),
    personOf: req => launch.senderOf(req),
    // Occasions (job 3): one typed decision per candidate, nightly only.
    decisionGateway: scopedGateway(decisionGateway, { app: 'media', feature: 'occasions' }),
    // A series as an occasion list, named by the agenda's own content id.
    agendaListId: (seriesId) => AgendaContentId.forSeries(seriesId).toString(),
  });

  // Livestream engine — concrete adapters composed here, injected as factories
  await installLivestream({ configService, rootLogger, eventBus, mediaBasePath, v1Routers });
  // Lazy proxy for webNutribotAdapter — filled after nutribot services are created below
  const { createWebNutribotProxy } = await import("../../__app_modules/wellness/nutribot/server/composition/webNutribotProxy.mjs");
  const webNutribotAdapterProxy = createWebNutribotProxy();

  let healthBarcodeGateway = null;
  let nutritionCleanup = null;
  let nutritionReceiptPublisher = null;
  // Health domain router
  v1Routers.health = createHealthApiRouter({
    healthServices,
    configService,
    sessionService: fitnessServices.sessionService,
    sessionDatastore: fitnessServices.sessionStore,
    entropyService: entropyServices.entropyService,
    lifePlanRepository: lifeplanResult.container.getLifePlanStore(),
    catalogService: healthServices.catalogService,
    webNutribotAdapter: webNutribotAdapterProxy,
    barcodeLookup: upc => {
      if (!healthBarcodeGateway) throw new Error('Barcode provider is not ready');
      return healthBarcodeGateway.lookup(upc, { strict: true });
    },
    cleanupProvider: () => nutritionCleanup,
    artworkProvider: () => nutritionCleanup?.artwork ?? null,
    receiptPublisherProvider: () => nutritionReceiptPublisher,
    aiUsageLedger,
    logger: rootLogger.child({ module: 'health-api' })
  });

  // Health dashboard router (agent-generated dashboards)
  v1Routers['health-dashboard'] = createHealthDashboardApiRouter({
    dataService,
    logger: rootLogger.child({ module: 'health-dashboard-api' })
  });

  // Health mentions router — powers CoachChat @-mention autocomplete dropdowns.
  // Mounted BEFORE the health router so /health/mentions/* is matched first.
  // Analytics is composed later with the agent services. Keep one semantic
  // mention service and late-bind only that optional capability; replacing the
  // router used to duplicate the same stale dependency bag twice.
  let healthAnalyticsService = null;
  v1Routers.healthMentions = createHealthMentionsApi({ healthServices, getHealthAnalyticsService: () => healthAnalyticsService });

  // Finance domain router
  v1Routers.finance = createFinanceApiRouter({
    dataService,
    financeServices,
    configService,
    logger: rootLogger.child({ module: 'finance-api' })
  });

  // Feed domain router (FreshRSS reader + headline harvesting + boonscrolling)
  // Its personal source adapters and article reader are also the office
  // paper's inputs (NewsReporter edition reporters, wired below).
  let feedRuntime = null;
  if (feedServices) {  feedRuntime = await installFeedApi({ configService, dataService, userService, rootLogger, userLoadFile, gratitudeServices, userLoadCurrent, contentServices, contentRegistry, mediaLibConfig, audiobookshelfConfig, mediaBasePath, feedServices, entropyServices, v1Routers });
}

  // Cost domain router
  v1Routers.cost = createCostApiRouter({
    costServices,
    logger: rootLogger.child({ module: 'cost-api' })
  });

  // Harvester application services
  // Create shared IO functions for lifelog persistence
  const userSaveFile = (username, service, data) => dataService.user.write(`lifelog/${service}`, data, username);
  // Current store needs a direct user write (no 'lifelog/' prefix)
  const userSaveFileDirect = (username, path, data) => dataService.user.write(path, data, username);

  // Image saving for Infinity harvester (mirrors legacy io.saveImage behavior)
  // Images are saved to media/img/{folder}/{uid}.jpg with 24-hour caching
  const imgBasePath = configService.getPath('img') || `${mediaBasePath}/img`;
  const saveImage = new HarvesterImageStore({ imageDirectory: imgBasePath }).save;

  // Household-level file saving for Infinity harvester state
  const householdSaveFile = (relativePath, data) => {
    // Save to household[-{hid}]/{path}
    return dataService.household.write(relativePath, data, householdId);
  };

  const harvesterIo = {
    userLoadFile,
    userSaveFile,
    userSaveFileDirect,
    saveImage,
    householdSaveFile,
    // Through the secrets provider, never the files: a refreshed token must
    // land in the provider's store (YAML, encrypted file or Infisical) and in
    // the copy every later getUserAuth reads. Loads re-read the store, so a
    // token a CLI rotated (or a hand edit) is seen without a restart.
    userLoadAuth: (username, service) => configService.getUserAuthFresh(service, username),
    userSaveAuth: (username, service, data) => configService.setUserAuth(service, data, username),
  };

  const harvesterServices = createHarvesterServices({
    locationHarvester: locationModule.harvester,    io: harvesterIo,
    httpClient: axios,
    configService,
    dataService, // Required for YamlWeatherDatastore (sharedStore)
    todoistApi: null, // Will use httpClient directly
    workScopeForUser:(username,provider)=>resolveWorkHarvestScope({configuration:workConfiguration(),username,provider,timezone:workTimezone(username)}),
    aiGateway: scopedGateway(sharedAiGateway, { app: 'harvester' }), // Shared OpenAI adapter
    // Reuse config-driven buxfer adapter from finance domain (use .has() to avoid NoOp)
    buxferAdapter: householdAdapters?.has?.('finance') ? householdAdapters.get('finance') : null,
    logger: rootLogger.child({ module: 'harvester' })
  });

  // Register headline harvester so scheduler can run feed-headlines job
  registerFeedHeadlineHarvester({ harvesterServices, feedServices, rootLogger });

  // Harvester health: every harvest result feeds the monitor, which pushes the
  // head of household when a source keeps failing, goes stale, or comes back.
  const { HarvesterHealthMonitor } = await import("./3_applications/harvester/HarvesterHealthMonitor.mjs");
  const { YamlHarvesterHealthStore } = await import("./1_adapters/harvester/YamlHarvesterHealthStore.mjs");
  const harvesterHealthLogger = rootLogger.child({ module: 'harvester-health' });
  const harvesterHealth = new HarvesterHealthMonitor({
    store: new YamlHarvesterHealthStore({ path: configService.getHouseholdPath('harvester-health') }),
    // Through NotificationService (the Android app, else HA). Resolved per push
    // so a later household reload is picked up.
    sendPush: createPushSender({
      notificationService: notificationStack.notificationService,
      category: 'household_alert', source: 'harvester-health',
      recipient: () => configService.getHeadOfHousehold?.() || null,
    }),
    // Same zone the harvesters themselves use (bootstrap harvesterTimezone).
    timezone: configService.getTimezone?.() || null,
    failureThreshold: 3, // keep ≤ the harvesters' circuit-breaker maxFailures
    staleAfterDays: { withings: 7 },
    skip: ['strava'], // StravaSyncHealth already pushes for Strava
    // Phone location is one entry per person (location-<user>): name them in the push.
    subjectNameFor: (serviceId) => (String(serviceId).startsWith('location-')
      ? userService.getProfile(String(serviceId).slice('location-'.length))?.display_name ?? null
      : null),
    logger: harvesterHealthLogger,
  });
  // Record (and push) only in the copy that owns the data; elsewhere GET /harvest
  // still reads the shared state.
  const { canRotateOAuthTokens } = await import("#system/runtime/runtimeEnvironment.mjs");
  harvesterHealth.watch(harvesterServices.harvesterService, { enabled: canRotateOAuthTokens() });
  // The location gap watch reports to the same monitor, under the same rule.
  locationHealthMonitor = harvesterHealth;
  locationModule.start({ watch: canRotateOAuthTokens() });
  process.on('SIGTERM', () => locationModule.stop());

  // Create harvest router using HarvesterService
  const { DefaultPrincipalResolver } = await import("./3_applications/common/context/DefaultPrincipalResolver.mjs");
  const { NodePromiseDeadline } = await import("./1_adapters/scheduling/NodePromiseDeadline.mjs");
  v1Routers.harvest = createHarvestRouter({
    harvesterService: harvesterServices.harvesterService,
    principalResolver: new DefaultPrincipalResolver({
      headOfHousehold: () => configService.getHeadOfHousehold?.(),
      defaultUsername: () => configService.getDefaultUsername?.(),
      fallback: 'default',
    }),
    requestIds: { next: crypto.randomUUID },
    deadline: new NodePromiseDeadline(),
    timeoutPolicy: () => 120_000,
    healthReport: () => harvesterHealth.report(),
    logger: rootLogger.child({ module: 'harvest-api' })
  });

  // Entropy domain router
  v1Routers.entropy = createEntropyApiRouter({
    personalStorage: scopedAuthRuntime?.personalStorage,
    entropyServices,
    configService,
    logger: rootLogger.child({ module: 'entropy-api' })
  });

  // Lifelog domain router
  v1Routers.notes = createNotesRouter({ notesFor: notesModule.notesFor });

  v1Routers.lifelog = createLifelogApiRouter({
    weightService: createLifelogWeightService({ dataService, configService }),
    lifelogServices,
    dataService,
    configService,
    logger: rootLogger.child({ module: 'lifelog-api' })
  });

  // Lifeplan domain router
  v1Routers.life = lifeplanResult.router;

  // Static assets router. Equipment pictures are found by equipment id; the
  // fitness config may name a file instead, for equipment whose picture does
  // not share its id's spelling.
  v1Routers.static = createStaticApiRouter({
    imgBasePath,
    dataBasePath,
    equipmentImages: equipmentImageMap(configService.getHouseholdAppConfig(null, 'fitness')),
    logger: rootLogger.child({ module: 'static-api' })
  });

  const { artAdapter, artRouter, artService, ambianceService } = await createArtContentRuntime({ configService, immichConfig, axios, imgBasePath, rootLogger, contentRegistry,
    installedLibrary: starterLibrary?.installedLibrary ?? null });
  v1Routers.art = artRouter;

  // App-wide voice-feedback capture + inbox. Background-transcribes via the shared
  // OpenAI gateway (null-safe: items still save when transcription isn't configured).
  // The notification service is what finally gives the inbox a reader: until now
  // arrival triggered nothing but a log line, so a recorded complaint sat in a
  // YAML file until somebody thought to go looking.
  const { FilesystemFeedbackRepository } = await import("./1_adapters/feedback/FilesystemFeedbackRepository.mjs");
  v1Routers.feedback = createFeedbackRouter({
    feedbackService: new FeedbackService({
      feedbackRepository: new FilesystemFeedbackRepository({
        itemsRoot: configService.getHouseholdPath('feedback'),
        mediaDir: mediaBasePath,
      }),
      transcriptionService: scopedGateway(sharedAiGateway, { app: 'feedback', feature: 'transcription' }),
      notificationService: notificationStack?.notificationService || null,
      resourcePresenter: publicResourceUrl,
      // Content review of each person's recording (FeedbackReview.mjs). Policy
      // lives in household feedback/config.yml under `review:`.
      decisionGateway: scopedGateway(decisionGateway, { app: 'feedback', feature: 'recording-review' }),
      reviewPolicy: configService.getHouseholdAppConfig(householdId, 'feedback')?.review || null,
      logger: rootLogger.child({ module: 'feedback' }),
    }),
    logger: rootLogger.child({ module: 'feedback-api' }),
  });

  const { gamingDefinitionStore, gamingManifestStore, partyGamesCatalog, partyGamesProfile, partyGamesPrinter, peopleDirectory } = createPartyGamesCatalogRuntime({ contentPath, rootLogger,assertIdentityWritable:allowWrite });

  const { gamingModule, gamingAssetCatalog } = createPartyGamesSessionRuntime({ gamingDefinitionStore, gamingManifestStore, partyGamesCatalog, partyGamesProfile, sharedAiGateway, partyGamesPrinter, rootLogger, mediaBasePath });

  const presentationCatalog = new YamlPresentationCatalog({
    catalogsDir: join(mediaBasePath, 'games/_common/catalog'),
    assetRoot: join(mediaBasePath, 'games/_common'),
  });
  const { gamingRouter } = createPartyGamesHttpRuntime({
    gamingModule, gamingAssetCatalog, mediaBasePath, contentPath, rootLogger,
    // Read on request, after the screen receivers below have started.
    screenSources: () => ({ devices: deviceServices.deviceService.listDevices(), tracker: screenContentTracker, receivers: commandHandlerLivenessService }),
  });

  v1Routers.gaming = gamingRouter;
  // Self-hosted Wikipedia (kiwix-backed, plain-text) proxy. URL from services.yml;
  // router is skipped entirely when no wikipedia service is declared.
  const wikipediaUrl = configService.resolveServiceUrl('wikipedia');
  const encyclopedia = wikipediaUrl ? new WikipediaAdapter({
    baseUrl: wikipediaUrl,
    logger: rootLogger.child({ module: 'wikipedia' }),
  }) : null;
  if (encyclopedia) {
    v1Routers.wikipedia = createWikipediaRouter({
      wikipediaService: new WikipediaService({ encyclopedia }),
      logger: rootLogger.child({ module: 'wikipedia-api' }),
    });
  }

  const learning = installLearning({
    peopleDirectory,
    ai: scopedGateway(sharedAiGateway, { app: 'learning', feature: 'card-ocr' }),
    dataService, householdId, contentRegistry, encyclopedia, logger: rootLogger,
    snapshotPolicy: configService.getHouseholdAppConfig(householdId, 'learning')?.snapshotPolicy,
  });
  app.use("/api/v1/learning/preparation", learning.preparation);
  app.use("/api/v1/learning/images", learning.images);
  const participantRuntime=installParticipantRuntime({learning,enabled:configService.getHouseholdAppConfig(householdId,'agenda')?.enabled === true,configService,peopleDirectory,contentRegistry,contentServices,gaming:{gamingApplication:gamingModule.gamingApplication,definitions:gamingDefinitionStore,manifestStore:gamingManifestStore,clueHistory:gamingModule.clueHistory},logger:rootLogger.child({module:'agenda'}),dataRoot:configPaths?.dataRoot === 'shadow' ? 'shadow' : 'household'});
  v1Routers.participantLaunches=participantRuntime.participantRouter;
  const { GetPublicPresentationCatalog } = await import("./3_applications/presentation/GetPublicPresentationCatalog.mjs");
  v1Routers.presentation = createPresentationRouter({
    catalog: presentationCatalog,
    getPublicCatalog: new GetPublicPresentationCatalog({ catalog: presentationCatalog }),
    logger: rootLogger.child({ module: 'presentation-api' }),
  });

  // One dated rung log for every ladder that can raise a rung (chess, checkers,
  // connect-four; match + addressing ladders): the gems' piano-rung milestones.
  const { createPianoRungLog } = await import("../../__app_modules/learning/piano/server/composition/rungLog.mjs");
  const pianoRungLog = createPianoRungLog({ dataService, logger: rootLogger.child({ module: 'piano-games' }), onEvidenceChanged: onEarningsEvidenceChanged });
  const chessRuntime = createChessRuntime({configService,dataService,rootLogger,server,rungLog: pianoRungLog,onEvidenceChanged: onEarningsEvidenceChanged,eventBus,
    isHousehold: id => userService.getHouseholdRoster().some(person => person.id === id),sealSecret: grantSecret});
  const pianoBoardGameDayService = createPianoBoardGameDayRuntime({configService,householdId,rootLogger});
  // The native Chess router retains its compatibility endpoints, but their
  // dialogue and rivalry work is delegated to the shared board-game services
  // created immediately below. The closures are invoked only after startup,
  // when `pianoGamesModule` has been assigned.
  let pianoGamesModule;
  const sharedChessCommentary = {
    react: ({ userId, gameId, ply, level, playerColor, game, dialogue }) => (
      pianoGamesModule.container.dialogue('chess', {
        userId, sessionId: gameId, ply, level, playerSide: playerColor,
        transcript: game, dialogue,
      })
    ),
  };
  const sharedChessRivalry = {
    recordArchive: (record) => pianoGamesModule.container.recordRivalry('chess', record),
    // The record against this opponent, counting the game just finished even
    // if its archive write has not reached rivalry memory yet.
    headToHead: async (userId, record) => {
      const opponentId = rivalryOpponentId(record, 'chess');
      if (!userId || !opponentId) return null;
      const rival = await pianoGamesModule.container.rivalry('chess', userId, opponentId);
      return projectHeadToHead(rival, {
        gameId: record?.game_id, completed: record?.completed, result: record?.result, opponent: record?.opponent,
      });
    },
  };
  const pianoChessRouter = chessRuntime.createRouter({pianoBoardGameDayService,sharedChessCommentary,sharedChessRivalry,
    scheduler: new NodeApplicationScheduler(),
    // For showing a live game on a screen. Read on request: most of these are built further down.
    houseScreens: () => ({
      devices: deviceServices.deviceService, placeOf: id => deviceScreens.placeOf(id), tracker: screenContentTracker, handlers: commandHandlerLivenessService, displayPower: displayPowerCheck,
      readingSessions, readingRooms: () => ({ known: triggerNfcLocationsKnown, rooms: triggerNfcLocations }), arcadeSessions: arcadeGameSessionTracking.sessions,
      hasActiveCall, wakeAndLoad: wakeAndLoadService, sessions: sessionControlService,
    }),
  });

  pianoGamesModule = createPianoGamesModule({
    dataService,
    configService,
    logger: rootLogger.child({ module: 'piano-games' }),
    nativeRouters: { chess: pianoChessRouter },
    boardGameDayService: pianoBoardGameDayService,
    aiGateway: scopedGateway(sharedAiGateway, { app: 'piano-games' }),
    rungLog: pianoRungLog,
    onEvidenceChanged: onEarningsEvidenceChanged,
  });
  server?.once?.('close', () => pianoGamesModule.container.dispose());
  v1Routers['piano-games'] = pianoGamesModule.router;

  // People on several screens who stay together while activities change. The apps bring the activities.
  // Saved in household/state/gatherings/, one file for each. __docs/reference/gathering/README.md
  const gatherings = createGatheringsModule({
    activities: chessRuntime.gatheringActivities(),
    directory: () => configService.getHouseholdPath('state/gatherings', householdId),
    publish: message => eventBus.broadcast('gathering', message),
    scheduleEvery: (ms, task) => installationClock.every(ms, task),
    fromHome, now: installationClock.epoch, newId: () => crypto.randomUUID().slice(0, 12),
    logger: rootLogger.child({ module: 'gathering' }),
  });
  server?.once?.('close', () => gatherings.stop());
  v1Routers.gatherings = gatherings.router;

  // School router (banks/sessions + materials framework) is constructed below
  // after the shared content adapters have been registered.

  // Content-filter cascade (EDL + profile + override) for the Player's
  // useContentFilter hook. Curated policy from data/household/content-filter/,
  // machine-fetched EDLs from media/content-filter/.
  const contentFilterRuntime = await createContentFilterRuntime({
    configService, rootLogger, contentRegistry,
    aiGateway: scopedGateway(sharedAiGateway, { app: 'media', feature: 'content-filter-cards' }),
    // A filter worker's subtitles run hands back its Jev usage rows; the app records them.
    aiUsageLedger,
  });
  v1Routers['content-filter'] = contentFilterRuntime.router;

  // Provenance bumper: which streaming service a title is "from" (Watchmode,
  // looked up when a title plays). Policy in household/media/provenance.yml.
  v1Routers.provenance = createProvenanceRuntime({
    configService, rootLogger, contentRegistry,
    peekPlaybackStart: contentServices?.peekPlaybackStart ?? null,
    contentFilter: contentFilterRuntime.filterStatus,
    decisionGateway: scopedGateway(decisionGateway, { app: 'media', feature: 'provenance-judge' }),
  });

  const gamePlayers = createGamePlayers({
    householdId, configService, dataService, scopedAuth: scopedAuthRuntime, clock: installationClock.epoch,
    logger: rootLogger.child({ module: 'game-players' }),
  });
  const emulatorRuntime = createEmulatorRuntime({
    configService, rootLogger, eventBus,
    // Game memory states drive household effects (Super Mario Land's pipe room
    // darkens the garage); the zone LED controller stands down meanwhile.
    haGateway: householdAdapters?.has?.('home_automation') ? householdAdapters.get('home_automation') : null,
    lightingHold: fitnessServices?.ambientLedController ?? null,
    // ROM tickets (romTickets.mjs) must outlive a restart: a kiosk keeps its library for days.
    ticketSecret: grantSecret || null,
    mayStartFor: gamePlayers.mayStartFor, startableBy: gamePlayers.startableBy,
    personName: id => personDisplayName(configService.getUserProfile(id), id),
    deviceName: id => mediaHouse.screenRegistry.givenNameOf(id, householdId),
    fromHome, isPairedScreen: admittedStationRequest,
    // Asked for each start, so after `launch` below exists.
    startCheck: (req, start) => launch.startCheck(req, start),
    wasPlaying: play => arcadeGameSessionTracking.wasPlaying(play),
  });
  v1Routers.emulator = emulatorRuntime.router;

  // Eink router — renders panels for hardware e-paper displays (Seeed reTerminal).
  const { createEinkModule } = await import("../../__app_modules/household/screens/server/display-runtime.mjs");
  v1Routers.eink = await createEinkModule({ configService, householdId, dataService, mediaBasePath, rootLogger });

  // Config router - serves configuration to frontend
  const configApiYamlSource = new ConfigApiYamlSource({
    contentPrefixesPath: path.join(configService.getHouseholdPath(''), 'media', 'content-prefixes'),
    playerConfigPath: path.join(configService.getHouseholdPath(''), 'player', 'config'),
  });
  v1Routers.config = createConfigRouter({
    configQueryService: new ConfigQueryService({
      loadContentPrefixes: configApiYamlSource.loadContentPrefixes,
      loadPlayerConfig: configApiYamlSource.loadPlayerConfig,
      logger: rootLogger.child({ module: 'config-query' }),
    }),
    logger: rootLogger.child({ module: 'config-api' })
  });

  // DevProxy control routes (toggle proxy on/off)
  v1Routers.dev = devProxy.router;

  if (!mediaLibConfig?.host || !mediaLibConfig?.token) {
    // Half a connection is a mistake; none is a choice.
    rootLogger[mediaLibConfig?.host || mediaLibConfig?.token ? 'warn' : 'info']('mediaLibProxy.disabled', { reason: 'Missing host or token' });
  }

  // Calendar domain router
  v1Routers.calendar = createCalendarApiRouter({
    dataService,
    configService,
    logger: rootLogger.child({ module: 'calendar-api' })
  });

  // Hardware adapters (printer registry, TTS, MQTT sensors)
  const mqttUrl = configService.resolveServiceUrl('mqtt');
  const ttsApiKey = configService.getSecret('OPENAI_API_KEY') || '';

  // Parse URLs to extract host/port for adapters that need them
  const parseUrl = (url) => {
    if (!url) return { host: null, port: null };
    try {
      const parsed = new URL(url);
      return { host: parsed.hostname, port: parsed.port ? parseInt(parsed.port, 10) : null };
    } catch { return { host: null, port: null }; }
  };
  const mqtt = parseUrl(mqttUrl);

  const displayNameOf = id => configService.getUserProfile(id)?.display_name ?? id;
  // The demo household's virtual devices. Null everywhere else, and then the
  // adapters below connect to the household's broker and printers as they always do.
  const virtualHardware = createVirtualHardware({
    dataDir: configService.getDataDir(), configService, householdId, eventBus, busListens: () => !liveEnforced(),
    nameOf: displayNameOf,
    // Read when somebody looks, long after the trigger settings below are loaded.
    cards: () => ({ readers: nfcReaderLocations, ...triggerConfig.nfc }),
    school: () => schoolLifecycle.virtualConsole ?? null,
    screens: () => ({
      stateOf: (id) => sessionControlService.getSnapshot(id),
      steer: (id, action, value) => sessionControlService.transport(id, { action, value, commandId: crypto.randomUUID(), origin: { kind: 'device', id: 'virtual-remote' } })
        .catch((error) => rootLogger.warn('virtual_hardware.remote_failed', { screen: id, action, error: error.message })),
    }),
    logger: rootLogger.child({ module: 'virtual-hardware' }),
  });
  server?.once?.('close', () => virtualHardware?.close());

  // Build thermal printer registry from adapters.yml (multi-printer support)
  const hardwareLogger = rootLogger.child({ module: 'hardware' });
  const adaptersConfig = configService.getAllAdapterConfigs() || {};
  const printersConfig = adaptersConfig.thermal_printers || {};
  const printerDefaults = adaptersConfig.thermal_printer_defaults || {};

  // A printer with `power_switch: switch.x` is power cycled when it stops taking jobs.
  const printerSwitches = new Map();
  const printerScheduler = new NodeApplicationScheduler();
  const printerSelfHealing = new PrinterSelfHealing({
    switches: printerSwitches,
    printer: (name) => printerRegistry.get(name),
    sleep: (ms) => printerScheduler.wait(ms),
    logger: hardwareLogger,
  });
  const printerRegistry = new ThermalPrinterRegistry({
    logger: hardwareLogger,
    onPrinterDown: (event) => printerSelfHealing.onPrinterDown(event),
  });
  for (const [name, cfg] of Object.entries(printersConfig)) {
    if (!cfg?.host) {
      hardwareLogger.warn('thermalPrinter.skipNoHost', { name });
      continue;
    }
    const adapter = virtualHardware?.receiptPrinter ?? new ThermalPrinterAdapter(
      {
        host: cfg.host,
        port: cfg.port || 9100,
        timeout: cfg.timeout ?? printerDefaults.timeout ?? 5000,
        encoding: cfg.encoding ?? printerDefaults.encoding ?? 'utf8',
        codepage: cfg.codepage ?? printerDefaults.codepage ?? 'cp858',
        upsideDown: cfg.upsideDown ?? printerDefaults.upsideDown ?? true,
        feedOffsetDots: cfg.feed_offset_dots,
      },
      { logger: hardwareLogger }
    );
    // `fallback: [other]` routes a job this printer never took to the next one.
    printerRegistry.register(name, adapter, {
      isDefault: cfg.default === true,
      fallback: Array.isArray(cfg.fallback) ? cfg.fallback : (cfg.fallback ? [cfg.fallback] : []),
    });
    if (cfg.power_switch) {
      printerSwitches.set(name, new HomeSwitchPrinterPower({
        gateway: () => (householdAdapters?.has?.('home_automation') ? householdAdapters.get('home_automation') : null),
        entityId: cfg.power_switch,
      }));
    }
  }

  const registeredPrinters = printerRegistry.list();
  if (registeredPrinters.length > 0) {
    const summary = registeredPrinters
      .map(p => `${p.name} (${p.host}:${p.port}${p.isDefault ? ', default' : ''}${p.fallback?.length ? `, then ${p.fallback.join(' > ')}` : ''})`)
      .join(', ');
    hardwareLogger.info('thermalPrinter.registered', { count: registeredPrinters.length, summary });
  } else {
    hardwareLogger.info('thermalPrinter.noneConfigured');
  }

  // Party Games buzzers ride the same MQTT selector adapter as fitness selectors.
  const handlePartyGamesBuzz = makeBuzzerSelectHandler(broadcastEvent, gamingModule.observability, undefined, { inputSource: 'mqtt-selector' });

  // A mixed installation must never bridge a household topic through the ambient broker.
  // Read once: opening or closing the broker connections takes a restart.
  const legacyMqtt = !liveEnforced();
  const householdInputs = new Map();
  const unavailableInputs = [];
  if (enableMqtt && scopedAuthRuntime && !legacyMqtt) {
    const registry = mqttCredentialVerifier({ configService, dataService });
    for (const id of scopedHouseholds) {
      let inputs;
      try {
        inputs = await createHouseholdMqttInputs({
          householdId: id, configService, registry, catalog: scopedAuthRuntime.catalog, accessService: scopedAuthRuntime.accessService, contractsReady: scopedAuthRuntime.contractsReady, logger: hardwareLogger,
          partySelectors: buzzersToSelectors(configService.getHouseholdAppConfig(id, 'party-games')?.buzzers),
          memberFor: (hid, personId) => scopedAuthRuntime.directory.member(hid, personId),
          broadcast: frame => eventBus.broadcastScoped(frame),
        });
        if (rollout.available()) startRuntime(() => inputs.start());
        householdInputs.set(id, inputs);
      } catch {
        inputs?.close();
        unavailableInputs.push({ channel: 'mqtt', householdId: id, reason: 'broker_authority_unavailable' });
        hardwareLogger.warn?.('mqtt.scope.unavailable', { householdId: id });
      }
    }
    server?.once?.('close', () => { for (const inputs of householdInputs.values()) inputs.close(); });
  }
  const hardwareAdapters = createHardwareAdapters({
    mqtt: {
      connect: virtualHardware?.mqttConnect,
      host: legacyMqtt ? mqtt.host || '' : '',
      port: mqtt.port || 1883,
      logsPath: mediaBasePath ? `${mediaBasePath}/logs` : null
    },
    tts: {
      apiKey: ttsApiKey,
      model: 'tts-1',
      defaultVoice: 'alloy'
    },
    // NOTE: the USB-scanner-over-MQTT barcode ingest is retired. The barcode scan
    // pipeline is now fed by the BLE barcode-relay (see the "Barcode scan pipeline"
    // block later in this file), so no MQTT barcode adapter config is passed here.
    onMqttMessage: (payload) => {
      // Broadcast MQTT sensor messages to WebSocket clients
      broadcastEvent({ topic: 'sensor', ...payload });
    },
    selectors: [
      ...((configService.getHouseholdAppConfig(householdId, 'fitness') || {}).selectors || []),
      ...buzzersToSelectors((configService.getHouseholdAppConfig(householdId, 'party-games') || {}).buzzers),
    ],
    onSelectorSelect: (selection) => {
      if (selection?.equipmentId === 'party-games') {
        if (selection.userId) handlePartyGamesBuzz(selection);
        return;
      }
      // selection: { selectorId, equipmentId, userId, action }
      broadcastEvent({ topic: 'rider_select', ...selection });
    },
    aiUsageLedger,
    logger: hardwareLogger
  });

  // Speech capability (__docs/reference/speech/README.md): the household voice
  // as cached clips, for screens with no voice of their own (the Portal).
  const speechOpenAiKey = configService.getSystemAuth?.('openai', 'api_key') || ttsApiKey || '';
  const speechModule = createSpeechModule({
    config: configService.getHouseholdAppConfig(householdId, 'speech'),
    // Its own client: `hardwareAdapters.ttsAdapter` is only built when an
    // httpClient is passed, which it is not, so it is always null here.
    // The OpenAI key lives in system auth (`openai.yml api_key`), as the
    // integration loader reads it; the `OPENAI_API_KEY` secret is a fallback.
    openaiSpeechClient: speechOpenAiKey
      ? createTTSAdapterInstance({ apiKey: speechOpenAiKey, httpClient: new HttpClient({ logger: rootLogger.child({ module: 'speech-openai' }) }), aiUsageLedger, logger: rootLogger.child({ module: 'speech-openai' }) })
      : null,
    httpClient: new HttpClient({ logger: rootLogger.child({ module: 'speech-http' }) }),
    secret: (name) => configService.getSecret(name) || null,
    clipRoot: mediaBasePath ? `${mediaBasePath}/speech/clips` : null,
    spendPath: configService.getHouseholdPath('speech/spend'),
    timezone: configService.getTimezone?.() || null,
    logger: rootLogger.child({ module: 'speech' }),
  });
  v1Routers.speech = speechModule.router;

  // Audio mix capability (__capabilities/audio-mix): each screen's Master and
  // channel levels, held here so the phone can read and set them. Its routes
  // mount under /api/v1/device (createDeviceApiRouter below).
  const audioMix = createAudioMixModule({
    configService,
    eventBus,
    householdId,
    logger: rootLogger.child({ module: 'audio-mix' }),
  });

  // Attach the printer registry so routers can resolve printers by location
  hardwareAdapters.printerRegistry = printerRegistry;

  // Initialize MQTT sensor adapter if configured and enabled
  if (enableMqtt && hardwareAdapters.mqttAdapter?.isConfigured()) {
    // Load equipment with vibration sensors for MQTT topic mapping
    const fitnessConfig = configService.getHouseholdAppConfig(householdId, 'fitness') || {};
    const equipment = fitnessConfig.equipment || [];
    if (hardwareAdapters.mqttAdapter.init(equipment)) {
      rootLogger.info('mqtt.initialized', {
        sensorCount: hardwareAdapters.mqttAdapter.getStatus().sensorCount,
        topics: hardwareAdapters.mqttAdapter.getStatus().topics
      });
    }
  } else if (!enableMqtt) {
    rootLogger.info('mqtt.disabled', { reason: 'disabled for this environment' });
  } else if (legacyMqtt && mqtt.host) {
    rootLogger.warn?.('mqtt.disabled', { reason: 'MQTT configured but adapter not initialized' });
  }

  // Initialize MQTT selector adapter if configured and enabled
  if (enableMqtt && hardwareAdapters.selectorAdapter?.isConfigured()) {
    if (hardwareAdapters.selectorAdapter.init()) {
      rootLogger.info('selector.mqtt.initialized', {
        topics: hardwareAdapters.selectorAdapter.getStatus().topics,
      });
    }
  }

  // Barcode ingress (gatekeeper → queue/play/open → TV-wake) now routes through
  // the unified trigger pipeline (TriggerDispatchService, wired below once it
  // exists) rather than the retired BarcodeScanService. This block still owns
  // every barcode-modality derivation (scanner device map, screen→display
  // scripts, screen→device map) and builds the ContentDispatcher those
  // derivations feed; the BLE relay itself is wired further down, after
  // createTriggerApiRouter() hands back a live triggerDispatchService.
  // Known screens, so a content device without a screen_path fuzzy-matches one
  // (office-tv → /screen/office) before falling back to living-room. One
  // resolver serves the barcode screen→device map below and the device
  // builder, so a scan and a load agree on which device owns which screen.
  let knownScreens = [];
  try {
    const { entries } = await new FilesystemScreensRepository({ householdDir, logger: rootLogger })
      .listScreenDocuments();
    knownScreens = entries
      .filter(({ document }) => document)
      .map(({ id, document }) => ({ id: document.screen || id, route: document.route }));
  } catch (err) {
    rootLogger.warn('devices.screens.list_failed', { error: err?.message });
  }
  const screenAddressResolver = new ScreenAddressResolver({ screens: knownScreens });

  let barcodeContentDispatcher = null;
  let barcodeScreenBroadcast = null;
  // Starts a woken screen at its default volume. Built with wakeAndLoadService, further down.
  let wakeVolume = null;
  let barcodeLogger = null;
  let barcodeKnownScanners = [];
  let barcodePersistDir = null;
  // Every name a legacy positional code can carry in its FIRST segment. Hoisted
  // out of the block below so the scan-dispatch wiring can check it against the
  // prefix registry — `ScanCode` imports nothing and cannot read config, so
  // composition is the first place both lists exist at once.
  let barcodeScreenNames = [];
  {
    const barcodeConfig = configService.getHouseholdAppConfig(householdId, 'barcode') || {};
    const barcodeDevicesConfig = configService.getHouseholdDevices(householdId) || {};

    // Scanner device map (barcode-scanner type — now the BLE relay device).
    const scannerDeviceConfig = {};
    const barcodeDevices = barcodeDevicesConfig.devices || {};
    for (const [id, device] of Object.entries(barcodeDevices)) {
      if (device.type === 'barcode-scanner') scannerDeviceConfig[id] = device;
    }

    // Screen topic → display on_script map, for TV wake on approved content.
    const haGateway = householdAdapters?.has?.('home_automation') ? householdAdapters.get('home_automation') : null;
    const screenDisplayScripts = {};
    for (const [id, device] of Object.entries(barcodeDevices)) {
      const topic = device.content_control?.topic;
      const displays = device.device_control?.displays;
      // A device with several screens is not switched on for this: its load goes to the screen that is on.
      if (topic && displays && !device.screens) {
        const scripts = Object.values(displays)
          .filter(d => d.on_script)
          .map(d => d.on_script);
        if (scripts.length > 0) screenDisplayScripts[topic] = { deviceId: id, scripts };
      }
    }

    // Screen → deviceId map (was built later, near wakeAndLoadService, for
    // BarcodeScanService.setLoadFallback; now built here so ContentDispatcher's
    // loadFallback can close over it directly). Reuses the same device config
    // source (getHouseholdDevices) the scanner map above reads from.
    // A declared screen_path claims its screen first; a content device without
    // one takes its fuzzy-matched screen only if nobody declared it. The
    // living-room default never claims a screen here.
    const screenToDevice = {};
    for (const [id, device] of Object.entries(barcodeDevices)) {
      const screenPath = device.screen_path; // e.g. "/screen/living-room"
      if (screenPath) {
        const screenName = screenPath.replace(/^\/screen\//, '');
        screenToDevice[screenName] = id;
      }
    }
    for (const [id, device] of Object.entries(barcodeDevices)) {
      if (device.screen_path || !device.content_control) continue;
      const matched = screenAddressResolver.match({ id, location: device.location });
      if (matched && !screenToDevice[matched.name]) screenToDevice[matched.name] = id;
    }

    barcodeLogger = rootLogger.child({ module: 'barcode' });

    // The device with several screens a code names (by its screen address or its topic), or null.
    const severalScreens = (targetScreen) => {
      const id = screenToDevice[targetScreen]
        ?? Object.keys(barcodeDevices).find((key) => barcodeDevices[key].content_control?.topic === targetScreen);
      return deviceScreens.mainOf(id) ? id : null;
    };
    const topicOf = (targetScreen) => {
      const id = severalScreens(targetScreen);
      const page = id && deviceScreens.pageOf(id);
      return page ? configService.getDeviceConfig(page, householdId)?.content_control?.topic ?? page : targetScreen;
    };

    barcodeScreenBroadcast = (targetScreen, payload) => broadcastEvent({ topic: topicOf(targetScreen), ...payload, source: 'barcode', targetScreen });

    // NOTE: `wakeAndLoadService` is declared later in this same function
    // (createApp) via createWakeAndLoadService(); this closure only reads it
    // when invoked (on an ack-timeout fallback), by which point it is
    // assigned. Mirrors the deferred-binding pattern the old
    // BarcodeScanService.setLoadFallback() wiring used.
    barcodeContentDispatcher = new ContentDispatcher({
      screenBroadcast: barcodeScreenBroadcast,
      waitForAck: (predicate, timeoutMs) => eventBus.waitForMessage(predicate, timeoutMs),
      // The load itself finds the main screen, and can tell whether it arrived.
      loadOnly: (targetScreen) => severalScreens(targetScreen) !== null,
      loadFallback: async (targetScreen, query) => {
        const deviceId = severalScreens(targetScreen) ?? screenToDevice[targetScreen];
        if (!deviceId) return;
        return wakeAndLoadService.execute(deviceId, query, { sendKind: 'scan' });
      },
      onContentApproved: async (targetScreen) => {
        const display = screenDisplayScripts[targetScreen];
        if (!display || !haGateway) return;
        const turnOn = async () => {
          for (const scriptId of display.scripts) {
            try {
              const result = await haGateway.callService('script', 'turn_on', { entity_id: scriptId });
              // The gateway reports failure as { ok: false, error } rather than throwing.
              if (result?.ok === false) throw new Error(result.error || 'HA service call failed');
              barcodeLogger.info?.('trigger.ingress.barcode.display.on', { targetScreen, scriptId });
            } catch (err) {
              barcodeLogger.warn?.('trigger.ingress.barcode.display.failed', { targetScreen, scriptId, error: err.message });
            }
          }
        };
        // A scan while the server still starts only lights the screen.
        await (wakeVolume ? wakeVolume.wake(display.deviceId, turnOn) : turnOn());
      },
      logger: barcodeLogger,
    });

    barcodeKnownScanners = Object.keys(scannerDeviceConfig);
    barcodePersistDir = barcodeConfig.persistence?.dir;
    // Both sources a `<screen>:<source>:<id>` code can name: the screen-path
    // slug and the content-control broadcast topic.
    barcodeScreenNames = [...new Set([
      ...Object.keys(screenToDevice),
      ...Object.keys(screenDisplayScripts),
      ...Object.values(barcodeDevices).map((d) => d.content_control?.topic).filter(Boolean),
    ])];

    rootLogger.info('barcode.dispatcher.ready', {
      scanners: barcodeKnownScanners,
      actions: barcodeConfig.actions || ['queue', 'play', 'open'],
    });
  }

  rootLogger.info('hardware.initialized', {
    printers: printerRegistry.list(),
    tts: hardwareAdapters.ttsAdapter?.isConfigured() || false,
    mqtt: hardwareAdapters.mqttAdapter?.isConfigured() || false,
    barcode: !!barcodeContentDispatcher // unified-trigger-pipeline-fed (USB/MQTT ingest retired)
  });

  // Gratitude domain router - gratitude card canvas renderer
  let createGratitudeCardCanvas = null;
  try {
    const { createGratitudeCardRenderer } = await import("../../__app_modules/personal/gratitude/server/rendering.mjs");
    const { GratitudePrintPresentationService } = await import("../../__app_modules/personal/gratitude/server/print-presentation.mjs");
    const householdId = configService.getDefaultHouseholdId();
    const presentation = new GratitudePrintPresentationService({
      gratitude: gratitudeServices.gratitudeService,
      resolveGroupLabel: (userId) => userService.resolveGroupLabel(userId),
      clock: { now: () => Date.now() },
      random: Math.random,
      counts: { gratitude: 2, hopes: 2 },
    });
    const renderer = createGratitudeCardRenderer({
      getSelectionsForPrint: () => presentation.prepare(householdId),
      fontDir: configService.getPath('font') || `${mediaBasePath}/fonts`
    });
    createGratitudeCardCanvas = renderer.createCanvas;
  } catch (e) {
    rootLogger.warn?.('gratitude.canvas.import_failed', { error: e.message });
  }

  v1Routers.gratitude = createGratitudeApiRouter({
    gratitudeServices,
    configService,
    broadcastToWebsockets: broadcastEvent,
    createGratitudeCardCanvas,
    printerRegistry: hardwareAdapters.printerRegistry,
    logger: rootLogger.child({ module: 'gratitude-api' })
  });

  // Household economy — per-user wallets, earn/deposit, metered spend sessions.
  // `economyApi` is created earlier (above the content routers) so its
  // economyService can back the play /log earn-hook; here we only mount the router.
  v1Routers.economy = economyApi.router;

  // Automotive — the vehicle record system (trips, maintenance, fuel, glove
  // box). Reads the history tree the relay above writes, plus hand-entered
  // records under household/automotive/. Same `vehicles` config as the relay,
  // so both agree on where trips live.
  v1Routers.automotive = createAutomotiveApi({
    configService,
    vehiclesConfig: configService.getHouseholdAppConfig(householdId, 'vehicles') || {},
    logger: rootLogger.child({ module: 'automotive-api' }),
  }).router;

  // Printer router — thermal printer control, multi-printer via optional {/:location} URL segment
  v1Routers.printer = createPrinterRouter({
    printerService: new PrinterControlService({
      fleet: hardwareAdapters.printerRegistry,
      readPrintOutcome,
      isAllowedImagePath: createPrintImagePolicy({ roots: [imgBasePath] }),
    }),
  });

  // QR Code renderer and router
  const { createQRCodeRenderer } = await import('#rendering/qrcode/QRCodeRenderer.mjs');
  const { createGenerateQRCode } = await import('#apps/qrcode/GenerateQRCode.mjs');
  const { QRCodeAssetAdapter } = await import('#adapters/qrcode/QRCodeAssetAdapter.mjs');
  const { createQRCodeRouter } = await import("./4_api/v1/routers/qrcode.mjs");
  const qrcodeRenderer = createQRCodeRenderer({ mediaPath: mediaBasePath });
  // Resolve default barcode target screen from devices config
  const _qrDeviceConfig = configService.getHouseholdDevices(householdId) || {};
  const _qrDevices = _qrDeviceConfig.devices || {};
  const _qrDefaultScreen = Object.values(_qrDevices)
    .find(d => d.type === 'barcode-scanner')?.target_screen || null;
  const qrcodeLogger = rootLogger.child({ module: 'qrcode' });
  const qrcodeInternalBaseUrl = _qrDeviceConfig.daysideHostInternal
    || _qrDeviceConfig.daysideHost
    || `http://localhost:${process.env.PORT || 3111}`;
  const generateQRCode = createGenerateQRCode({
    renderer: qrcodeRenderer,
    createContentExpression: (value) => new ContentExpression(value),
    knownCommands: KNOWN_COMMANDS,
    contentIdResolver: contentServices.contentIdResolver,
    contentCatalog: contentServices.contentCatalog,
    assetGateway: new QRCodeAssetAdapter({
      mediaPath: mediaBasePath,
      defaultLogoPath: `${mediaBasePath}/img/buttons/play.svg`,
      internalBaseUrl: qrcodeInternalBaseUrl,
      logger: qrcodeLogger,
    }),
    defaultScreen: _qrDefaultScreen,
    logger: qrcodeLogger,
  });

  v1Routers.qrcode = createQRCodeRouter({
    generateQRCode,
    contentExpression: ContentExpression,
    logger: qrcodeLogger,
  });

  // Catalog PDF router
  const { createGenerateCatalog } = await import("../../__capabilities/content-catalog/server/application/catalog/GenerateCatalog.mjs");
  const { HttpCatalogListSource } = await import('#adapters/catalog/HttpCatalogListSource.mjs');
  const { renderCatalogPdf } = await import("../../__capabilities/content-catalog/server/rendering/catalog/renderCatalogPdf.mjs");
  const { createCatalogRouter } = await import("../../__capabilities/content-catalog/server/api/catalog.mjs");
  v1Routers.catalog = createCatalogRouter({
    generateCatalog: createGenerateCatalog({
      createContentExpression: (value) => new ContentExpression(value),
      listSource: new HttpCatalogListSource({ baseUrl: qrcodeInternalBaseUrl }),
      generateQRCode,
      renderPdf: renderCatalogPdf,
      logger: rootLogger.child({ module: 'catalog' }),
    }),
    contentExpression: ContentExpression,
    logger: rootLogger.child({ module: 'catalog' }),
  });

  // Nutribot report renderer (canvas-based PNG generation)
  const nutribotReportRenderer = await createNutribotReportRenderer({ configService, rootLogger });

  // Fitness receipt renderer (canvas-based PNG generation)
  const { createFitnessReceiptCanvas } = await createFitnessReceiptRuntime({ fitnessServices, householdId, userService, configService, mediaBasePath, rootLogger });

  // One playable authority is shared by Fitness, Piano, School, and Agents.
  // It owns the ProviderFitnessContentCatalog boundary and its caches.
  const fitnessPlayableModule = createFitnessPlayableModule({
    configService,
    fitnessConfig: loadFitnessConfig(householdId),
    contentRegistry,
    contentQueryService: contentServices.contentQueryService,
    logger: rootLogger.child({ module: 'fitness-playable' }),
  });
  const { fitnessConfigService, fitnessPlayableService } = fitnessPlayableModule;

  // Piano kiosk API — per-user studio, preferences, lesson progress, and
  // course video progress. Composition root: build the persistence adapter +
  // PianoContainer (persistence + the two course algorithms), inject the
  // container into the thin router. fitnessPlayableService provides Plex
  // enrichment for the /courses/:id/playable + /courses/progress endpoints.
  const { router: pianoRouter, sheetMusicAdminService, pianoStudioDatastore, composerSongStore, pianoContainer, pianoGameBudgetService, pianoDayActivity, pianoChallengeProfileService, schoolPianoChallengeCompletionService, schoolTeacherGate, pianoAttemptStore, pianoPieceLog, pianoMedallionLog } = await createPianoModule({
    pianoStation: pianoStationResolver(pairAhead?.screenOf, sharedScreenPolicy.sharedScreenAreas),
    practiceAuthority: {
      current: authority => screenGrants.current(authority),
      contactFor: deviceId => screenGrants.contactFor(deviceId),
      pairFor: screenPairs.answer,
    },
    configService, userService, rootLogger, contentRegistry, householdId, contentPath, fitnessPlayableService, contentServices, eventBus, shortId, pianoBoardGameDayService, PianoConfigProjection,
    legitDecisionGateway: scopedGateway(decisionGateway, { app: 'piano', feature: 'lesson-legit-notes' }),
    segmentDecisionGateway: scopedGateway(decisionGateway, { app: 'piano', feature: 'sheetmusic-segments' }),
    moodDecisionGateway: scopedGateway(decisionGateway, { app: 'piano', feature: 'learn-mood' }),
    schoolLearnerDirectory: { listLearners: () => schoolLearnerDirectory.listLearners() },
    onEvidenceChanged: onEarningsEvidenceChanged,
    installedLibrary: starterLibrary?.installedLibrary ?? null,
    // Key-mash `notify` action: one household push through NotificationService.
    sendMashNotice: createPushSender({ notificationService: notificationStack.notificationService, category: 'household_alert', source: 'piano-mash', recipient: (target) => recipientForNotifyService(target) }),
  });
  v1Routers.piano = pianoRouter;
  registerPianoLessonExpectationHarvester({
    harvesterServices, contentServices, contentRegistry, configService, rootLogger,
  });

  // School (portal homeschool): banks from data/content/school/{subject}/quizzes/, per-user
  // append-only attempt log under data/users/{id}/apps/school/attempts/, plus
  // the materials framework (catalog + per-unit progress/quiz gates).
  const { schoolDatastore, schoolFullConfig, schoolSessionResultArtifacts, schoolLearnerDirectory, schoolAcademicPeriods, schoolMilestoneStore, schoolEnrichmentLog, schoolService, schoolLearningEvidence, schoolLearningLoop, getLearningProgress, getInstructionalInsights, recordLearningReflection } = await createSchoolLearningRuntime({ configService, userService, householdId, rootLogger, schoolTeacherGate, get schoolTeacherNotes() { return schoolTeacherNotes; }, contentPath, scopedGateway, get sharedAiGateway() { return sharedAiGateway; }, get schoolLifecycle() { return schoolLifecycle; }, });
  // The shared exercise-reference corpus (~1,296 exercises, 38 muscle essays, 29
  // equipment records). TWO products read it: Fitness (browse/build/run, plus
  // SaveWorkout's existence check) and School (the anatomy shelf, which projects
  // the muscle essays into learning-catalog lessons). It is constructed HERE,
  // ahead of both, because it parses a ~2.8 MB manifest once and serves everything
  // from memory — a second instance would double that for no benefit. A missing
  // manifest degrades to an empty corpus rather than failing boot.
  const exerciseLibrary = new YamlExerciseLibraryRepository({
    indexPath: configService.getHouseholdPath('fitness/exercise-index.yml'),
    expected: ['fitness', 'school'].some(app => configService.getHouseholdAppConfig(householdId, app)),
    logger: rootLogger.child({ module: 'exercise-library' })
  }).load();
  // The authored Catalog is a School capability shared by web, print, and
  // calculator surfaces. It is composed before—and independently of—the
  // optional SchoolCalc device product.
  // The optional installed starter lesson. It reads through the Starter Library's live review gate.
  const { InstalledLearningCatalogRepository, createInstalledSchoolRuntime } = await import('../../__app_modules/learning/school/server/adapters-installed-school.mjs');
  const installedSchool = starterLibrary?.installedLibrary ? new InstalledLearningCatalogRepository({
    library: starterLibrary.installedLibrary, withCurrentPolicy: starterLibrary.reviewUpdates.withCurrentPolicy,
  }) : null;
  const { schoolCatalog, flashcardStudy, flashcardAssets, cardLadderConfig, cardLadderStore, cardLadderTitleFor, cardLadderStudy, cardLadderTest, cardLadderTuning, openCatalogLearningSession, offerCatalogQuizRemediation, issueContinuationCode, schoolSurfaces, getSchoolScreenConfig, schoolCalc, schoolMaterialProgressStore, getMaterialCatalog, getMaterialUnits, getMaterialProgressSummary } = await createSchoolCatalogRuntime({ installedSchool, configService, householdId, schoolLearnerDirectory, exerciseLibrary, rootLogger, schoolService, schoolTeacherGate, schoolFullConfig, dataDir, scopedGateway, get sharedAiGateway() { return sharedAiGateway; }, get decisionGateway() { return decisionGateway; }, schoolDatastore, agentUsageRecorder, notificationStack, server, enableScheduler, schoolLearningLoop, householdDir, getLearningProgress, schoolLearningEvidence, SchoolUserVideoProgressStore, contentRegistry, NodeAsyncScheduler });

  // Sentence Ladder mounts under School at /api/v1/school/sentence-ladder.
  // /language remains a deprecated compatibility alias. Corpora live in
  // data/content/language/, per-user
  // progress + append-only log under data/users/{id}/apps/school/language/,
  // audio + recordings on the media mount. The timezone is passed rather than
  // a fixed offset so the 4am study-day boundary survives DST.
  // In memory by design: a restart loses presence, which the gate resolves to
  // `hindered` (the safe direction), and the next APK heartbeat restores it.
  const presenceStore = new PresenceStore({
    logger: rootLogger.child({ module: 'device-presence' })
  });
  {
    // A misspelled role fails OPEN (correct), but silently — which is the very
    // failure mode the design rejects: "the control stops working and nobody
    // finds out". Say so at boot.
    const cfg = configService.getHouseholdAppConfig(null, 'school')?.gate;
    for (const d of cfg?.devices || []) {
      if (!ROLE_SEVERITY[d?.role]) {
        rootLogger.warn('school.gate.role-unknown', {
          role: d?.role, mac: d?.mac, known: Object.keys(ROLE_SEVERITY),
        });
      }
    }
  }

  // Physical parental gate: the Portal APK reports Bluetooth presence, and
  // School obeys. Required devices come from school.yml `gate.devices`; with
  // none configured the gate resolves open, so a household that has not opted
  // in is never locked out. Failure direction is "cannot confirm -> hindered"
  // (see 2_domains/school/accessGate.mjs).
  // Read PER RESOLUTION, not once at boot. Household app config is boot-cached,
  // so a gate misfiring at 8pm would otherwise need a container restart to
  // relieve — the worst possible recovery story for a control that will
  // sometimes be wrong. `gate.force: open|closed|auto` is the parent's lever.
  const { schoolStudyGrants, schoolReelGrants, schoolCubeGrants, schoolBookGrants, schoolBookPanelGrants, schoolLaunchPreviewTokens, schoolDebriefGrants, schoolGratitudeGrants, languageReelService, rubiksCubeService, languageTranscription, languageStudyService } = await createSchoolLanguageRuntime({ configService, rootLogger, jwtSecret: grantSecret, PANEL_BOOK_GRANT_TTL_MS, createLanguageTranscriptionService, scopedGateway, get sharedAiGateway() { return sharedAiGateway; }, get decisionGateway() { return decisionGateway; }, schoolFullConfig, eventBus, presenceStore });
  // School lifecycle (+ its report/print-service/router mounting) moved
  // further down this function (Task 13) — it now depends on the real,
  // household-level DoNow service, which itself depends on seams
  // (`wakeAndLoadService`, home-automation adapters, the playback-hub
  // container) that don't exist yet at this point in boot. See "School
  // physical console" below, right after `donow` is constructed.

  // Strava webhook enrichment (provider-agnostic webhook, Strava adapter)
  let fitnessStateGatesProducer = null;
  // Only bind the observation to the configured garage. Never infer a fleet id from a room name.
  const garageDevice = parentalSupervision.configuration?.garage_device_id;
  let garagePublisher;
  const observeSpeaker = reachable => {
    if (!garageDevice) return;
    garagePublisher ??= ActivityPublisher(deviceLivenessService.activityService,{deviceId:garageDevice,slot:'garage-speaker'});
    garagePublisher.replace([],{speaker:{reachable}});
  };
  const { fitnessInstruction, stravaEnrichmentService, stravaReconciliationService, stravaSyncHealth, adminIntervention, identityRelay: fitnessIdentityRelay, saveRecordedWorkout } = await createFitnessApiRuntime({ observeSpeaker, installedLibrary: starterLibrary?.installedLibrary ?? null, onEvidenceChanged: onEarningsEvidenceChanged, makePushSender: (options) => createPushSender({ notificationService: notificationStack.notificationService, ...options }), peopleDirectory, parentalSupervision:parentalSupervision.enabled?{service:parentalSupervision.service,garageDeviceId:parentalSupervision.configuration.garage_device_id,scopeId:parentalSupervision.configuration.scope_id,verifyScan:parentalSupervision.verifyScan}:null, createSchoolLearnerDirectory, stateGatesModule, get fitnessStateGatesProducer() { return fitnessStateGatesProducer; }, configService, rootLogger, axios, NodeApplicationScheduler, get householdAdapters() { return householdAdapters; }, userService, harvesterServices, v1Routers, eventBus, loadFitnessConfig, householdId, exerciseLibrary, fitnessServices, userDataService, contentRegistry, contentServices, get createFitnessReceiptCanvas() { return createFitnessReceiptCanvas; }, hardwareAdapters, fingerprintProfileWriter, fitnessPlayableModule });
  // Household market (spending side): bind the ports composed after the
  // economy — state gates, printers, users, the garage fingerprint reader —
  // then start its sweeps and feed polling. Inert while `market.mode` is off.
  try {
    economyApi.market.bind({
      stateGates: stateGatesModule.container, householdId, printerRegistry, userService,
      parents: () => loadFitnessConfig(householdId)?.users?.admin || [],
      arcadeParent: gamePlayers.isParent,
      listUsers: () => [...(configService.getAllUserProfiles?.() ?? new Map()).keys()],
      identityRelay: fitnessIdentityRelay,
      // A school day off (any day-off tier) prices and gates like the weekend:
      // the market's `holiday` day type.
      dayTypeFor: (day) => {
        const schedule = configService.getHouseholdAppConfig(householdId, 'school')?.calendar ?? null;
        return schedule && schoolDayOffTier(day, schedule) ? 'holiday' : null;
      },
    });
    economyApi.market.start();
  } catch (error) {
    rootLogger.error('economy.market.unavailable', { error: error.message });
  }
  try {
    // The economy Admin's late ports: earn rules, and the other modules'
    // switches its rollout checklist reads (games.yml, emulator settings.yml,
    // the Fitness nav). What a learner is owed binds after the earnings runtime;
    // the ledger store (the one chosen at boot) is bound by createEconomyApi.
    economyApi.market.bindAdmin({
      earnRules: economyApi.earnRulesService,
      gamesConfig: () => configService.getHouseholdAppConfig(householdId, 'games'),
      emulatorSettings: emulatorSettingsReader({ configService }),
      fitnessNav: () => {
        const root = loadFitnessConfig(householdId) || {};
        const content = root.content || root.plex || root[root.content_source || 'plex'] || {};
        const menus = Array.isArray(content.app_menus) ? content.app_menus : [];
        return [...(Array.isArray(content.nav_items) ? content.nav_items : []), ...menus.flatMap((m) => (Array.isArray(m?.items) ? m.items : []))];
      },
    });
  } catch (error) {
    rootLogger.error('economy.admin.unavailable', { error: error.message });
  }

  supervisionIdentity=adminIntervention;

  // Home automation domain
  const taskerConfig = configService.getAppConfig('tasker') || {};
  const remoteExecConfig = configService.getAppConfig('remote_exec') || {};
  const homeAutomationAdapters = createHomeAutomationAdapters({
    // Config-driven HA adapter (use .has() to avoid NoOp)
    haGateway: householdAdapters?.has?.('home_automation') ? householdAdapters.get('home_automation') : null,
    tasker: {
      host: taskerConfig.host || '',
      port: taskerConfig.port || 1821
    },
    remoteExec: {
      host: remoteExecConfig.host || '',
      user: remoteExecConfig.user || '',
      port: remoteExecConfig.port || 22,
      privateKey: remoteExecConfig.privateKey || remoteExecConfig.private_key || '',
      knownHostsPath: remoteExecConfig.knownHostsPath || remoteExecConfig.known_hosts_path || ''
    },
    // The kiosk and tasker adapters cannot be built without an http client.
    httpClient: new HttpClient({ logger: rootLogger.child({ module: 'home-automation' }) }),
    logger: rootLogger.child({ module: 'home-automation' })
  });

  // Ambient brightness: HA illuminance sensors → per-zone eventbus topics → ArtMode dim.
  // ambient.yml lives under the household config dir → read via the household apps map.
  // Each zone (room) broadcasts its lux on its own topic; the screen config picks the
  // topic + curve for that room. See ambientZones.mjs.
  await startHomeAmbient({ configService, homeAutomationAdapters, rootLogger, eventBus, server });
  // Import FileIO functions for state persistence (replaces legacy io.mjs)
  // Reuse householdDir from earlier (line 157)
  const householdYamlDocuments = new HouseholdYamlDocumentStore({ householdDirectory: householdDir });
  const loadFile = householdYamlDocuments.load;
  const saveFile = householdYamlDocuments.save;
  // Directory listing for config that is split into grouped files (NFC tag
  // bindings: books.yml, cards.yml, …). Returns [] when the directory is absent
  // so a household still on the single-file layout loads unchanged.
  const yamlDirectoryCatalog = new FilesystemYamlDirectoryCatalog({ root: householdDir });
  const listDir = (relativePath) => yamlDirectoryCatalog.list(relativePath);

  const eventAggregationService = await createHomeEvents({ configService, dataService, rootLogger });

  v1Routers.home = createHomeAutomationApiRouter({
    adapters: homeAutomationAdapters,
    loadFile,
    saveFile,
    householdId,
    entropyService: entropyServices.entropyService,
    configService,
    eventAggregationService,
    immichAdapter: contentRegistry?.get?.('immich') || null,  // gallery source for /home/photo (eink)
    artAdapter,  // ArtMode collection resolver for /home/photo?collection=<name> (eink)
    logger: rootLogger.child({ module: 'home-automation-api' })
  });

  // Home-dashboard (unified dashboard API: config/state/history/toggle/scene).
  // Only mounted when a Home Assistant gateway is available.
  const homeDashboardRouter = createHomeDashboardApiRouter({
    haGateway: homeAutomationAdapters.haGateway,
    configService,
    logger: rootLogger.child({ module: 'home-dashboard-api' })
  });
  if (homeDashboardRouter) {
    v1Routers['home-dashboard'] = homeDashboardRouter;
  }

  // Playback Hub domain — wraps the kckern-playback-hub HTTP API + YAML config
  // datastore. Container starts the HubStatusBroadcaster long-running service
  // and is stopped on SIGTERM below.
  let playbackHubContainer = null;
  try {
    const playbackHubServices = await createPlaybackHubServices({
      configService,
      eventBus,
      logger: rootLogger.child({ module: 'playback-hub' }),
    });
    if (playbackHubServices) {
      playbackHubContainer = playbackHubServices.container;
      v1Routers['playback-hub'] = playbackHubServices.router;
      // The fleet bridge started before the hub existed: give it the hub's
      // queue so a speaker's session lists its tracks.
      getHubFleetBridge()?.attachQueueSource(playbackHubContainer.gateway);
      getHubFleetBridge()?.attachFeaturesSource(() => playbackHubContainer.gateway.features);
      const plex = contentRegistry.get('plex');
      if (plex) getHubFleetBridge()?.attachTrackCredits(
        hubTrackCredits(plex),
        contentServices.mediaDescriber ? hubTrackWords(plex, contentServices.mediaDescriber) : null,
        hubTrackTitles(plex),
      );
    }
  } catch (err) {
    rootLogger.error('playback-hub.bootstrap_failed', {
      error: err?.message,
      stack: err?.stack,
    });
  }

  // Audio intake — a phone streaming to the playback hub as a Bluetooth
  // speaker becomes the playable live item `intake:<id>`. Container starts the
  // IntakeObserver and is stopped on SIGTERM below.
  let intakeContainer = null;
  try {
    const intakeServices = await createIntakeServices({
      configService,
      eventBus,
      contentRegistry,
      // Built later in createApp: read only when a phone is routed/moved/stopped.
      screens: createIntakeScreens({
        wakeAndLoadService: () => wakeAndLoadService,
        sessionControlService: () => sessionControlService,
        deviceService: () => deviceServices?.deviceService,
      }),
      logger: rootLogger.child({ module: 'intake' }),
    });
    if (intakeServices) {
      intakeContainer = intakeServices.container;
      v1Routers['intake'] = intakeServices.router;
    }
  } catch (err) {
    rootLogger.error('intake.bootstrap_failed', {
      error: err?.message,
      stack: err?.stack,
    });
  }

  // Device registry domain
  const devicesConfig = configService.getHouseholdDevices(householdId);
  // dayside_host is the callback URL for this app - derive from app port or device config
  const appPort = configService.getAppPort();
  // `daylightHost` is the key the household file carried before the rename: still read, so a file not yet
  // moved to `daysideHost` keeps its device-reachable address instead of falling back to this server's loopback.
  const daysideHost = devicesConfig.daysideHost || devicesConfig.daylightHost || `http://localhost:${appPort}`;
  const deviceServices = await createDeviceServices({
    devicesConfig: devicesConfig.devices || {},
    screenPages: configService.getScreenPages(householdId),
    offWaitsForOn: id => configService.getDevicesWithScreens(householdId).some(({ deviceId, playOn }) => deviceId === id && Boolean(playOn)),
    screenAddressResolver,
    haGateway: homeAutomationAdapters.haGateway,
    httpClient: axios,
    wsBus: eventBus,
    remoteExec: homeAutomationAdapters.remoteExecAdapter,
    daysideHost,
    configService,
    logger: rootLogger.child({ module: 'devices' })
  });

  // Screen presence → HA input_boolean (e.g. office_tv_active). Reads the
  // `presence:` block on each device in devices.yml. No-op if no device declares
  // one or the HA gateway is absent.
  createScreenPresenceService({
    presenceGateway: devicePresenceGateway,
    haGateway: homeAutomationAdapters.haGateway,
    devicesConfig: devicesConfig.devices || {},
    logger: rootLogger.child({ module: 'screen-presence' }),
  });

  // Play-time observation for devices declaring `arcade_session_observation: true`, plus
  // the always-available HTTP ingress used by self-reporting browser emulators.
  // Observation is the default; warning/termination behavior exists only when
  // games.yml explicitly selects `arcade_sessions.mode: enabled`. While no game
  // is in the foreground, each polled device costs one kiosk
  // REST call per device per interval — ADB is only consulted once the emulator
  // is actually in front, so an idle house is nearly free.
  const arcadeGameSessionTracking = createArcadeGameSessionTracking({
    activityService: deviceLivenessService.activityService,
    sendPush: createPushSender({ notificationService: notificationStack.notificationService, category: 'household_alert', source: 'arcade', recipient: (target) => recipientForNotifyService(target) }),
    devicesConfig: devicesConfig.devices || {},
    gamesConfig: configService.getHouseholdAppConfig(householdId, 'games'),
    gamesCatalog: dataService.household.read('gaming/retroarch/catalog'),
    arcadeOverlayConfig: configService.getHouseholdAppConfig(householdId, 'arcade-overlay'),
    configService,
    eventBus,
    httpClient: axios,
    daysideHost,
    haGateway: homeAutomationAdapters.haGateway,
    profileFor: (username) => userService.getProfile(username),
    // The household market prices arcade time (prepaid at the bank); sessions
    // it has no answer for fall back to the arcade's own grant ledger.
    grants: economyApi.market.arcadeGrants,
    timezoneFor: () => configService.getHouseholdTimezone(householdId),
    isParent: gamePlayers.isParent,
    sendFor: emulatorRuntime.sentGames.sendFor,
    onClosed: emulatorRuntime.sentGames.close,
    onSeen: emulatorRuntime.sentGames.seen,
    onStartFailed: failed => wakeAndLoadService.startFailed(failed),
    logger: rootLogger.child({ module: 'arcade-game-sessions' }),
  });
  await arcadeGameSessionTracking.start();
  server?.once?.('close', () => arcadeGameSessionTracking.stop());

  // Default-HOME watchdog for devices declaring `device_control.home.watch: true`:
  // an app update can clear the preferred HOME and leave the "Select a Home app"
  // chooser behind the kiosk's Home button. Repaired over ADB; see
  // __docs/reference/android/kiosk.md ("Default home watchdog").
  // Prod container only (the piano-bridge supervisor's gate): a dev backend reads
  // the same devices.yml and reaches the same devices over ADB.
  const homeActivityWatchdog = startHomeActivityWatchdog({
    isDocker,
    enableScheduler,
    devicesConfig: devicesConfig.devices || {},
    logger: rootLogger.child({ module: 'device-home-watchdog' }),
  });
  if (homeActivityWatchdog) server?.once?.('close', () => homeActivityWatchdog.stop());

  // HTTP surface: push ingress for surfaces that report their own lifecycle,
  // plus session and health reads. Present even when nothing is metered, so a
  // caller gets an explicit 503 rather than a 404 that looks like a typo.
  v1Routers['arcade-bluetooth'] = createArcadeBluetoothRuntime({
    devicesConfig,
    // For devices on the Android kiosk app, whose controller routes sit on the
    // control port behind its token. Audio-bridge devices need neither.
    configService,
    httpClient: axios,
    logger: rootLogger.child({ module: 'arcade-bluetooth-api' }),
  });

  v1Routers['arcade-game-sessions'] = createArcadeGameSessionsRouter({
    authorizeKioskAction:authorizeSupervisedAction?req=>authorizeSupervisedAction(req,req.query?.contentId??'arcade:menu'):null,
    recordObservation: arcadeGameSessionTracking.recordObservation,
    sessions: arcadeGameSessionTracking.sessions,
    trackers: arcadeGameSessionTracking.trackers,
    watchdog: arcadeGameSessionTracking.watchdog,
    sessionMonitor: arcadeGameSessionTracking.sessionMonitor,
    grantLedger: arcadeGameSessionTracking.grantLedger,
    grantArcadeGameTime: arcadeGameSessionTracking.grantArcadeGameTime,
    checkEligibility: arcadeGameSessionTracking.checkEligibility,
    summariseArcadeGameUsage: arcadeGameSessionTracking.summariseArcadeGameUsage,
    logger: rootLogger.child({ module: 'arcade-game-sessions-api' }),
    placements: arcadeGameSessionTracking.placements,
  });

  // Piano-power → tablet-screen authority. DS becomes the single writer for the
  // OFF side of the yellow-room tablet's FKB screen: piano OFF ⇒ screen OFF
  // (debounced + reconciled), piano OFF→ON edge ⇒ pulse screen ON. Disabled by
  // default (config `piano.screen_power_sync.enabled`); no-ops without HA/device.
  // Not a two-writer conflict with screen-presence: that device is not
  // presence-managed, and presence actuates HA input_booleans, not the backlight.
  getScreenOverrideService({ configService, householdId });
  createPianoScreenPowerSync({
    getScreenOverrideService,
    haGateway: homeAutomationAdapters.haGateway,
    sendPush: createPushSender({
      notificationService: notificationStack.notificationService,
      category: 'household_alert', source: 'piano-screen-authority',
      recipient: (target) => recipientForNotifyService(target),
    }),
    deviceService: deviceServices.deviceService,
    configService,
    householdId,
    logger: rootLogger.child({ module: 'piano-screen-authority' }),
  });

  // MIDI-note → tablet-screen wake. An always-on WS client of the tablet app's
  // piano note stream: playing the piano wakes the screen even when the WebView
  // is dark (so its own Web-MIDI/touch wake can't fire). Debounced; disabled by
  // default (config `piano.midi_wake.enabled`). Complements the power-edge wake in
  // PianoScreenAuthorityService — no two-writer conflict (that service force-OFFs
  // only when the piano is off, i.e. when there is no MIDI to wake on).
  const { pianoMidiWakeService } = createPianoMidiWake({
    getScreenOverrideService,
    deviceService: deviceServices.deviceService,
    configService,
    householdId,
    logger: rootLogger.child({ module: 'piano-midi-wake' }),
  });

  // Kiosk unsupervised-input friction (Portal, yellow-room tablet, …) →
  // State Gates. Republishes a per-device-per-day `kiosk.friction-score`
  // claim (corrected in place, strictly increasing sourceRevision) that the
  // installed `kiosk.friction-ok` gate/`kiosk.access` entitlement (fail_open)
  // read. `stateGatesModule`/`kioskFrictionStateGatesPrincipal` are wired
  // above alongside `producerPrincipals`. windowMs AND denialThreshold both
  // mirror the installed policy's `kiosk.friction-ok` gate (`lt 6`, in
  // installedStateGatesPolicy.mjs): 6 pings within 5 minutes. Keep all three
  // in step. Crossing the threshold starts a kiosk cooldown (built with the
  // shutdown service below, hence the late-bound variable); once a cooldown
  // holds the device, its window is emptied so the count starts over.
  let kioskCooldownService = null;
  const kioskFrictionLogger = rootLogger.child({ module: 'kiosk-friction-tracker' });
  const kioskFrictionTracker = new KioskFrictionTracker({
    ingress: stateGatesModule.ingress,
    householdId,
    principal: kioskFrictionStateGatesPrincipal,
    windowMs: 5 * 60 * 1000,
    denialThreshold: 6,
    // Detached: the friction-ping response does not wait for the lockout (its
    // Portal push can take the client timeout). A failed trip is not retried
    // until the score falls below the threshold and climbs back (deliberate:
    // no false alarms).
    onDenied: ({ deviceId, kind, score }) => {
      void (async () => {
        const record = await kioskCooldownService?.trip({ deviceId, kind, score });
        if (record) await kioskFrictionTracker.reset(deviceId);
      })().catch((error) => kioskFrictionLogger.warn('devices.kiosk-friction.on-denied-failed', { deviceId, kind, error: error.message }));
    },
    scheduler: new NodeApplicationScheduler(),
    logger: kioskFrictionLogger,
  });

  // Per-device "is a video playing" registry (excludes ArtMode scenes), fed by
  // the same `screen.presence` heartbeat. Read by the ambient scheduler.
  const screenContentTracker = new ScreenContentTracker({
    presenceGateway: devicePresenceGateway,
    logger: rootLogger.child({ module: 'screen-content' }),
  });
  screenContentTracker.start();

  // Transcode pre-warming for device loads
  const { prewarmService } = createTranscodePrewarmService({
    contentIdResolver: contentServices.contentIdResolver,
    contentCatalog: contentServices.contentCatalog,
    mediaProgressMemory: mediaProgressMemory,
    appBaseUrl: `http://localhost:${appPort}`,
    libraryKinds: libraryKindsReader(configService),
    openTitles: contentServices.openTitles,
    logger: rootLogger.child({ module: 'prewarm' })
  });

  // Command-handler liveness tracker — gates WS-first warm-switch on positive
  // proof a frontend command handler (useCommandAckPublisher) is mounted.
  const commandHandlerLivenessService = new CommandHandlerLivenessService({
    placeOf: id => deviceScreens.placeOf(id),
    presenceGateway: devicePresenceGateway,
    logger: rootLogger.child({ module: 'command-handler-liveness' }),
  });
  commandHandlerLivenessService.start();
  sessionControlService.setHandlerLiveness(commandHandlerLivenessService);
  handlerCapabilities.of = (id) => commandHandlerLivenessService.capabilitiesOf(id);
  handlerCapabilities.leftAt = (id) => commandHandlerLivenessService.leftAt(id);
  handlerCapabilities.lastGameWordsOf = (id) => commandHandlerLivenessService.lastGameWordsOf(id);

  const { wakeAndLoadService, hubSpeakerLoad, displayPowerCheck, wakeVolume: sharedWakeVolume } = createWakeAndLoadService({
    deviceService: deviceServices.deviceService,
    haGateway: homeAutomationAdapters.haGateway,
    devicesConfig: devicesConfig.devices || {},
    broadcast: broadcastEvent,
    eventBus,
    deviceScreens,
    screenPairs,
    prewarmService,
    sessionControlService,
    commandHandlerLivenessService,
    deviceLivenessService,
    playLedger,
    contentCatalog: contentServices.contentCatalog,
    games: createGameSending({
      configService, contentCatalog: contentServices.contentCatalog, players: gamePlayers, sentGames: emulatorRuntime.sentGames,
      // Asked for each send, so after `launch` below exists.
      authorizeStart: start => launch.launchService.authorizeStart(start),
      pageOf: id => deviceScreens.pageOf(deviceScreens.placeOf(id)),
      logger: rootLogger.child({ module: 'game-sending' }),
    }),
    // Media-app plays to a `speaker-*` device go to the hub's play command.
    sendHubCommand: playbackHubContainer?.sendHubCommand ?? null,
    refreshHubStatus: playbackHubContainer ? () => playbackHubContainer.broadcaster.refreshNow() : null,
    // "TV didn't turn on" — to the device's own HA target, through NotificationService.
    sendPush: createPushSender({
      notificationService: notificationStack.notificationService,
      category: 'household_alert', source: 'wake-and-load',
      recipient: (target) => recipientForNotifyService(target),
    }),
    logger: rootLogger.child({ module: 'wake-and-load' })
  });
  wakeVolume = sharedWakeVolume;

  // The one device fleet service: served by /api/v1/device below, and the
  // service Home Line holds the TV volume through (cap + shared boost window).
  // Power-off guard: a screen in a Home Line call is not switched off unless forced.
  const deviceFleetService = createDeviceFleetControlService({
    deviceServices, configService,
    callControl: { hasActive: hasActiveCall, forceEnd: forceEndCall },
    activityService: deviceLivenessService.activityService, sessionControlService,
    logger: rootLogger.child({ module: 'device-api' }),
  });
  const ambienceLogger = rootLogger.child({ module: 'ambience' });
  const ambienceRuntime = createAmbienceRuntime({
    catalog: new YamlAmbienceCatalog({ householdDir, logger: ambienceLogger }), artService, ambianceService,
    contentCatalog: contentServices.contentCatalog, savedQueryService, fleet: deviceFleetService,
    sessions: sessionControlService, tracker: screenContentTracker, wakeAndLoad: wakeAndLoadService,
    sendDisplay: (deviceId, ref, commandId) => sessionControlService.sendCommand(devicePresenceGateway.buildCommand({
      targetDevice: deviceId, commandId, command: 'display', params: { contentId: ref },
    })),
    hasActiveCall, vacationOff: async entity => (await homeAutomationAdapters.haGateway?.getState(entity))?.state === 'off',
    clock: Date, newId: () => crypto.randomUUID(), logger: ambienceLogger,
  });
  const ambienceRemote = await ambienceRuntime.configureRemote();
  const pianoLessonCalls = createPianoLessonCalls({ configService, deviceService: deviceServices.deviceService, broadcast: broadcastEvent, scheduler: new NodeApplicationScheduler(), logger: rootLogger.child({ module: 'piano-lesson-calls' }) });
  const pageVisits = pageVisitKind({
    announce: (deviceId, message) => broadcastEvent({ topic: HOMELINE_TOPIC(deviceId), ...message }),
    wakeScreen: async deviceId => { const device = deviceServices.deviceService.get(deviceId); if (device?.getCapabilities().deviceControl) await wakeVolume.wake(deviceId, () => device.powerOn()); },
    wait: ms => new NodeApplicationScheduler().wait(ms), logger: rootLogger.child({ module: 'instruct-visits' }),
  });
  callLeaseService = createCallLease({ notify: broadcastEvent, kinds: { ...homelineCallKinds, lesson: pianoLessonCalls.kind, visit: visitCallKind, 'page-visit': pageVisits }, deviceService: deviceServices.deviceService, wakeAndLoadService, volumeService: deviceFleetService, volumeHoldStore: createCallVolumeHoldStore({ configService }), deviceOf: id => deviceScreens.deviceOf(id), logger: rootLogger.child({ module: 'homeline-lease' }), clock: { now: () => Date.now() }, scheduler: new NodeApplicationScheduler() });
  setCallLeaseAuthority(callLeaseService);

  // ==========================================================================
  // DoNow — the household "start this, there, now" dispatch facade
  // (ops:docs/superpowers/specs/2026-07-30-household-donow-dispatch-design.md).
  // HOUSEHOLD-LEVEL (spec §2 decision 2), constructed here — AFTER
  // `wakeAndLoadService`, `homeAutomationAdapters` and `playbackHubContainer`
  // all exist, since three of its seven v1 surfaces delegate straight to
  // them. Mounts unconditionally, independent of `school.yml`'s lifecycle
  // gate — School (below) is one CONSUMER, not the owner.
  // ==========================================================================
  const donowLogger = rootLogger.child({ module: 'donow' });
  // `donowModule` itself is declared much earlier (right after `eventBus`) —
  // the WS message handler's `ingestFrontendLogs` tap closes over that SAME
  // variable and needs it in scope before this point runs; this is a
  // reassignment, not a re-declaration.
  try {
    const { createDonow } = await import("../../__app_modules/household/donow/server/composition/donow.mjs");
    donowModule = await createDonow({
      resolveAccessContext:parentalSupervision.enabled?(req,metadata)=>parentalSupervision.resolveContext(req,{targetDeviceId:parentalSupervision.configuration.surface_devices?.[metadata.surface],activityId:metadata.action?.contentId??metadata.action?.id??metadata.surface,learnerId:metadata.learnerId}):null,
      dispatchAuthority:parentalSupervision.enabled?createDoNowSupervisionAuthority(parentalSupervision):null,
      canRequestLegacyApproval:parentalSupervision.enabled?async({surface})=>(await parentalSupervision.service.decideActivity({deviceId:parentalSupervision.configuration.surface_devices?.[surface]})).allowed:null,
      configService,
      householdId,
      eventBus,
      thermalPrinterRegistry: printerRegistry,
      homeAutomationAdapters,
      wakeAndLoadService,
      playbackHubContainer,
      schoolService,
      // Per-device "is this screen playing": the living-room TV's occupancy.
      screenActivity: screenContentTracker,
      notificationService: notificationStack.notificationService,
      resolveApprover: recipientForNotifyService,
      logger: donowLogger,
    });
    v1Routers.donow = donowModule.router;
    // DoNow's action handler is NOT registered with the unauthenticated notification
    // action route yet: a kiosk on the same network could self-approve. Registered
    // once action presses carry device auth (rich-push plan, Task 7 ruling).
  } catch (err) {
    // Every surface DoNow wraps is independently optional-degrading; a throw
    // here means the composition module itself blew up (a coding error, not
    // a missing seam) — log loudly and leave the rest of the house booting,
    // same posture as `school.lifecycle.wiring-failed` below.
    donowLogger.error('donow.wiring-failed', { error: err.message });
  }

  // ==========================================================================
  // Share router — anything shared from the phone (Android share sheet), one
  // intake, routed to the app that owns that kind of thing. A shared video
  // link is fetched to the media temp folder and played on a screen, with
  // the provider's provenance scene following the real fetch.
  // __docs/reference/core/share.md. After wakeAndLoadService (it plays there).
  // ==========================================================================
  let shareTargets = [];
  try {
    const { createMediaShare, createShareScreens } = await import("../../__app_modules/media/media-library/server/composition/share.mjs");
    const { createShare } = await import("../../__app_modules/household/share/server/composition/share.mjs");
    const mediaShare = createMediaShare({
      configService,
      contentRegistry,
      rootLogger,
      env: process.env,
      screens: createShareScreens({ wakeAndLoadService, sessionControlService }),
      notify: (username, { title, body }) => notificationStack.notificationService.send({
        title, body, category: 'household_alert', urgency: 'normal', metadata: { username },
      }),
    });
    // The Journalist's text intake is built later in boot: read when a share needs it.
    const journalDestination = createJournalShareDestination({
      endpoint: () => v1Routers.journalist?.quickInputTextEndpoint ?? null,
      logger: rootLogger.child({ module: 'share-journal' }),
    });
    const share = createShare({ configService, householdId, dataService, handlers: [mediaShare.handler], destinations: [journalDestination], decisionGateway: scopedGateway(decisionGateway, { app: 'share', feature: 'sort' }), rootLogger });
    v1Routers.share = share.router;
    if (householdId === mediaOwner) shareTargets = share.policy.targets;
  } catch (err) {
    rootLogger.error('share.wiring-failed', { error: err.message });
  }

  // ==========================================================================
  // Showrunner — an admin's phone runs a live family event on the piano tablet
  // and the TV. It plays nothing itself: every command goes through the device
  // services above. __docs/reference/household/showrunner.md
  // ==========================================================================
  let presentation;
  try {
    const { createShowrunner } = await import("../../__app_modules/household/showrunner/server/composition/showrunner.mjs");
    const { DeviceScreenControlService } = await import('#apps/devices/services/DeviceScreenControlService.mjs');
    const { createPianoScreenHoldPolicy } = await import("../../__app_modules/learning/piano/server/application/screenHoldPolicy.mjs");
    const showrunnerLogger = rootLogger.child({ module: 'showrunner' });
    const showrunner = createShowrunner({
      directory: configService.getHouseholdPath('showrunner', householdId),
      householdId, userService, displayName: personDisplayName,
      resolveTarget: canonicalActivityDevice, deviceScreens, scopedAuth: scopedAuthRuntime,
      deviceKnown: (id) => Boolean(deviceServices.deviceService.get(id)),
      contentCatalog: contentServices.contentCatalog, artService,
      sessions: sessionControlService, tracker: screenContentTracker, wakeAndLoad: wakeAndLoadService, fleet: deviceFleetService,
      receivers: commandHandlerLivenessService, hasActiveCall,
      sendCommand: (targetDevice, command, params, commandId) => sessionControlService.sendCommand(
        devicePresenceGateway.buildCommand({ targetDevice, commandId, command, params })),
      // The hold itself lives in the household's one screen override, which the device routes use too.
      screen: new DeviceScreenControlService({
        devices: deviceServices.deviceService, screenOverrides: getScreenOverrideService(), midiWake: pianoMidiWakeService,
        holdPolicy: createPianoScreenHoldPolicy({ getPianoConfig: () => configService.getHouseholdAppConfig?.(null, 'piano') || {} }),
        logger: showrunnerLogger,
      }),
      scheduler: new NodeApplicationScheduler(), publish: (message) => eventBus.broadcast('showrunner', message),
      newId: () => crypto.randomUUID(), logger: showrunnerLogger,
    });
    presentation = showrunner.presentation;
    v1Routers.showrunner = showrunner.router;
    server?.once?.('close', () => showrunner.stop());
  } catch (err) {
    rootLogger.error('showrunner.wiring-failed', { error: err.message });
  }

  // ==========================================================================
  // School physical console (printed agenda → worksheet/media → graded →
  // receipt). Fails closed: unwired unless school.yml sets
  // `lifecycle.enabled: true` AND the document renderer is present. Moved
  // here (Task 13, was constructed much earlier in this function) because it
  // now takes the real `donow` service as a dependency, and `donow` itself
  // needed the seams just above to exist first.
  // ==========================================================================
  const schoolLifecycleLogger = createSchoolLifecycleLogger({ rootLogger, buildMetadataSource: new BuildMetadataSource({ checkoutDirectory: __dirname }) });
  // The parsed NFC reader locations, for the school reachability check. Set
  // when the trigger API is composed further down; read only from inside a
  // thunk, long after that has happened.
  //
  // Returning `null` while unset is load-bearing: it means "could not tell",
  // which reports an assigned program as unstartable rather than silently
  // passing it. An empty object here would be a confident — and wrong —
  // "no reader declares anything".
  let triggerNfcLocations = null;
  let triggerNfcLocationsKnown = false;
  const nfcLocationsForReachability = () => triggerNfcLocations;
  // The trigger owner's content-tag query, so a refused story-time book can
  // suggest the other stickered books. Null until the trigger API is composed
  // below.
  let triggerContentTags = null;
  const contentTagsForStoryTime = () => triggerContentTags?.() ?? null;

  let schoolLifecycle = {
    wired: false, reason: 'not attempted', handlesCode: () => false, handleScan: null, handleWorksheetScan: null,
    reporter: null, router: null, devicesRouter: null, donowSchoolBridge: null,
  };
  // Same adapter class, same guard, own `school.yml` block — see the grading
  // hook's wiring below for why a home-automation failure must never take the
  // rest of School down with it.
  // The one learner-name resolver every school/piano push producer below uses.
  const { learnerDisplayName, pianoLessonHook } = await createSchoolLessonHookRuntime({ configService, homeAutomationAdapters, rootLogger, schoolLifecycleLogger });
  /**
   * Wake a room's screen for a widget that is ALREADY MOUNTED on it: power the
   * display on, bring the kiosk forward, and stop there.
   *
   * Deliberately NOT a content load and NOT `clearContent()`. Both reload the
   * page, and a reload drops the WebSocket that the broadcast which follows
   * has to arrive on — the screen would be told at the exact moment it could
   * not hear. Shared by BOTH broadcast-driven screen features so there is one
   * answer in the house: story time (`makeReadingSessionHandler`) and gated
   * media lessons (`ScreenPlaybackAdapter`, §8).
   *
   * @param {{target: string}} a - `target` is a devices.yml id
   * @returns {Promise<{ok: boolean, error?: string}>}
   */
  let startReadingSession = null;
  const broadcastScreenWake = new WakeScreenForBroadcast({ devices: deviceServices.deviceService, wakeVolume });
  const wakeScreenForBroadcast = (args) => broadcastScreenWake.execute(args);

  // The Books domain (metadata gateways, household repository, ResolveBook),
  // built once here so School's shelf and the household `/books` API share
  // one repository and one resolver.
  const books = createBooksModule({ configService, logger: rootLogger });

  const { schoolReads, schoolStateGatesProducer, bookScans, schoolPrintService, schoolTeacherNotes, presenceHook: schoolPresenceHook, worksheetPlatforms: schoolWorksheetPlatforms } = await createSchoolLifecycleRuntime({ installedSchool, learning, getSpokenClip: speechModule.getSpokenClip, mountReceiptKey: grantSecret, authorizeKioskAction:authorizeSupervisedAction, nfcLocationsForReachability, gratitudeServices, broadcastGratitude:broadcastEvent, schoolGratitudeGrants, get schoolDebriefGrants() { return schoolDebriefGrants; }, get notificationService() { return notificationStack?.notificationService ?? null; }, scopedGateway, get sharedAiGateway() { return sharedAiGateway; }, get decisionGateway() { return decisionGateway; }, contentTagsForStoryTime, configService, householdId, schoolService, schoolAcademicPeriods, schoolDatastore, economyApi, userService, eventBus, printerRegistry, virtualReceiptPrinter: virtualHardware?.receiptPrinter ?? null, wakeScreenForBroadcast, get startReadingSession() { return startReadingSession; }, languageStudyService, get schoolStudyGrants() { return schoolStudyGrants; }, languageReelService, get schoolReelGrants() { return schoolReelGrants; }, get schoolLaunchPreviewTokens() { return schoolLaunchPreviewTokens; }, pianoContainer, pianoDayActivity, schoolPianoChallengeCompletionService, fitnessPlayableService, v1Routers, schoolLearningEvidence, get pianoLessonHook() { return pianoLessonHook; }, flashcardStudy, cardLadderStudy, rubiksCubeService, get schoolCubeGrants() { return schoolCubeGrants; }, get schoolBookGrants() { return schoolBookGrants; }, books, get donowModule() { return donowModule; }, get schoolCalc() { return schoolCalc; }, kioskFrictionTracker, schoolLifecycleLogger, getSchoolScreenConfig, get schoolLifecycle() { return schoolLifecycle; }, set schoolLifecycle(value) { schoolLifecycle = value; }, schoolLearnerDirectory, get schoolBookPanelGrants() { return schoolBookPanelGrants; }, stateGatesModule, schoolStateGatesPrincipal, stateGatesProducerScheduler, rootLogger, schoolTeacherGate, schoolSessionResultArtifacts, homeAutomationAdapters, learnerDisplayName, omrReadersConfig, NodeAsyncScheduler, dataDir, get getMaterialProgressSummary() { return getMaterialProgressSummary; }, getLearningProgress, fitnessServices, schoolFullConfig, LaserPrinterAdapter, schoolSurfaces, schoolEnrichmentLog, schoolMilestoneStore, cardLadderTest, get cardLadderTuning() { return cardLadderTuning; }, cardLadderConfig, flashcardAssets, get getMaterialCatalog() { return getMaterialCatalog; }, get getMaterialUnits() { return getMaterialUnits; }, schoolMaterialProgressStore, getInstructionalInsights, schoolCatalog, get issueContinuationCode() { return issueContinuationCode; }, openCatalogLearningSession, recordLearningReflection, schoolLearningLoop, offerCatalogQuizRemediation, mediaBasePath, languageTranscription, createBooksApiRouter });
  // Like Showrunner above: a failure to wire Instruct is logged and the station
  // starts without it. School, Piano and Fitness must not wait on it.
  const instructRouter = wireInstructRouter(() => ({
    displayName: learnerDisplayName, fitness: fitnessInstruction,
    ancestorLabels: new RegistryMediaPolicyCatalog({ contentRegistry }).ancestorLabels,
    lessonCalls: { places: () => [...pianoLessonCalls.pianos(), ...visitPlaces(deviceServices.deviceService.listDevices())], line: () => callLeaseService,
      peopleAt: deviceId => peopleOn(deviceLivenessService.activityService, deviceId) },
    presentation, screens: () => deviceServices.deviceService.listDevices(),
    authorizePlayback: householdInstruct?.authorizePlayback ?? (input => playbackPolicy().authorizePlayback(input)),
    contentQueryService: contentServices.contentQueryService, contentCatalog: contentServices.contentCatalog,
    pianoAttemptStore, sheetMusicAdminService, mediaBasePath,
    schoolReads, learning, schoolLearningEvidence, schoolService, flashcardStudy, scopedAuth: scopedAuthRuntime ?? householdInstruct,
    // Without scoped sign-in, each lesson connection opens by the household's own rule for it.
    eventBus: scopedAuthRuntime ? eventBus : null,
    household: householdInstruct && { registerPrivateProtocol: (name, connect, options) =>
      eventBus.registerPrivateProtocol(name, connect, { ...options, access: householdInstruct.connections[name] }) },
    sessionPath: configService.getHouseholdPath('instruct/sessions.json', householdId),
    programPath: configService.getHouseholdPath('instruct/library.json', householdId),
    runPath: configService.getHouseholdPath('instruct/runs.json', householdId),
    relationshipPath: configService.getHouseholdPath('instruct/relationships.json', householdId),
    designatedEnabled: designatedInstallation({ configured: authConfig.iam?.households?.[householdId]?.instructDesignated,
      rollout, liveEnforced, scopedAuth: scopedAuthRuntime }),
    householdId, timezone: configService.getTimezone?.() || null, clock: installationClock.epoch,
    schoolLearnerDirectory: isSchoolConfigured(schoolFullConfig) ? schoolLearnerDirectory : null,
    completion: schoolLifecycle?.useCases?.getLearnerDayCompletion,
    logger: rootLogger.child({ module: 'instruct' }),
  }), rootLogger);
  if (instructRouter) v1Routers.instruct = instructRouter;
  // A week of each learner's school work (books, lessons, printed pages, card
  // ladder, piano lessons, sentence ladder) for weekly review's TV cards. Null
  // when School is not wired.
  const schoolLearnerWork = createSchoolLearnerWork({
    schoolLifecycle, schoolLearnerDirectory, books, worksheetPlatforms: schoolWorksheetPlatforms,
    cardLadderStore, cardLadderTitleFor, mediaBasePath, rootLogger,
    learningEvidence: schoolLearningEvidence,
    lessonSittingLog: contentServices?.lessonSittingLog ?? null,
    // Piano course titles: the Plex show (a season is named by its show),
    // cached for the process and time-bounded per request.
    getPlexClient: () => contentRegistry?.get?.('plex')?.client ?? null,
    languageStudyService, configService,
  });

  // Shared dispatch-level idempotency cache for multi-step HTTP dispatches
  // (e.g. POST /api/v1/device/:id/load?mode=adopt).
  const { dispatchIdempotencyService } = createDispatchIdempotencyService({
    logger: rootLogger.child({ module: 'dispatch-idempotency' })
  });

  // Loads run inside a request context (User-Agent, X-Dayside-Device) so the
  // media load recorder can tell a Home Assistant routine from a person, name
  // the routine, record its outcome and stamp the screen's next start.
  // See __docs/reference/media/media-app-technical.md §2.6.
  // The phone's sticker taps reach trigger dispatch, which is built further down;
  // a tap before then answers 503.
  let phoneNfcTapIngress = null;
  let phoneNfcTagAdmin = null;
  const speakerSessionControl = playbackHubContainer?.createSessionControl({
    livenessService: deviceLivenessService,
    logger: rootLogger.child({ module: 'playback-hub-session' }),
  }) ?? null;
  switchStatus = deviceLivenessService.activityService;
  switchableDevices = deviceServices.deviceService;
  pairService ??= createScreenPairs({ grants: screenGrants, configService, deviceService: deviceServices.deviceService, activityService: deviceLivenessService.activityService,
    sessions: sessionControlService, reports: deviceReports, eventBus, screens: deviceScreens, livenessService: deviceLivenessService,
    gateway: devicePresenceGateway, logger: rootLogger.child({ module: 'screen-pair' }) });
  v1Routers.device = withRequestContext(createDeviceApiRouter({
    deviceScreens, screenPairs, screenSwitches, screenGrants, pagesScreen: pairAhead?.screenOf,
    activityService: deviceLivenessService.activityService,
    householdId, shareTargets,
    otpRegistry: workloads,
    approverUnlocks: householdId === mediaOwner ? stateGatesModule.approverUnlocks : null,
    tabletEscape: householdId === mediaOwner ? stateGatesModule.tabletEscape : null,
    onMeetings: meetings => { if (householdId === mediaOwner) meetingsRef.current = meetings; },
    phoneOtpEnrollment: householdId === mediaOwner ? createPhoneOtpEnrollment({
      configService, householdId, deviceProofs: deviceTrustModule, getProfile: id => userService.getProfile(id),
    }) : null,
    phoneNfcTokenCheck: createDeviceTokenCheck({
      isLost: isLostDevice,
      tokenFor: createHouseholdTokenLookup({
        configService, householdId: mediaOwner,
        readFresh: ref => configService.getHouseholdAuth(ref, mediaOwner),
        authRefFor: deviceId => configService.getDeviceConfig?.(deviceId, mediaOwner)?.content_control?.auth_ref,
      }),
      logger: correlateTriggerLogger(rootLogger.child({ module: 'nfc-phone-token' })),
    }),
    phoneNfcTaps: { get handleTap() { return phoneNfcTapIngress ? (tap) => phoneNfcTapIngress.handleTap(tap) : undefined; } },
    phoneNfcAdmin: { get isAdmin() { return phoneNfcTagAdmin ? id => phoneNfcTagAdmin.isAdmin(id) : undefined; }, get handle() { return phoneNfcTagAdmin ? (request) => phoneNfcTagAdmin.handle(request) : undefined; } },
    presenceStore,
    // "It locked and I don't know why" needs an endpoint, not a log grep.
    readGate: () => languageStudyService.describeGate(),
    deviceServices,
    wakeAndLoadService: mediaHouse.wrapWakeAndLoad(wakeAndLoadService),
    wakeVolume,
    senderOf: req => launch.senderOf(req),
    ambienceRuntime,
    audioMix,
    sessionControlService,
    // speaker-* remote presses go to the playback hub (RoutingSessionControl).
    speakerSessionControl,
    dispatchIdempotencyService,
    configService,
    loadFile,
    pianoMidiWakeService,
    kioskFrictionTracker,
    startStatusService: deviceStartStatusService,
    // Power-off guard (GET /device/:id/off): a screen in a Home Line call is
    // not switched off unless forced. Missing since 2026-10-12, which made
    // every /off answer a TypeError ("reading 'hasActive'").
    callControl: { hasActive: hasActiveCall, forceEnd: forceEndCall },
    // Built once above and shared with Home Line's volume hold.
    fleetService: deviceFleetService,
    // Info-view warm-up (POST /device/:id/prepare): prewarm only, no screen effect.
    prewarmService,
    // ...and for a playback-hub speaker, the hub's own prewarm (link + first track).
    hubSpeakerLoad,
    // For the excursion guard's probe on devices running the Android kiosk app.
    httpClient: axios,
    logger: rootLogger.child({ module: 'device-api' })
  }));
  // An unsigned browser's parent-approved meeting ask (see meetingApprovals.mjs).
  v1Routers['meeting-approvals'] = createMeetingApprovalsRouter({
    service: () => (householdId === mediaOwner ? stateGatesModule.screenLaunch : null),
    screens: () => meetingsRef.current?.screens() ?? [],
    householdId,
    logger: rootLogger.child({ module: 'meeting-approvals' }),
  });

  // Home Line has no user provisioning, no sign-in and no identification by
  // design: it is a tin can between two ends of the house, reachable only on
  // the LAN or over the VPN. Whoever reaches it can talk into it. There is
  // deliberately no role check here — access control is the VPN, and adding
  // one back would mean asking a person at a wall phone to log in.
  v1Routers.homeline = createHomelineRouter({
    leaseService: callLeaseService,
    logger: rootLogger.child({ app: 'homeline', module: 'homeline-api' }),
  });

  const barcodeRelayConfig = readRelayInputConfig(configService, householdId, 'barcode-relay');
  const barcodeRelayInstances = barcodeRelayConfig.relays || {};

  // Scan-enriched food logging: the DURABLE observation ledger. Every scale signal — a
  // settled weight, a scanned density, a scanned tare — is a row in this store, so it
  // survives a restart, is visible on the day it happened, and can be re-paired to an
  // entry after the fact. It is what the scale observation service recomputes the
  // in-progress composition from on every read.
  let observationService = null;
  const { observationStore, applyScanToComposition } = createHealthScanRuntime({ rootLogger, householdId, getObservationService: () => observationService });

  // ==========================================================================
  // Living-room reading sessions.
  // Authority on behaviour: __docs/reference/school/reading-sessions.md.
  //
  // Four pieces, and they must all be built from the SAME two instances or the
  // feature is wrong in ways nothing errors on:
  //   sessions       who is standing at each reader, in memory, per location
  //   interceptor    first refusal on a book tap there, and the D8 teardown
  //                  suppression that stops `end: tv-off` killing the ceremony
  //   recordStoryRead  the evidence a finished story becomes
  //   reading router the screen's three HTTP calls
  //
  // `storyTimeLauncher` is the shared one: the interceptor asks it `status()`
  // for the assignment/browsing mode, and `RecordStoryRead` takes its
  // `studyDay()` as the shard key. A second launcher with its own timezone
  // would file a 10pm read under tomorrow while this one still read today.
  // ==========================================================================
  /**
   * A learner's display name, for the surfaces that greet them by it.
   *
   * PROFILES CARRY `display_name`, NOT `name`. Reading `profile.name` yields
   * undefined, which is why the reading rail drew a face with no caption under
   * it all evening and `GET /reading/summary` answered `displayName: null` for
   * a child whose profile says `display_name` on its first page. The
   * piano roster hit exactly this and fixed it locally (see GetCourseProgress:
   * "a bare p.name shipped 'undefined' labels"); this is the same resolution,
   * shared, so the next caller does not have to rediscover it.
   *
   * Falls back to the username and then to the id: a greeting by id is a worse
   * greeting, never a broken screen.
   *
   * Declared HERE, not inside the reading block, because the media-lesson
   * router is a SIBLING block that also greets by name. While it lived in the
   * reading scope, lesson wiring threw `resolveLearnerProfile is not defined`
   * on every boot and every TV lesson surface was lost — silently, because that
   * wiring is deliberately caught so a broken lesson cannot take the rest of
   * School with it.
   */
  const resolveLearnerProfile = (id) => {
    const profile = configService.getUserProfile?.(id) ?? null;
    if (!profile) return null;
    return { ...profile, id: String(id), name: profile.display_name || profile.username || String(id) };
  };

const { readingSessions, readingSessionInterceptor } = await createSchoolReadingRuntime({ schoolLifecycle, rootLogger, configService, eventBus, NodeAsyncScheduler, nfcLocationsForReachability, homeAutomationAdapters, server, wakeScreenForBroadcast, resolveLearnerProfile, v1Routers });
  // ==========================================================================
  // Gated media lessons on the living-room TV — the screen's four HTTP calls.
  //
  // Mounted beside the reading router because it is the same screen and the
  // same doctrine: a widget that renders nothing until a lesson is dispatched
  // to its room, and four routes for the things the backend cannot see.
  //
  // Guarded on the SAME lifecycle the routes' use cases are built from. There
  // is no `storyTimeLauncher` equivalent to also require — a lesson is
  // dispatched through `DispatchMedia`, which the lifecycle already owns — but
  // without `stores.sessions` and `stores.curriculum` there is nothing to read
  // a lesson out of, and mounting routes that could only 500 would turn "this
  // household has no school" into an error in front of a child.
  //
  // `schoolService` is the bank reader for BOTH the answer grader and the
  // snapshot's question projection, deliberately the same instance: the
  // questions the screen shows and the questions the server marks must come
  // out of one bank, or a child answers something that is not what is being
  // graded.
  // ==========================================================================
  if (schoolLifecycle.wired && schoolLifecycle.stores?.sessions && schoolLifecycle.stores?.curriculum
      && schoolLifecycle.useCases?.recordMediaCompletion) {
    try {
      const lessonLogger = rootLogger.child({ module: 'school-lesson' });
      const { ReadLessonSnapshot } = await import("../../__app_modules/learning/school/server/application-usecases-read-lesson-snapshot.mjs");
      const { RecordCheckpointAnswer } = await import("../../__app_modules/learning/school/server/application-usecases-record-checkpoint-answer.mjs");
      const { createMediaLessonRouter } = await import("../../__app_modules/learning/school/server/api-media-lesson.mjs");

      const { bankReader: lessonBankReader } = createInstalledSchoolRuntime({
        curriculum: schoolLifecycle.stores.curriculum, bankReader: schoolService, installed: installedSchool,
      });
      v1Routers.school.use('/lesson', createMediaLessonRouter({
        readLessonSnapshot: new ReadLessonSnapshot({
          curriculum: schoolLifecycle.stores.curriculum,
          sessions: schoolLifecycle.stores.sessions,
          bankReader: lessonBankReader,
          logger: lessonLogger,
        }),
        // Built HERE rather than in the lifecycle because the lifecycle has no
        // bank reader of its own to hand it — `RenderPrintDocument` keeps one
        // privately — and `schoolService` is the reader every other on-screen
        // grading path already goes through.
        recordCheckpointAnswer: new RecordCheckpointAnswer({
          curriculum: schoolLifecycle.stores.curriculum,
          sessions: schoolLifecycle.stores.sessions,
          bankReader: lessonBankReader,
          logger: lessonLogger,
        }),
        recordMediaCompletion: schoolLifecycle.useCases.recordMediaCompletion,
        positionReporter: new LessonPositionReporter({
          publish: (topic, payload) => eventBus.broadcast(topic, payload),
        }),
        // Optional: without it the score placard names the learner id, which is
        // a worse placard and not a broken lesson.
        resolveLearner: resolveLearnerProfile,
        logger: lessonLogger,
      }));
    } catch (err) {
      // A lesson router that failed to wire must not take the rest of School
      // with it: every other surface (agenda, print, grading) is independent of
      // it, and a household whose TV lessons are broken still has its paper.
      rootLogger.error('school.lesson.wiring-failed', { error: err.message });
    }
  } else if (isSchoolLifecycleEnabled(schoolFullConfig)) {
    rootLogger.warn('school.lesson.unwired', {
      reason: schoolLifecycle.wired ? 'no session or curriculum store' : 'school lifecycle not wired',
    });
  }

  // What a school learner card DOES, per reader. Registered here rather than
  // inside the trigger module so the trigger pipeline keeps no School import:
  // it knows op names and nothing about School.
  const learnerActions = createLearnerActions({ logger: rootLogger.child({ module: 'trigger-learner' }) });
  if (schoolLifecycle.useCases?.resolvePersonalCard) {
    // The handler lives in `learnerCardActions.mjs` rather than inline here so
    // its contract — the retryable `print_failed`, and the `agenda-suppressed`
    // acknowledgement that is a cooldown tap's only feedback — is testable
    // without booting the app.
    const { makePrintAgendaHandler } = await import("../../__app_modules/learning/school/server/composition-learner-card-actions.mjs");
    learnerActions.register('print-agenda', makePrintAgendaHandler({
      resolvePersonalCard: schoolLifecycle.useCases.resolvePersonalCard,
      presenceHook: schoolPresenceHook ?? null,
      eventBus,
      // A Portal launch the Portal never ACKed releases the tap debounce.
      launchDelivery: donowModule?.portalLaunches ? {
        awaitAcknowledgement: ({ learnerId, since, timeoutMs }) => donowModule.portalLaunches.awaitAcknowledgement({
          screenId: donowModule.portalScreenId, learnerId, since, timeoutMs,
        }),
      } : null,
      logger: rootLogger.child({ module: 'trigger-learner' }),
    }));
  } else if (isSchoolLifecycleEnabled(schoolFullConfig)) {
    rootLogger.warn('trigger.learner.school-unwired', { reason: 'no resolvePersonalCard' });
  }

  // `reading-session` — the registration plan 01 deliberately withheld through
  // six agents, so that a card tapped in the living room answered `no_handler`
  // by name rather than printing an agenda in the study two rooms away because
  // that was the only learner action wired. It is registered now, and only
  // when the sessions store it needs actually exists: the refusal it replaces
  // is still the right answer for a household with no story-time launcher.
  ({ startReadingSession } = await registerSchoolReadingAction({ readingSessions, deviceServices, homeAutomationAdapters,
    sendPush: createPushSender({ notificationService: notificationStack.notificationService, category: 'school', source: 'story-time', recipient: (target) => recipientForNotifyService(target) }),
    learnerDisplayName, screenContentTracker, wakeScreenForBroadcast, schoolLifecycle, eventBus, rootLogger, learnerActions, nfcLocationsForReachability, displayPowerCheck, NodeAsyncScheduler }));

  // Trigger dispatch (NFC modality source: apps/nfc/config.yml; barcode modality
  // shares this same dispatch core — see the barcode-relay wiring just below).
  // A direct dial must name an existing item that passes the reader's policy
  // before the target wakes. The interceptor reads the loaded trigger config.
  let mediaPolicyReaders = null;
  const triggerMediaPolicyCatalog = new RegistryMediaPolicyCatalog({ contentRegistry, primaryVoiceSource: 'plex' });
  const triggerMediaPolicyInterceptor = new MediaPolicyInterceptor({
    readerFor: (location) => mediaPolicyReaders?.phone?.locations?.[location] ?? null,
    lookupItem: triggerMediaPolicyCatalog.lookupItem,
    lookupShortcut: async (contentId) => {
      if (/^plex:\d+$/.test(contentId)) return triggerMediaPolicyCatalog.lookupItem(contentId);
      if (!contentId) return undefined;
      const resolved = contentRegistry.resolve(contentId);
      if (typeof resolved?.adapter?.getItem !== 'function') return undefined;
      const item = await resolved.adapter.getItem(resolved.localId, { resolveThumbnail: false });
      return item?.childCount === 0 && resolved.adapter.source === 'list' ? null : item;
    },
    gate: new MediaPolicyGate({
      labelLookup: triggerMediaPolicyCatalog.ancestorLabels,
      playlistMembershipLookup: triggerMediaPolicyCatalog.playlistItemIds,
      logger: rootLogger.child({ module: 'trigger', component: 'media-policy' }),
    }),
    logger: rootLogger.child({ module: 'trigger', component: 'media-policy' }),
  });
  const { router: triggerRouter, nfcUsage, triggerDispatchService, triggerConfig, triggerConfigKnown, contentTags: triggerContentTagsQuery, tagRegistry: triggerTagRegistry } = createTriggerApiRouter({
    startAmbience: request => ambienceRuntime.service.startNfc(request),
    listDir,
    learnerActions,
    deviceServices,
    wakeAndLoadService,
    haGateway: homeAutomationAdapters.haGateway,
    tvControlAdapter: homeAutomationAdapters.tvAdapter,
    contentIdResolver: contentServices.contentIdResolver,
    broadcast: broadcastEvent,
    loadFile,
    loadForUpdate: householdYamlDocuments.loadForUpdate,
    saveFile,
    contentDispatcher: barcodeContentDispatcher,
    // First refusal on a book tap at a reader with a session open — and the
    // D8 half: while one IS open, the location's `end: tv-off` is suppressed
    // so the ceremony gets to render before the room goes dark.
    contentInterceptors: [triggerMediaPolicyInterceptor, ...(readingSessionInterceptor ? [readingSessionInterceptor] : [])],
    ...createPhoneTargetAccess({
      devices: deviceServices.deviceService,
      colorOf: hubSpeakerColor,
      hubConfig: () => playbackHubContainer?.getHubConfig.execute(),
      speakers: speakerSessionControl,
      screens: sessionControlService,
      fleet: deviceFleetService,
    }),
    // D9 — a tag that resolves to nothing never becomes a content Response, so
    // the interceptor seam above never sees it. This is the only point that
    // can tell the screen in front of the child "I don't know that book yet",
    // and it runs IN ADDITION to the observed-registry write and the phone
    // push that actually get the book enrolled.
    onUnknownTag: (info) => readingSessionInterceptor?.noteUnknownTag(info),
    // A debounced tap at a reader with a session open is answered on screen.
    onRepeatedTap: (info) => readingSessionInterceptor?.noteRepeatedTap(info),
    screenBroadcast: barcodeScreenBroadcast,
    commandResolver: resolveCommand,
    // Voice transcripts (POST /trigger/:location/voice) match free text to a
    // location's commands with this; null leaves voice exact-keyword only.
    decisionGateway: scopedGateway(decisionGateway, { app: 'trigger' }),
    // A sticker's `when:` reads the household clock and its target's last state.
    timezone: () => configService.getHouseholdTimezone?.(householdId) ?? null,
    livenessService: deviceLivenessService,
    logger: correlateTriggerLogger(rootLogger.child({ module: 'trigger' })),
  });
  // The phone's NFC sticker taps (POST /api/v1/device/:id/nfc/taps): fired at the
  // `phone` reader location as the device's owner; `require: biometric` stickers
  // are proven with the device-trust biometric key.
  // An admin phone (devices.yml `nfc_admin: true`) administers a book or unknown tag
  // instead of playing it: map it to content, remove the mapping, gated by
  // `nfc_admin_require` (none | unlock | biometric, default unlock).
  phoneNfcTagAdmin = createPhoneNfcTagAdmin({
    tags: triggerTagRegistry, householdId, userService, triggerConfig, nfcUsage,
    ambienceOptions: async () => {
      const devices = configService.getHouseholdDevices(householdId)?.devices ?? {};
      return (await ambienceRuntime.service.nfcOptions()).map(room => ({
        ...room,
        label: room.label && room.label !== room.id ? room.label : devices[room.id]?.display_name || devices[room.id]?.name || room.id,
      }));
    },
    targetAllowed: id => Object.hasOwn(configService.getHouseholdDevices(householdId)?.devices ?? {}, id),
    deviceConfigOf: (deviceId) => configService.getDeviceConfig?.(deviceId) ?? null,
    describeContent: async (contentId) => {
      const resolved = contentRegistry.resolve(contentId);
      if (typeof resolved?.adapter?.getItem !== 'function') return null;
      const item = await resolved.adapter.getItem(resolved.localId, { resolveThumbnail: false });
      return item ? {
        title: item.title ?? null, thumb: item.thumbnail ?? undefined,
        credit: item.artist || item.author || item.metadata?.parentTitle || null,
      } : null;
    },
    deviceProofs: deviceTrustModule,
    logger: correlateTriggerLogger(rootLogger.child({ module: 'nfc-phone-admin' })),
  });
  phoneNfcTapIngress = createPhoneNfcTapIngress({
    nfcUsage,
    triggerDispatchService,
    triggerConfig,
    tagAdmin: phoneNfcTagAdmin,
    ownerOf: (deviceId) => configService.getDeviceConfig?.(deviceId)?.owner ?? null,
    deviceProofs: deviceTrustModule,
    logger: correlateTriggerLogger(rootLogger.child({ module: 'nfc-phone' })),
  });
  // The school reachability check can now answer for real (it has been
  // returning "could not tell" for every projection until this line).
  triggerNfcLocations = triggerConfig?.nfc?.locations ?? null;
  triggerNfcLocationsKnown = triggerConfigKnown;
  triggerContentTags = triggerContentTagsQuery ?? null;
  reportUnreachableSchoolPrograms({
    launchers: schoolLifecycle?.launchers ?? null,
    declared: declaredEntryActions(triggerNfcLocations),
    logger: rootLogger.child({ module: 'school' }),
  });
  mediaPolicyReaders = triggerConfig;
  v1Routers.trigger = triggerRouter;
  // Home Assistant companion bridge: exposed state gates go to HA read-only,
  // triggers both ways. Mounted at /home-assistant; HA routes check their own
  // bearer token, /home-assistant/admin is admin-only in the permission gate.
  // `triggerConfig` is the live registry (mutated in place), so a reload shows.
  try {
    const homeAssistantBridge = createHomeAssistantBridgeModule({
      configService,
      eventBus,
      householdId,
      stateGates: stateGatesModule.administrationOperations,
      triggerDispatchService,
      getTriggerConfig: () => triggerConfig,
      scheduler: new NodeApplicationScheduler(),
      clock: { now: () => Date.now() },
      logger: rootLogger,
    });
    v1Routers.homeAssistant = homeAssistantBridge.router;
    server?.once?.('close', () => homeAssistantBridge.dispose());
    process.once('SIGTERM', () => homeAssistantBridge.dispose());
  } catch (err) {
    rootLogger.error('home-assistant-bridge.wiring-failed', { error: err.message });
  }
  v1Routers.sheets = await createInstalledPrintableSheets({
    configService, householdId, rootLogger,
    phoneCatalog: {
      getPhoneRegistry: () => triggerConfig.phone,
      contentRegistry,
      contentIdResolver: contentServices.contentIdResolver,
    },
  });
  // Phone dials (an analog telephone adapter's syslog over UDP) dispatch like
  // NFC scans. Only readers in triggers/phone that declare `listen` open a
  // socket; with no such config this does nothing. Never let it stop boot.
  try {
    const phoneLogger = rootLogger.child({ module: 'phone-dial' });
    const readers = Object.values(triggerConfig?.phone?.locations ?? {});
    const ha = homeAutomationAdapters.haGateway;
    const phoneFeedback = ha && readers.some((reader) => reader.listen && Object.values(reader.feedback ?? {}).some((hook) => typeof hook === 'string'))
      ? new PhoneFeedbackService({
        triggerConfig, logger: phoneLogger, scheduler: new NodeApplicationScheduler(),
        actuationGateway: {
          invokeHomeAction: (_service, entity_id, data) => ha.callService('script', 'turn_on', { entity_id, ...data }),
        },
      })
      : null;
    const inputs = startPhoneDialInputs({ triggerConfig, triggerDispatchService, phoneFeedback, logger: phoneLogger });
    if (inputs.length) {
      const stopWakeObserver = phoneFeedback && devicePresenceGateway.subscribeWakeProgress((target, event) => {
        const phase = phoneProgressPhase(event);
        if (phase) phoneFeedback.handleProgress(target, { dispatchId: event.dispatchId, phase });
      });
      const stopHubObserver = phoneFeedback && eventBus.subscribe('playback-hub:status', ({ data } = {}) => {
        for (const { target, dispatchId, phase } of phoneHubProgress(data, HUB_SPEAKER_ID_PREFIX)) {
          phoneFeedback.handleProgress(target, { dispatchId, phase });
        }
      });
      process.once('SIGTERM', () => {
        for (const input of inputs) input.stop();
        stopWakeObserver?.();
        stopHubObserver?.();
        phoneFeedback?.stop();
      });
    }
  } catch (err) {
    rootLogger.error('phone-dial.start_failed', { error: err.message });
  }
  // Shared public-kiosk shutdown is deliberately server-owned: NFC writes one
  // hand-editable state file and both kiosks observe its read-only projection.
  const { YamlShutdownDatastore } = await import('#adapters/persistence/yaml/YamlShutdownDatastore.mjs');
  const { ShutdownService } = await import('#apps/shutdown/ShutdownService.mjs');
  const { createShutdownRouter } = await import('#api/v1/routers/shutdown.mjs');
  // Reload the small policy document on each safety check. That makes an NFC
  // tag/target change take effect from YAML without a process restart, while
  // the separately persisted lockdown.yml remains the only authority on an
  // already-active window.
  const readShutdownConfig = () => {
    if (typeof configService.reloadHouseholdAppConfig === 'function') {
      return configService.reloadHouseholdAppConfig(householdId, 'shutdown') || {};
    }
    return configService.getHouseholdAppConfig?.(householdId, 'shutdown') || {};
  };
  const shutdownConfig = configService.getHouseholdAppConfig(householdId, 'shutdown') ?? {};
  const portal = createPortalInputLock({
    configService, householdId, deviceId:'portal', httpClient:axios,
    logger: rootLogger.child({ module: 'shutdown-portal' }),
  });
  const getShutdownPolicy = () => {
    const current = readShutdownConfig();
    return {
      durationSeconds: current.duration_seconds,
      reconcileSeconds: current.reconcile_seconds,
      targets: [
        ...(current.targets?.school_screen_ids || []).map((id) => `school:${id}`),
        ...(current.targets?.piano_device_ids || []).map((id) => `piano:${id}`),
      ],
    };
  };
  const shutdownCue = homeAutomationAdapters.haGateway?.callService ? {
    announce: ({ lockedUntil, source, notification }) => {
      const script = readShutdownConfig().home_assistant?.script;
      if (!script) return undefined;
      // `notification` is the composed phone push; the HA script relays it.
      return homeAutomationAdapters.haGateway.callService('script', 'turn_on', {
        entity_id: script,
        variables: { locked_until: lockedUntil, source, notification: notification ?? null },
      });
    },
  } : null;
  const shutdownDatastore=new YamlShutdownDatastore({configService});
  // Gated before anything opens the ledger: a dev backend sharing the data tree is not its writer.
  const reconcileSeconds=Number(shutdownConfig.reconcile_seconds);
  const shutdownIncidents=createShutdownIncidentReporting({reconcileMs:(Number.isFinite(reconcileSeconds)&&reconcileSeconds>=1&&reconcileSeconds<=60?reconcileSeconds:5)*1000,datastore:shutdownDatastore,shutdownConfig,supervisionEnabled:parentalSupervision.enabled,gateOptions:ledgerWriterRuntime,logger:rootLogger.child({module:'shutdown-incidents'}),notifyIncident:createEnforcementIncidentNotifier({notificationService:notificationStack.notificationService,recipientId:shutdownConfig.enforcement_alerts?.recipient_id,resolveRecipient:()=>configService.getHeadOfHousehold?.(householdId)})});
  const shutdownIncidentRepository=shutdownIncidents.repository;
  const shutdownIncidentReporter=shutdownIncidents.reporter;
  // Friction lockouts (the tracker's onDenied above trips this). Needs the
  // household timezone for its day count and its unlock times; without one,
  // cooldowns stay off rather than failing boot.
  const householdTimezone = configService.getTimezone?.() || null;
  try {
    // Supervision owns status and reconcile for the kiosk and never reads cooldowns,
    // so a tripped lockout would alert an admin while nothing went dark: stay off.
    if (parentalSupervision.enabled) throw Object.assign(new Error('supervision'), { supervision: true });
    const { KioskCooldownService } = await import('#apps/shutdown/KioskCooldownService.mjs');
    const { YamlKioskCooldownDatastore } = await import('#adapters/persistence/yaml/YamlKioskCooldownDatastore.mjs');
    const cooldownLogger = rootLogger.child({ module: 'kiosk-cooldown' });
    kioskCooldownService = new KioskCooldownService({
      repo: new YamlKioskCooldownDatastore({ configService, logger: cooldownLogger }),
      notify: createKioskCooldownNotifier({ notificationService: notificationStack.notificationService, recipientId: shutdownConfig.enforcement_alerts?.recipient_id, resolveRecipient: () => configService.getHeadOfHousehold?.(householdId), timezone: householdTimezone }),
      timezone: householdTimezone,
      onChanged: () => shutdownService.refresh(),
      logger: cooldownLogger,
    });
  } catch (error) {
    kioskCooldownService = null;
    if (error.supervision) rootLogger.warn('kiosk.cooldown.unavailable', { reason: 'supervision' });
    else rootLogger.warn('kiosk.cooldown.unavailable', { error: error.message, timezone: householdTimezone });
  }
  const shutdownService = new ShutdownService({
    incidentReporter:shutdownIncidentReporter,incidentReporting:shutdownIncidents.status,portalDeviceId:'portal',
    supervision:parentalSupervision.enabled?{
      activate:async({readerId,tagUid})=>parentalSupervision.service.stop({actor:{id:`nfc:${readerId??'configured-reader'}`,roles:['guardian'],authenticatedBy:'configured-nfc-trigger'},scopeId:parentalSupervision.configuration.scope_id??'child-public',source:'nfc',idempotencyKey:supervisionCommandId()}),
      status:async target=>{const deviceId=parentalSupervision.configuration.legacy_targets?.[target]??target.split(':').at(-1);const state=await parentalSupervision.service.status({deviceId});return {locked:state.active,lockedUntil:null,persistent:true,epoch:state.epoch};},
      reconcile:()=>parentalSupervision.service.reconcile(),
      diagnostics:async()=>({mode:'configured',enforcement:await parentalSupervision.health()}),
    }:null,
    repo: shutdownDatastore,
    notifier: { publishState: (payload) => eventBus.broadcast('shutdown.state', payload) },
    getPolicy: getShutdownPolicy,
    cue: shutdownCue,
    portal,
    cooldowns: kioskCooldownService,
    timezone: householdTimezone,
    scheduleEvery: (intervalMs, task) => {
      const timer = setInterval(task, intervalMs);
      timer.unref?.();
      return () => clearInterval(timer);
    },
    logger: rootLogger.child({ module: 'shutdown' }),
  });
  shutdownService.start();
  server?.once?.('close', () => {shutdownService.dispose();void shutdownIncidentRepository?.close().catch(error=>rootLogger.warn('shutdown.incidents.close_failed',{error:error.message}));});
  v1Routers.shutdown = createShutdownRouter({ shutdownService });

  // Weekly measures — the school board's ring figure. One registry, one
  // provider in v1; the seam exists so a second measure is a new file rather
  // than a refactor of this one. Read-only: it mints nothing and writes
  // nothing, it only sums what fitness already recorded.
  const {router: measuresRouter,fitnessRings,weeklyMeasures,measuresTimezone} = await createInstalledWeeklyMeasures({configService,householdId,fitnessServices,schoolLearnerDirectory,rootLogger,studyDayFor,isInWindow});
  v1Routers.measures = measuresRouter;

  // Weekly earnings preview — what each learner's week is worth in silver
  // under the household earn rules. Read-only (no ledger writes); evidence
  // through ports School and Fitness implement. Reads at /api/v1/earnings;
  // the teacher console's rate edits go through the school router's gate.
  // A failure here must not stop School booting: without it there is no
  // earnings preview, no payouts and no week close, and it says so.
  let economyEarnings = { router: null, payoutService: null, weekCloseService: null };
  // Achievement evidence for the gem rules (ops:docs/superpowers/specs/
  // 2026-11-04-achievement-gems-design.md): each module's provider. One that
  // cannot be built is left out and its gem rows read "can't tell".
  const achievementProviders = [];
  const addAchievementProvider = async (name, build) => {
    try { achievementProviders.push(await build()); } catch (error) { rootLogger.warn('economy.gems.provider-unavailable', { provider: name, error: error.message }); }
  };
  await addAchievementProvider('fitness', async () => {
    const { createFitnessAchievementProvider } = await import("../../__app_modules/wellness/fitness/server/application/measures/fitnessAchievementProvider.mjs");
    return createFitnessAchievementProvider({
      races: fitnessServices.cycleRaceService,
      cycleGameConfig: () => fitnessConfigService.getCycleGameConfig(householdId),
      gliderRuns: fitnessServices.skylineGliderRunService,
      gliderActs: fitnessServices.skylineGliderCourseCatalog,
      invadersRuns: fitnessServices.skylineInvadersRunService,
      reflexBallRuns: fitnessServices.reflexBallRunService,
      fitnessRings,
      sessions: fitnessServices.sessionService,
      householdId,
      logger: rootLogger.child({ module: 'fitness-achievements' }),
    });
  });
  await addAchievementProvider('piano', async () => {
    const { createPianoAchievementEvidence } = await import("../../__app_modules/learning/piano/server/composition/achievements.mjs");
    return createPianoAchievementEvidence({
      configService, dataService, rootLogger,
      rungLog: pianoGamesModule?.rungLog ?? pianoRungLog,
      gameHistory: pianoGamesModule?.repository ?? null,
      // The piano module's own stores, so their parse caches (already warm
      // from the kiosk) are shared: a second attempt store parsed a learner's
      // whole history again, ~1.5 s on the first Rewards Board read after a start.
      attemptStore: pianoAttemptStore ?? null,
      pieceLog: pianoPieceLog ?? null,
      medallionLog: pianoMedallionLog ?? null,
    });
  });
  await addAchievementProvider('school', async () => {
    const { createSchoolAchievementProvider } = await import("../../__app_modules/learning/school/server/application/SchoolAchievementProvider.mjs");
    const stores = schoolLifecycle?.stores ?? {};
    return createSchoolAchievementProvider({
      cardLadder: cardLadderStudy ?? null,
      readingLog: stores.readingLog ?? null,
      bookLog: stores.bookLog ?? null,
      books: stores.bookRepository ?? null,
      sessions: schoolLifecycle?.listLearnerSessions ?? null,
      curriculum: stores.curriculum ?? null,
      logger: rootLogger.child({ module: 'school-achievements' }),
    });
  });
  try {
    economyEarnings = await createEconomyEarningsRuntime({schoolLifecycle,economyApi,fitnessRings,schoolLearnerDirectory,measuresTimezone,rootLogger,achievementProviders,eventBus,
      sessionParticipants: async (sessionId) => {
        const id = String(sessionId ?? '').replace(/^fs_/, '');
        const session = await fitnessServices.sessionService.getSession(id, householdId, { decodeTimeline: false });
        return Object.keys(session?.participants ?? {});
      }});
    // Writers that announce nothing on the bus now drop the kept Rewards Board at once.
    earningsEvidenceHook.bind(economyEarnings.onEvidenceChanged);
    // The economy Admin's corrections and what-if: what the earn rules say a
    // learner is owed for a week (0 for anyone off the school roster), and the
    // payout that backfill and reprice pay through.
    const earningsPreview = economyEarnings.earningsPreview;
    economyApi.market.bindAdmin({
      // Backfill and reprice pay through the payout itself, per earning-line ref.
      payout: economyEarnings.payoutService,
      // What a learner is owed for a week: read fresh, null off the school
      // roster (application/admin/weekOwed.mjs).
      earningsPreview,
    });
  } catch (error) {
    rootLogger.error('economy.earnings.unavailable', { error: error.message });
  }
  v1Routers.earnings = economyEarnings.router;
  try {
    const { WeeklyMeasuresStateGatesProducer } = await import("../../__app_modules/wellness/fitness/server/application/measures/WeeklyMeasuresStateGatesProducer.mjs");
    fitnessStateGatesProducer = new WeeklyMeasuresStateGatesProducer({
      weeklyMeasures,
      publishAssertion: (assertion) => stateGatesModule.ingress.observe(
        householdId, fitnessStateGatesPrincipal, assertion,
      ),
      timezone: measuresTimezone,
      scheduler: stateGatesProducerScheduler,
      logger: rootLogger.child({ module: 'state-gates-fitness-producer' }),
    });
    await fitnessStateGatesProducer.start();
  } catch (err) {
    fitnessStateGatesProducer?.stop();
    fitnessStateGatesProducer = null;
    rootLogger.error('fitness.state-gates-producer.wiring-failed', { error: err.message });
  }
  // The action executor is deliberately late-bound: SchoolCalc is composed
  // before the existing print and trigger services, but scans cannot arrive
  // until boot is complete. This keeps one shared policy path rather than a
  // calculator-only printer or media dispatcher.
  schoolCalc.actionExecutor?.bind({
    printService: schoolPrintService,
    triggerDispatchService,
  });
  if (schoolCalc.studyOutcomeExecutor && schoolLifecycle.stores?.sessions) {
    schoolCalc.studyOutcomeExecutor.bind({ sessions: schoolLifecycle.stores.sessions });
  }

  // NFC taps arriving on a hardware-relay topic (the omr-relay carries an M5
  // Unit NFC alongside the bubble-sheet reader). TRANSPORT ONLY: every tap —
  // book sticker, learner card, unknown tag — goes to the same pipeline every
  // other reader in the house uses. What a learner card MEANS is the reader
  // location's `learner_action`, resolved in NfcResolver.
  const { createNfcTapIngress } = await import('#composition/modules/nfcTapIngress.mjs');
  // Reader id -> trigger location. Was a single global `location`, which
  // assumed every reader on this bus was in one room. The fallback names the
  // one reader that exists today so the study card keeps working without a
  // config edit; add a key here (or in school.yml) for each new relay reader.
  const nfcReaderLocations = configService.getHouseholdAppConfig?.(householdId, 'school')?.lifecycle?.nfcReaderLocations
    ?? { 'study-omr': 'study' };
  const nfcTapIngress = createNfcTapIngress({
    eventBus,
    topics: ['omr'],
    triggerDispatchService,
    shutdownService,
    getShutdownConfig: readShutdownConfig,
    readerLocations: nfcReaderLocations,
    logger: rootLogger.child({ module: 'nfc-tap' }),
  });

  // Every scan in the house resolves through ONE vocabulary. The five branches
  // the relay's `onScan` used to hold inline (school, nutriscan, UPC, trigger,
  // and the reader's route) live in `scanDispatch`, where each is a handler and
  // the routing decision belongs to `ScanCode`/`ScanDispatcher` rather than to
  // an `if` chain only the reader's configured route could steer.
  //
  // Every scan that WORKS today works identically. Four that do not are named
  // and pinned in `tests/unit/composition/scanDispatch.test.mjs`; the one to
  // know about here is that a namespaced code now dead-ends in its own domain
  // rather than falling through, so a malformed fridge code (`dl:99`) no longer
  // reaches the UPC lookup — and logs nothing on the barcode channel when it
  // happens. That is the dispatcher's claim-is-not-success rule, which exists so
  // a typo is never answered with a nonsense food. Do not read "refactor" as
  // "no observable difference on any path".
  //
  // Wired here (rather than in the earlier "Barcode ingress" block) because it
  // needs triggerDispatchService, which createTriggerApiRouter() just returned.
  const { TelegramNutribotIdentity } = await import("../../__app_modules/wellness/nutribot/server/adapters/TelegramNutribotIdentity.mjs");
  // `url_rules:` in household/hardware/barcode/config.yml — which printed web
  // links the house claims (e.g. Beeloo worksheet QRs → School). Compiled once,
  // leniently: a bad rule is logged and skipped, never fatal, since a throw here
  // would crashloop every other app this process runs over one YAML typo. (The
  // CLI simulator keeps the throwing form.)
  const { rules: scanUrlRules, errors: scanUrlRuleErrors } = compileUrlRulesLenient(
    configService.getHouseholdAppConfig(householdId, 'barcode')?.url_rules,
  );
  for (const ruleError of scanUrlRuleErrors) {
    emit(barcodeLogger ?? rootLogger, 'error', 'scan.url-rules.invalid', ruleError);
  }
  const scanDispatch = createScanDispatch({
    schoolLifecycle,
    book: bookScans,
    economy: { redeemScan: (args) => economyApi.market.redeemScan(args) },
    schoolCalcResultImporter: schoolCalc.resultImporter,
    triggerDispatchService,
    relayInstances: barcodeRelayInstances,
    relayConfig: barcodeRelayConfig,
    applyScanToComposition,
    // Both LATE-BOUND: constructed further down this function, long before any
    // scan arrives but well after this line. Read at scan time, never captured.
    getObservationService: () => observationService,
    getLogFoodFromUPC: () => nutribotServices.nutribotContainer.getLogFoodFromUPC(),
    nutribotIdentity: new TelegramNutribotIdentity({ configService, userIdentityService }),
    screenNames: barcodeScreenNames,
    urlRules: scanUrlRules,
    logger: rootLogger.child({ module: 'scan-dispatch' }),
    barcodeLogger,
  });

  // Persistence (per-device day-log under the barcode domain) and the relay's
  // own device/gatekeeper config are untouched by everything above — only
  // where a scan goes has ever changed here.
  if (acceptsRelay(barcodeRelayConfig)) createBarcodeRelay({
    relayGateway: new BarcodeFirmwareGateway({
      eventBus,
      defaultDevice: 'barcode-relay',
      defaultRoute: 'content',
      timezone: configService.getHouseholdTimezone?.(householdId),
    }),
    dayLog: relayDayLog({ persistence: { dir: barcodePersistDir } }, 'hardware/barcode/log', 'barcode_relay'),
    logger: rootLogger.child({ module: 'barcode-relay' }),
    // What each scan did is broadcast on `barcode-relay` as a `scan-outcome`
    // frame (the phone's /scan page shows it beside the scan). `dispatch` never
    // rejects (see its invariant); the wrapper's catch is the belt to that
    // braces, so a future change there cannot surface as an unhandled
    // rejection on a scan.
    onScan: createScanOutcomeBroadcast({
      handleScan: (relay) => scanDispatch.handleScan(relay),
      broadcast: (topic, payload) => eventBus.broadcast(topic, payload),
      // `emit` + `errText`, the same pair every `.catch` in `scanDispatch`
      // uses, and for the same two reasons. `errText` because reading a
      // rejection can itself throw (`{ get message() { throw } }`, a bare
      // `throw 'nope'`, a null-prototype value) and a throw INSIDE this
      // callback is an unhandledRejection nothing can catch. `emit` because
      // the logger has a transport behind it that can fail, and this is the
      // outermost catch on the scan path — there is nothing above it to
      // report to.
      onError: (relay, err) => emit(barcodeLogger, 'warn', 'scan.dispatch.failed', {
        device: relay?.device, error: errText(err),
      }),
    }),
  });

  // The phone's camera scanner (/scan). A scan posted here enters the bus as a
  // relay frame from the user's `transport: phone` barcode-scanner device, so
  // it shares the relay's dedupe, day log and scan vocabulary above.
  v1Routers.scanPhone = createScanPhoneRouter({
    householdId,
    phoneScanIngress: new PhoneScanIngress({
      devices: () => configService.getHouseholdDevices(householdId)?.devices || {},
      publisher: new EventBusScanFramePublisher({ eventBus }),
      logger: barcodeLogger ?? rootLogger,
    }),
  });

  rootLogger.info('barcode.pipeline.ready', {
    source: 'ble-relay',
    scanners: barcodeKnownScanners,
  });

  // Camera feeds
  const { createCameraServices } = await import('#composition/bootstrap.mjs');
  const { cameraService } = createCameraServices({
    configService,
    householdId,
    haGateway: homeAutomationAdapters.haGateway,
    stateGateway: virtualHardware?.cameraState,
    pictureOptions: virtualHardware?.cameraState && ((id) => virtualHardware.cameraState.pictureOptions(id)),
    logger: rootLogger.child({ module: 'camera' }),
  });

  v1Routers.camera = createCameraRouter({
    cameraService,
    cameraEvents: new CameraEvents({ publish: broadcastEvent }),
    logger: rootLogger.child({ module: 'camera-api' }),
  });

  const { createPrewarmRouter } = await import("./4_api/v1/routers/prewarm.mjs");
  v1Routers.prewarm = createPrewarmRouter({
    prewarmService,
    logger: rootLogger.child({ module: 'prewarm-api' })
  });

  // Messaging domain (provides telegramAdapter for chatbots)
  // System bot config (bot_id, webhook_path per platform) from system/config/bots.yml
  const systemBots = configService.getSystemConfig('bots') || {};
  // Webhook secret_token lives with the bot token in the system `telegram` credential;
  // bots.yml may still carry one (older layout).
  const telegramSecretFor = (bot) => {
    const auth = configService.getSystemAuth('telegram', bot);
    const fromAuth = auth && typeof auth === 'object' ? auth.secret_token : null;
    return (typeof fromAuth === 'string' && fromAuth) || systemBots[bot]?.telegram?.secret_token || '';
  };
  const gmailConfig = configService.getAppConfig('gmail') || {};

  // TelegramIdentityAdapter — single place for Telegram conversationId construction
  const telegramBotConfigs = {};
  for (const [botName, botConfig] of Object.entries(systemBots)) {
    if (botConfig?.telegram?.bot_id) {
      telegramBotConfigs[botName] = { botId: botConfig.telegram.bot_id };
    }
  }
  const telegramIdentityAdapter = new TelegramIdentityAdapter({
    userIdentityService,
    botConfigs: telegramBotConfigs,
    logger: rootLogger.child({ module: 'telegram-identity' }),
  });

  // NutriBot application config
  const nutribotConfig = configService.getAppConfig('nutribot') || {};

  // Create shared voice transcription service (used by all bot TelegramAdapters)
  // Reuses sharedAiGateway (same OpenAI adapter) for Whisper API transcription
  let voiceTranscriptionService = null;
  if (sharedAiGateway) {
    const { TelegramVoiceTranscriptionService } = await import('#adapters/messaging/TelegramVoiceTranscriptionService.mjs');
    const voiceHttpClient = new HttpClient({ logger: rootLogger.child({ module: 'voice-http' }) });
    voiceTranscriptionService = new TelegramVoiceTranscriptionService(
      // Base attribution only: SystemBotLoader narrows it per bot
      // (nutribot → health/voice-log, journalist, homebot).
      { openaiAdapter: scopedGateway(sharedAiGateway, { app: 'messaging' }) },
      { httpClient: voiceHttpClient, logger: rootLogger.child({ module: 'voice-transcription' }) }
    );
  }

  // Load system-level bots from config (system/bots.yml + the system `telegram` credential)
  // This creates bot adapters that can be looked up by household messaging platform
  try {
    const botsLoaded = loadSystemBots({
      httpClient: axios,
      // Base app only; SystemBotLoader narrows it per bot (later tags win).
      transcriptionService: scopedGateway(voiceTranscriptionService, { app: 'messaging' })
    });
    rootLogger.info('system.bots.loaded', { count: botsLoaded });
  } catch (err) {
    rootLogger.warn('system.bots.error', {
      reason: err.message,
      message: 'System bots not loaded - messaging services may not work'
    });
  }

  // Health's view of the shared gateway: its use cases narrow the feature
  // (photo-log, text-log, …) so the ledger answers "what does Health spend on".
  const nutribotAiGateway = scopedGateway(sharedAiGateway, { app: 'health' });
  // Nutribot voice memos: the default messaging adapter and the web capture path.
  const nutribotVoiceTranscription = scopedGateway(voiceTranscriptionService, { app: 'health', feature: 'voice-log' });

  // Default adapter uses nutribot token. Auth may be a string or an object
  // with a token property — passing the object through produced a broken
  // adapter (Telegram API 404s on every send).
  const nutribotTelegramAuth = configService.getSystemAuth('telegram', 'nutribot');
  const messagingServices = createMessagingServices({
    dataService,
    telegram: {
      token: (typeof nutribotTelegramAuth === 'string' ? nutribotTelegramAuth : nutribotTelegramAuth?.token) || ''
    },
    gmail: gmailConfig.credentials ? {
      credentials: gmailConfig.credentials,
      token: gmailConfig.token
    } : null,
    transcriptionService: nutribotVoiceTranscription,  // Voice message transcription (nutribot token)
    httpClient: axios,  // Required for TelegramAdapter API calls
    logger: rootLogger.child({ module: 'messaging' })
  });

  // The notification stack has no bot of its own, so it used to borrow
  // NutriBot's token. That turned the food-logging DM into the whole house's
  // alert firehose: two ceremony nudges a day that never stop (the periodId is
  // in the dedupeKey, so the cooldown can never collapse them) plus one message
  // per feedback recording (same problem — the item id is in the dedupeKey).
  // Mixing that into the nutrition conversation is what made all of it spam.
  //
  // So the telegram channel is deliberately left unwired until a dedicated
  // notifications bot exists. Nothing breaks: TelegramNotificationAdapter
  // reports every intent undelivered, the in-app card still lands, and the
  // governance ledger still records each intent — so
  // data/household/notifications/ledger.yml remains the running account of what
  // the future bot will inherit.
  //
  // To turn delivery back on, register the new bot in data/system/config/bots.yml
  // and point this at getMessagingAdapter(householdId, '<newbot>'). Do not point
  // it back at 'nutribot' (or at messagingServices.telegramAdapter, which is
  // built from the same NutriBot token) — that is the bug this replaced.
  notificationTelegram.adapter = null;

  const upcGateway = createHealthNutritionLookup({ rootLogger, nutribotConfig });
  healthBarcodeGateway = upcGateway;

  // Create conversation state store for nutribot (persists lastReportMessageId for cleanup)
  // Per-user storage: users/{username}/conversations/nutribot/
  const nutribotStateStore = new YamlConversationStateDatastore({
    dataService,
    botName: 'nutribot',
    userResolver,
    logger: rootLogger.child({ module: 'nutribot-state' })
  });

  // Get nutribot adapter from config-driven SystemBotLoader
  const nutribotTelegramAdapter = getMessagingAdapter(householdId, 'nutribot');

  const nutribotServices = await createNutribotServices({
    transcribeAudio: async ({ buffer, mimeType }) => {
      if (!nutribotVoiceTranscription) throw Object.assign(new Error('Transcription not configured'), { code: 'MISSING_CONFIG' });
      const extension = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' }[mimeType] || 'ogg';
      return (await nutribotVoiceTranscription.transcribe(buffer, { filename: `voice.${extension}`, contentType: mimeType })).text;
    },
    configService,
    dataService,
    telegramAdapter: nutribotTelegramAdapter,
    aiGateway: nutribotAiGateway,
    decisionGateway: scopedGateway(decisionGateway, { app: 'health' }),
    upcGateway,
    googleImageGateway: null,  // TODO: Add Google Image gateway when available
    conversationStateStore: nutribotStateStore,
    reportRenderer: nutribotReportRenderer,  // Canvas-based PNG report renderer
    nutribotConfig,
    reconciliationReader: healthServices.reconciliationReader,
    healthStore: healthServices.healthStore,
    catalogService: healthServices.catalogService,
    scaleRawConfig: configService.getHouseholdAppConfig(householdId, 'scales'),
    // Lazy proxy: agentOrchestrator is created later in createAgentsServices
    agentOrchestrator: { runAssignment: (...args) => v1Routers.agents?.orchestrator?.runAssignment(...args) },
    // Lazy proxy: the coaching trigger is built later in createAgentsServices
    mealCoachingTrigger: { notify: (args) => v1Routers.agents?.mealCoachingTrigger?.notify(args) ?? false },
    logger: rootLogger.child({ module: 'nutribot' })
  });

  startHealthScaleObservation({ userIdentityService, systemBots, eventBus, observationStore, nutribotServices, householdId, rootLogger, setObservationService: (service) => { observationService = service; },
    sendPush: createPushSender({ notificationService: notificationStack.notificationService, category: 'household_alert', source: 'food-scale', recipient: () => configService.getHeadOfHousehold?.() || null }) });

  const nutribotApiResult = createNutribotApiRouter({
    sponsoredMeals: scopedAuthRuntime && {
      runtime: scopedAuthRuntime,
      async analyze(apiKey, text) {
        const { OpenAIAdapter } = await import('#adapters/ai/OpenAIAdapter.mjs');
        // Nothing about a sponsored meal is logged: neither its text nor an error.
        const estimator = scopedGateway(wrapAiWire(new OpenAIAdapter({ apiKey }, {
          httpClient: axios, logger: {},
          aiUsageLedger: { record({ error, ...usage }) { aiUsageLedger?.record(usage); } },
        }), {}), { app: 'nutribot', feature: 'sponsored-meal' });
        return estimator.chat([
          { role: 'system', content: 'Estimate calories and macronutrients for the described meal.' },
          { role: 'user', content: text },
        ]);
      },
      recordUsage: row => dataService.system.writeAtomic(`auth/usage/${crypto.randomUUID()}`, row),
    },
    cleanupProvider: () => nutritionCleanup,
    nutribotServices,
    userResolver,
    userIdentityService,
    telegramIdentityAdapter,
    configService,
    defaultMember: configService.getHeadOfHousehold(),
    botId: systemBots.nutribot?.telegram?.bot_id || '',
    secretToken: telegramSecretFor('nutribot'),
    gateway: nutribotTelegramAdapter,
    aiGatewayAvailable: Boolean(nutribotAiGateway),
    logger: rootLogger.child({ module: 'nutribot-api' })
  });
  v1Routers.nutribot = nutribotApiResult.router;
  // Wire real adapter into the proxy now that it's available
  webNutribotAdapterProxy._delegate = nutribotApiResult.webNutribotAdapter;

  try {
    const { startNutritionSurfaceSync } = await import("../../__app_modules/wellness/health/server/composition/nutritionSurfaceSync.mjs");
    const receiptSync = startNutritionSurfaceSync({ configService, createDestinationFor: () => createNutribotDestinationResolver({ configService, userIdentityService }), dataService, nutribotServices,
      logger: rootLogger.child({ module: 'nutrition-surface-sync' }), server });
    nutritionReceiptPublisher = receiptSync.publisher || null;
  } catch (error) {
    rootLogger.warn('nutrition.surface.unavailable', { error: error.message });
  }

  // Journalist application
  const journalistConfig = configService.getAppConfig('journalist') || {};

  // Journalist's view of the shared AI adapter
  // An explicit journalist.yml ai.model replaces the shared adapter's fallback.
  const journalistAiGateway = withCallDefaults(scopedGateway(sharedAiGateway, { app: 'journalist' }), { model: journalistConfig.ai?.model });

  // Get journalist adapter from config-driven SystemBotLoader
  const journalistTelegramAdapter = getMessagingAdapter(householdId, 'journalist');

  // Create conversation state store for journalist
  // Per-user storage: users/{username}/conversations/journalist/
  const journalistStateStore = new YamlConversationStateDatastore({
    dataService,
    botName: 'journalist',
    userResolver,
    logger: rootLogger.child({ module: 'journalist-state' })
  });

  const knowledgeSend=({username,text,choices,parseMode})=>journalistTelegramAdapter.sendMessage(
    telegramIdentityAdapter.resolve('journalist',{username}).conversationIdString,text,
    {choices,inline:true,...(parseMode?{parseMode}:{})},
  );
  const knowledgeTimezone=username=>configService.getUserProfile(username)?.timezone
    ??configService.getHouseholdTimezone(configService.getUserHouseholdId(username));
  let knowledgeRuntime=null;
  const workIdentityForUser=username=>({username,senderId:String(userIdentityService.resolvePlatformId('telegram',username)),conversationId:telegramIdentityAdapter.resolve('journalist',{username}).conversationIdString});
  const workEvidence=createAuthoredJournalEvidence({loadJournal:createJournalKnowledgeSource({userDirForUser:username=>configService.getUserDir(username)}),identityForUser:workIdentityForUser,timezoneForUser:workTimezone,logger:rootLogger.child({app:'work',module:'journal-evidence'})});
  workRuntime=createWorkRuntime({
    configuration:workConfiguration,environment:process.env.DAYSIDE_ENV||'docker',hostId:hostname(),isDocker,dataDir:configService.getDataDir(),
    rootForUser:username=>path.join(configService.getUserDir(username),'work'),activityRootForUser:username=>path.join(configService.getUserDir(username),'lifelog'),userTimezone:workTimezone,clock:Date.now,scheduler:new NodeApplicationScheduler(),
    readCurrent:(username,provider)=>dataService.user.read(`current/${provider}`,username),readHealth:(username,provider)=>dataService.user.read(`current/${provider}-health`,username),readHistory:(username,provider)=>dataService.user.read(`lifelog/${provider}`,username),
    identityForUser:workIdentityForUser,
    readKnowledgeAttentionHistory:input=>knowledgeRuntime?.attentionHistory?.read(input)??Promise.resolve({available:false,deliveries:[],reservations:[],unansweredInvitations:[]}),
    knowledgeAttentionGate:input=>knowledgeRuntime?.workBridge?.attentionGate(input)??Promise.resolve({mode:'legacy',reason:'unavailable',questionCount:2}),
    knowledgeAttentionEligibility:input=>knowledgeRuntime?.workBridge?.attentionEligibility(input)??Promise.resolve({}),
    knowledgeLinkCandidates:input=>knowledgeRuntime?.workBridge?.linkCandidates(input)??Promise.resolve({available:false,items:[],revision:'unavailable',nextCursor:null}),
    pendingKnowledgeReview:input=>knowledgeRuntime?.workBridge?.pendingReview(input)??Promise.resolve({available:false,ids:[],count:0,revision:'unavailable'}),
    journalEvidence:workEvidence,gateway:sharedAiGateway,httpClient:new HttpClient({logger:rootLogger.child({app:'work',module:'http'})}),
    getUserAuth:(service,username)=>configService.getUserAuth(service,username),getHouseholdAuth:service=>configService.getHouseholdAuth(service,householdId),serviceAddress:service=>configService.resolveServiceUrl(service),send:knowledgeSend,
    knowledgeBridge:{applyProviderEvent:input=>knowledgeRuntime?.workBridge?knowledgeRuntime.workBridge.applyProviderEvent(input):Promise.resolve({applied:false,reason:knowledgeRuntime?'kb_disabled':'kb_starting',pending:!knowledgeRuntime})},
    harvesterService:harvesterServices.harvesterService,webhookSecret:telegramSecretFor('journalist'),
    // Web principals (triage): the login session must be live AND belong to the user it claims.
    isActiveSession:(sid,username)=>Boolean(sid)&&authSessionStore.list().some(row=>row.id===sid&&row.username===username),
    identityForSender:senderId=>{const username=userIdentityService.resolveUsername('telegram',senderId);if(!username)return null;try{return workIdentityForUser(username);}catch{return null;}},
    logger:rootLogger.child({app:'work',module:'coordination'}),
  });
  knowledgeRuntime=createKnowledgeRuntime({
    configuration:configService.getHouseholdAppConfig(householdId,'lifelog')??{},
    environment:process.env.DAYSIDE_ENV||'docker',hostId:hostname(),
    configService,dataService,userIdentityService,telegramIdentityAdapter,gateway:sharedAiGateway,
    webhookSecret:telegramSecretFor('journalist'),
    scheduler:new NodeApplicationScheduler(),clock:Date.now,send:knowledgeSend,
    callBudget:workRuntime.callBudget,attentionBudget:workRuntime.attention,
    reviewInvitations:input=>workRuntime.conversation?.deliverWeeklyReview(input)??Promise.resolve({handled:false}),
    verifyProviderEvent:input=>workRuntime.activities?.verifyProviderEvent(input)??Promise.resolve({valid:false,closureAllowed:false}),
    logger:rootLogger.child({app:'lifelog',module:'knowledge'}),
  });
  await workRuntime.start().catch(error=>rootLogger.warn?.('work.start.failed',{reason:error.code??'startup_failed'}));
  await knowledgeRuntime.start();
  for(const username of Object.keys(workConfiguration()?.work?.users??{}))await workRuntime.activities?.flush({username,asOf:Date.now()}).catch(error=>rootLogger.warn?.('work.activity.start-pending',{reason:error.code??'projection_failed'}));
  process.once('SIGTERM',()=>{void knowledgeRuntime.dispose().catch(error=>rootLogger.warn?.('lifelog.knowledge.dispose-failed',{reason:error.code??'shutdown_failed'}));});
  process.once('SIGTERM',()=>{void workRuntime.dispose().catch(error=>rootLogger.warn?.('work.dispose.failed',{reason:error.code??'shutdown_failed'}));});

  triageRuntime = createTriageRuntime({
    configuration: () => configService.getHouseholdAppConfig(householdId, 'triage') ?? {},
    defaultUsername: configService.getHeadOfHousehold(),
    isKnownUser: (username) => (configService.getHouseholdUsers(householdId) || [])
      .map((u) => (typeof u === 'string' ? u : (u?.username || u?.userId || u?.name)))
      .includes(username),
    dataService, work: workRuntime,
    createMailClient: new GoogleGmailClientFactory({ configService, CredentialScope }).create,
    decisionGateway: scopedGateway(decisionGateway, { app: 'life', feature: 'triage' }),
    aiGateway: scopedGateway(sharedAiGateway, { app: 'life', feature: 'triage' }),
    ownerName: (username) => { const p = configService.getUserProfile(username); return p?.display_name || p?.name || username; },
    userTimezone: workTimezone,
    // The schedule is registered below, once agentsServices.scheduler exists.
    agentsScheduler: null, clock: Date.now,
    logger: rootLogger.child({ app: 'triage' }),
  });
  await triageRuntime.start();
  v1Routers.triage = triageRuntime.router;
  process.once('SIGTERM', () => { void triageRuntime.dispose().catch((error) => rootLogger.warn?.('triage.dispose.failed', { reason: error.code ?? 'shutdown_failed' })); });

  const journalistServices = createJournalistServices({
    knowledgeRuntime,knowledgeSend,workRuntime,workSend:knowledgeSend,userTimezone:knowledgeTimezone,clock:Date.now,pianoSessionReader,
    dataService,
    configService,
    telegramAdapter: journalistTelegramAdapter,
    aiGateway: journalistAiGateway,
    userResolver,
    conversationStateStore: journalistStateStore,
    quizRepository: null,  // TODO: Add quiz repository when available
    logger: rootLogger.child({ module: 'journalist' })
  });

  v1Routers.journalist = createJournalistApiRouter({
    journalistServices,
    configService,
    userResolver,
    userIdentityService,
    telegramIdentityAdapter,
    botId: systemBots.journalist?.telegram?.bot_id || '',
    secretToken: telegramSecretFor('journalist'),
    gateway: journalistTelegramAdapter,
    aiGatewayAvailable: Boolean(journalistAiGateway),
    logger: rootLogger.child({ module: 'journalist-api' })
  });

  // HomeBot application
  const homebotConfig = configService.getAppConfig('homebot') || {};

  // HomeBot's view of the shared AI adapter
  const homebotAiGateway = scopedGateway(sharedAiGateway, { app: 'homebot' });

  // Get homebot adapter from config-driven SystemBotLoader
  const homebotTelegramAdapter = getMessagingAdapter(householdId, 'homebot');

  // Create conversation state store for homebot
  // Per-user storage: users/{username}/conversations/homebot/
  const homebotStateStore = new YamlConversationStateDatastore({
    dataService,
    botName: 'homebot',
    userResolver,
    logger: rootLogger.child({ module: 'homebot-state' })
  });

  const homebotServices = createHomebotServices({
    telegramAdapter: homebotTelegramAdapter,
    aiGateway: homebotAiGateway,
    addSelections: gratitudeServices.addSelections,
    configService,
    conversationStateStore: homebotStateStore,
    websocketBroadcast: broadcastEvent,
    logger: rootLogger.child({ module: 'homebot' })
  });

  v1Routers.homebot = createHomebotApiRouter({
    homebotServices,
    userResolver,
    userIdentityService,
    telegramIdentityAdapter,
    botId: systemBots.homebot?.telegram?.bot_id || '',
    secretToken: telegramSecretFor('homebot'),
    gateway: homebotTelegramAdapter,
    logger: rootLogger.child({ module: 'homebot-api' })
  });

  // Agents services — build orchestrator + services without constructing a router
  const agentsServices = await createAgentsServices({
    jobDispatch: dispatchForScheduler(jobDispatch, 'agent_scheduler'),
    allowsJob: jobKey => features.allowsJob(jobKey),
    logger: rootLogger.child({ module: 'agents-api' }),
    agentUsageRecorder,
    healthStore: healthServices.healthStore,
    healthService: healthServices.healthService,
    fitnessPlayableService,
    sessionService: fitnessServices.sessionService,
    mediaProgressMemory,
    dataService,
    configService,
    aiGateway: scopedGateway(sharedAiGateway, { app: 'agents' }),
    httpClient: axios,
    messagingGateway: nutribotTelegramAdapter,
    // Nutribot chat ID for agent→Telegram delivery
    // extractChatId splits on '_' and takes last segment, so just pass raw chatId
    // TODO: derive chatId from user identity mapping instead of hardcoding
    conversationId: '575596036',
    nutriListStore: healthServices.nutriListStore,
    // Task 9: pass foodLogStore so NutritionEventAdapter can be wired for baselines
    foodLogStore: nutribotServices.foodLogStore,
    nutribotConfig,
    lifeplanServices: {
      container: lifeplanResult.container,
      services: lifeplanResult.services,
      aggregator: lifelogServices.lifelogAggregator,
    },
    // Real notification delivery for agent tools (was a no-op stub fallback)
    notificationService: notificationStack.notificationService,
    // Same instance the health router uses (already delegated to the real
    // WebNutribotAdapter by this point — nutribotApiResult ran above).
    webNutribotAdapter: webNutribotAdapterProxy,
  });

  try {
    const { createNutritionCleanup } = await import("../../__app_modules/wellness/health/server/composition/nutritionCleanup.mjs");
    nutritionCleanup = createNutritionCleanup({ configService, createDestinationFor: () => createNutribotDestinationResolver({ configService, userIdentityService, optional: true }), dataService, nutribotServices, upcGateway,
      decisionGateway: scopedGateway(decisionGateway, { app: 'health' }),
      agentOrchestrator: agentsServices.agentOrchestrator, usageRecorder: agentUsageRecorder,
      logger: rootLogger.child({ module: 'nutrition-cleanup' }), server,
      journalSource: process.env.DAYSIDE_ENV || 'docker', usageLedger: aiUsageLedger,
      scheduled: enableScheduler && (process.env.NODE_ENV === 'production' || process.env.ENABLE_CRON === 'true') });
  } catch (error) {
    rootLogger.error('nutrition.cleanup.unavailable', { error: error.message });
  }

  // Weekly earnings payouts (economy B3): mint what the earnings preview
  // says was earned. Settles on school outcomes and piano lessons (debounced
  // per learner and week) and in the hourly reconcile. Gated like the other
  // scheduled jobs; inert while economy/config.yml reads `mode: off`, and
  // `dry-run` only logs. School's own per-unit reward
  // (`lifecycle.economy.enabled`) stays off so a unit is never paid twice.
  // Skipped when the earnings runtime did not build (economy.earnings.unavailable).
  // The Sunday week close (economy B4) starts with them: settle the week once
  // more, then unspent silver converts to gold on `week_close.cron` (read at
  // boot; a change needs a restart). Same gate and modes as the payouts.
  const economyJobs = startEconomyJobs({
    runtime: economyEarnings,
    config: economyApi.configProjection,
    householdId,
    enabled: enableScheduler && (process.env.NODE_ENV === 'production' || process.env.ENABLE_CRON === 'true'),
    eventBus,
    scheduler: agentsServices.scheduler,
    logger: rootLogger,
  });
  server?.once?.('close', () => economyJobs.stop());
  process.once('SIGTERM', () => economyJobs.stop());

  // Lifeplan ceremony reminders — hourly check for due ceremonies across all
  // users with a life plan. CeremonyScheduler gates each ceremony to its
  // household-local delivery hour (plan.ceremonies[type].at or per-type
  // default), so each nudge fires at most once per day. Dedupe is per period
  // via ceremony records, so a completed ceremony is never re-notified.
  // Teacher backlog nudge (teacher-console advocacy A1): a child's session
  // BLOCKS on review, so the teachers must be told, not left to poll.
  // Hourly check, deduped per study-day+counts, so a stable backlog nudges
  // once and a grown one nudges again — Telegram via the same notification
  // stack the lifeplan ceremonies use, with a tappable console link.
  if (agentsServices.scheduler && notificationStack?.notificationService) {
    agentsServices.scheduler.registerTask('school:teacher-backlog-nudge', '0 * * * *', async () => {
      try {
        const pendingReview = schoolLifecycle.stores?.reviewQueue
          ? (await schoolLifecycle.stores.reviewQueue.listPending()).length : 0;
        const pendingPrints = schoolPrintService ? schoolPrintService.listPending().length : 0;
        if (!pendingReview && !pendingPrints) return;
        // Re-read fresh from disk so a teacher added to school.yml since boot
        // is nudged this hour, not only after a restart; fall back to the
        // boot-cached snapshot on any reload failure (missing file, disk
        // error) so the task never throws.
        let freshSchoolConfig;
        try {
          freshSchoolConfig = await configService.reloadHouseholdAppConfig?.(null, 'school');
        } catch (err) {
          rootLogger.warn('school.teacher-nudge.reload-failed', { error: err.message });
        }
        const teacherIds = (freshSchoolConfig || configService.getHouseholdAppConfig(null, 'school') || {}).teachers ?? [];
        rootLogger.info('school.teacher-nudge.teachers', { count: teacherIds.length });
        const day = new Date().toISOString().slice(0, 10);
        const parts = [];
        if (pendingReview) parts.push(`${pendingReview} item${pendingReview === 1 ? '' : 's'} waiting on a mark`);
        if (pendingPrints) parts.push(`${pendingPrints} print${pendingPrints === 1 ? '' : 's'} awaiting approval`);
        for (const username of teacherIds) {
          // eslint-disable-next-line no-await-in-loop
          await notificationStack.notificationService.send({
            title: 'School backlog',
            body: `${parts.join(' and ')} — a child may be blocked on you.`,
            category: 'school',
            urgency: 'normal',
            actions: [{ label: 'Open the console', action: 'open', data: { url: '/school/teacher' } }],
            metadata: { username },
            // Once per study day per teacher — count changes must not
            // re-nudge (the 60-min category cooldown in notifications.yml is
            // the belt; this key is the braces).
            dedupeKey: `school-backlog:${username}:${day}`,
          });
        }
      } catch (err) {
        rootLogger.warn('school.teacher-nudge.failed', { error: err.message });
      }
    });
  }

  // The digest's read-only summary feeds the office paper's school line; it
  // stays null when the digest is not wired (dev, no cron, disabled).
  let schoolDayDigest = null;
  // Parent digest (school economy C6): one push to each teacher at the
  // economy catalog's `digest.cron` (read here, at boot: a change needs a
  // restart; null registers nothing) summing each child's school day, plus a
  // `zero-days` alert after `digest.zero_days_alert` study days in a row with
  // work asked and none done. A push held by quiet hours is resent by an
  // hourly retry tick. Gated like the economy payouts.
  if (agentsServices.scheduler && notificationStack?.notificationService
      && schoolLifecycle.useCases?.getLearnerDayCompletion) {
    try {
      const { createSchoolDayDigest } = await import("../../__app_modules/learning/school/server/composition-day-digest.mjs");
      schoolDayDigest = createSchoolDayDigest({
        economyConfig: economyApi.configProjection,
        economyService: economyApi.economyService,
        // One zone and 4 am boundary for both School's day and the economy's
        // (getHouseholdTimezone || 'UTC', set where economyApi is built).
        studyCalendar: economyApi.studyCalendar,
        roster: () => schoolLearnerDirectory.listLearners(),
        learnerName: learnerDisplayName,
        getLearnerDayCompletion: schoolLifecycle.useCases.getLearnerDayCompletion,
        termVerdicts: schoolLifecycle.useCases.termVerdicts ?? null,
        sessions: schoolLifecycle.stores?.sessions ?? null,
        notificationService: notificationStack.notificationService,
        teachers: () => (configService.getHouseholdAppConfig(null, 'school') || {}).teachers ?? [],
        logsDir: path.join(configService.getMediaDir(), 'logs'),
        scheduler: agentsServices.scheduler,
        enabled: enableScheduler && (process.env.NODE_ENV === 'production' || process.env.ENABLE_CRON === 'true'),
        logger: rootLogger.child({ module: 'school-parent-digest' }),
      });
    } catch (err) {
      rootLogger.error('school.parent-digest.unavailable', { error: err.message });
    }
  }

  // Relay staleness watchdog — the hardware relays are pass-throughs that keep
  // no liveness state, so a dead ESP board is invisible except as history that
  // stopped being written. The kitchen relay sat dark 2026-07-31 → 2026-08-12
  // (12 days) and only surfaced because someone went looking. This turns that
  // into a same-day Telegram alert.
  //
  // ONLY the kitchen board is watched, deliberately. This detects "no frames
  // from <source>", not "board offline" — no relay sends a hello or keepalive
  // on connect, so an idle board is indistinguishable from a dead one. That is
  // tolerable for the kitchen relay, whose scale rests connected on the shelf
  // and heartbeats at 0.5 Hz. It is NOT tolerable for the OBD relay (in a car,
  // legitimately absent for days) or the OMR relay (used a few times a term),
  // which would page constantly. Add them only once the firmware sends a
  // heartbeat frame that means "I am alive" independent of its peripherals.
  //
  // 12h threshold: long enough to sleep through a quiet kitchen overnight with
  // the scale switched off, short enough that a real death is same-day news.
  //
  // TIGHTEN THIS TO ~1h ONCE THE BOARD RUNS THE HELLO-FRAME FIRMWARE (a 60s
  // liveness heartbeat, added 2026-08-12 but NOT yet flashed). Until that build
  // is actually on the board, silence still just means "the scale is switched
  // off" and a short threshold would cry wolf every evening. The hello frame
  // also carries the board's post-mortem, which the watchdog logs as
  // `relay_watchdog.boot` whenever the NVS boot counter moves — that is where a
  // TASK_WDT (loop wedged, watchdog recovered it) or BROWNOUT (bad supply)
  // reset shows up.
  if ((acceptsRelay(scalesConfig) || acceptsRelay(barcodeRelayConfig))
    && agentsServices.scheduler && notificationStack?.notificationService) {
    const relayWatchdog = createRelayWatchdog({
      relayGateway: new RelayWatchdogFirmwareGateway({ eventBus }),
      sources: {
        // The unified kitchen board and the legacy per-board sources it may
        // still emit if an older firmware is flashed (see foodScaleRelay's
        // INGEST_SOURCES) — any of the three proves the board is alive.
        'kitchen-relay': { label: 'Kitchen relay', thresholdMs: 12 * 3600_000 },
        'food-scale-relay': { label: 'Kitchen relay (legacy scale source)', thresholdMs: 12 * 3600_000 },
      },
      logger: rootLogger.child({ module: 'relay-watchdog' }),
      onStale: ({ label, silentMs, lastSeenAt }) => {
        const hours = Math.round(silentMs / 3600_000);
        // Resolve the board's status page from devices.yml rather than hardcoding
        // an IP here — the whole point of that entry is being the one place the
        // address lives. Read at send time so a config reload is picked up.
        let statusHint = '';
        try {
          const dev = configService.getDeviceConfig?.('kitchen-relay');
          const host = dev?.host || dev?.mdns;
          if (host) statusHint = ` Status: http://${host}${dev.port && dev.port !== 80 ? `:${dev.port}` : ''}${dev.endpoints?.status || '/status'}`;
        } catch { /* a missing device entry must not block the alert */ }
        notificationStack.notificationService.send({
          title: 'Relay has gone quiet',
          body: `${label} has sent nothing for ${hours}h (last frame ${new Date(lastSeenAt).toLocaleString()}). `
            + `Check that it has power.${statusHint}`,
          category: 'system',
          // HIGH is what routes this off the dashboard and onto a phone; see
          // DEFAULT_PREFERENCES in 5_composition/modules/notifications.mjs.
          urgency: 'high',
          dedupeKey: `relay-stale:${label}:${lastSeenAt}`,
        }).catch((err) => rootLogger.warn('relay-watchdog.notify-failed', { error: err.message }));
      },
      onRecover: ({ label, silentMs }) => {
        rootLogger.info('relay-watchdog.recovered', { label, silentMs });
      },
    });
    agentsServices.scheduler.registerTask('hardware:relay-watchdog', '*/30 * * * *', async () => {
      // A virtual scale rests for days between visitors, so nobody is told about that.
      if (!virtualHardware?.hardware) relayWatchdog.check();
    });
  }

  // The household roster for any picker outside one app (the tablet's parent menu):
  // GET /api/v1/household/roster.
  v1Routers.household = createHouseholdRouter({ userService });
  // The one device registry: every device, what it runs and whether it can be heard
  // (composition: deviceRegistry). The admin page and the phone's Devices tab read it.
  const readScreen = (deviceId) => deviceLivenessService.getLastSnapshot(deviceId);
  const readNow = (deviceId) => nowOn(deviceLivenessService.activityService, deviceId);
  const deviceCommands = createDeviceCommands({ reports: deviceReports, names: hardwareNames, configService,
    readHeld: (deviceId) => heldOn(deviceLivenessService.activityService, deviceScreens.addressOf(deviceId)),
    readControls: (deviceId) => controlsOn(deviceLivenessService.activityService, deviceId), sessions: sessionControlService,
    android: () => deviceRemoteAdministrationService, logger: rootLogger.child({ module: 'device-commands' }) });
  const deviceRegistry = createDeviceRegistry({
    eventBus, playbackHubContainer, dataService, configService, checkoutDirectory: __dirname, logger: rootLogger,
    haGateway: householdAdapters?.has?.('home_automation') ? householdAdapters.get('home_automation') : null,
    readScreen, readNow, readReport: (deviceId) => deviceReports.latest(deviceId), readDisplays: screenPairs.displays, readScreens: screenPairs.screens, readCommands: (deviceId) => deviceCommands.commands(deviceId),
    isPhonePresent: (deviceId) => getPhoneInboxService().isPresent(deviceId),
    // Built further down with the admin services; only asked once the server is up.
    readAndroidStatus: (deviceId) => deviceRemoteAdministrationService.getStatus(deviceId),
    readLock: (deviceId) => kioskLockWatch.describe(deviceId),
  });
  v1Routers.fleet = createFleetRouter({ deviceRegistry, deviceCommands, hardwareManifests, packages: () => devicePackages, screenChecks: () => screenChecks,
    operatorOf: createOperatorCheck({ registry: pairAhead?.registry ?? workloads, householdId: configService.getDefaultHouseholdId(),
      enforced: rollout.required, scopedAuth: scopedAuthRuntime, identify: pairAhead?.identify }),
    hardwareChecks: createHardwareChecks({ eventBus, logDispatcher: getDispatcher(), dataService, logger: rootLogger.child?.({ module: 'hardware-checks' }) ?? rootLogger }) });
  agentsServices?.scheduler?.registerTask('hardware:device-registry', '*/5 * * * *', () => deviceRegistry.refresh());

  // Playback stall watchdog — the kiosk half of the same idea. On 2026-08-16 a
  // child sat in front of a wedged piano kiosk for 17 minutes: the APK watchdog
  // read 37 fps, heartbeats arrived every second, and every health check we
  // owned said HEALTHY, because all of them measured frame rate or beat arrival
  // rather than progress. PlaybackStallDetector reads the `position` the 5s
  // device-state heartbeat has always carried and alerts when a device claiming
  // `playing` stops advancing. It rides the event bus directly, so no scheduler
  // tick is involved — the verdict lands on the heartbeat that proves it.
  if (notificationStack?.notificationService) {
    createPlaybackStallDetector({
      presenceGateway: devicePresenceGateway,
      logger: rootLogger.child({ module: 'playback-stall' }),
      onStall: ({ deviceId, contentId, title, position, stalledForMs }) => {
        const minutes = Math.max(1, Math.round(stalledForMs / 60_000));
        notificationStack.notificationService.send({
          title: 'A screen is stuck',
          body: `${deviceId} says it is playing ${title || contentId || 'something'} `
            + `but the playhead has not moved in ${minutes} minute${minutes === 1 ? '' : 's'} `
            + `(stuck at ${Math.round(position)}s). Someone is probably waiting in front of it.`,
          category: 'system',
          // HIGH routes this to a phone rather than an in-app card; the whole
          // point is reaching someone who is NOT looking at the dashboard. See
          // DEFAULT_PREFERENCES in 5_composition/modules/notifications.mjs.
          urgency: 'high',
          // One alert per episode per item. The detector already latches, so
          // this is the belt to that pair of braces: it also survives a restart,
          // which would otherwise re-arm the detector and re-alert.
          dedupeKey: `playback-stall:${deviceId}:${contentId || 'unknown'}`,
        }).catch((err) => rootLogger.warn('playback-stall.notify-failed', { error: err.message }));
      },
      onRecover: ({ deviceId, reason, stalledForMs }) => {
        rootLogger.info('playback-stall.cleared', { deviceId, reason, stalledForMs });
      },
    });
  }

  // Content-tree manifest (admin advocacy #20): nightly hash of the authored
  // school content; the diff vs yesterday is logged and the manifest file is
  // the record — version control the Dropbox-synced volume can't safely have.
  if (agentsServices.scheduler) {
    agentsServices.scheduler.registerTask('school:content-manifest', '50 3 * * *', async () => {
      try {
        const { ContentTreeManifest } = await import("../../__app_modules/learning/school/server/adapters-content-content-tree-manifest.mjs");
        new ContentTreeManifest({
          contentDir: path.join(contentPath, 'school'),
          manifestFile: configService.getRuntimeCachePath('school/content-manifest.yml'),
          logger: rootLogger.child({ module: 'school-content-manifest' }),
        }).run();
      } catch (err) {
        rootLogger.warn('school.content-manifest.failed', { error: err.message });
      }
    });
  }

  // School retention sweep (admin advocacy A5): the one scheduled janitor
  // for the household stores that grew forever. Daily at 03:30 — before the
  // 4am study-day roll, after the house is asleep.
  if (agentsServices.scheduler && schoolDatastore) {
    agentsServices.scheduler.registerTask('school:retention-sweep', '30 3 * * *', async () => {
      try {
        const { SchoolRetentionSweep } = await import("../../__app_modules/learning/school/server/application-school-retention-sweep.mjs");
        const sweep = new SchoolRetentionSweep({
          datastore: schoolDatastore,
          schoolService,
          logger: rootLogger.child({ module: 'school-retention' }),
        });
        await sweep.execute();
      } catch (err) {
        rootLogger.warn('school.retention.failed', { error: err.message });
      }
    });
  }

  registerHealthMaintenance({ healthServices, rootLogger, scheduler: agentsServices.scheduler });

  registerLifeplanMaintenance({ agentsServices, lifeplanResult, rootLogger });
  triageRuntime.registerSchedule(agentsServices.scheduler);

  // Fitness recap sweep — safety net that recaps sessions ended via the common
  // paths (inactivity, closed tab, crash) that never fire a per-event trigger,
  // reclaiming their orphaned frames via the use case's cleanup-on-success.
  // Runs on the agents Scheduler (Docker/prod-gated, so no dev-zombie double-fire).
  if (agentsServices.scheduler && v1Routers.fitness?.recapSweep) {
    agentsServices.scheduler.registerTask('fitness:recap-sweep', '*/10 * * * *', async () => {
      await v1Routers.fitness.recapSweep.run();
    });
  }

  // Trash retention: hard-delete recap frames that have sat in `_trash` past the
  // 7-day window (frames are soft-deleted there after a confirmed recap). Daily is
  // plenty for a 7-day TTL. The ONLY hard-delete in the session media lifecycle,
  // and it only ever touches the `_trash` root.
  if (agentsServices.scheduler && v1Routers.fitness?.trashRetentionSweep) {
    agentsServices.scheduler.registerTask('fitness:trash-retention', '17 4 * * *', async () => {
      await v1Routers.fitness.trashRetentionSweep.run();
    });
  }

  // Voice-memo retry worker — the second half of durable capture. Recordings
  // are written to disk before transcription, so a provider outage leaves a
  // retryable artifact rather than nothing; this drains that queue, reclaims
  // leases from attempts that died mid-flight, and enforces the retention that
  // keeps raw voice from outliving its purpose. Every minute, because the
  // first backoff rung is 60s and a person is waiting on their memo.
  if (agentsServices.scheduler && v1Routers.fitness?.voiceMemoRetryWorker) {
    agentsServices.scheduler.registerTask('fitness:voice-memo-retry', '* * * * *', async () => {
      await v1Routers.fitness.voiceMemoRetryWorker.tick();
    });
  }

  // Drain only committed Fitness transport incidents through the same
  // production scheduler lifecycle as the existing voice-memo retry worker.
  if (agentsServices.scheduler && v1Routers.fitness?.transportIncidentRetryWorker) {
    v1Routers.fitness.transportIncidentRetryWorker.register(agentsServices.scheduler);
  }

  // Strava reconciliation sweep — propagates LOCAL session corrections (splits,
  // edited primary media, late voice memos) back to Strava without waiting for
  // the next workout's webhook to opportunistically trigger reconcile(). The
  // service's own 1-hour per-session cooldown (last_reconciled_at) prevents
  // thrash; this just guarantees the lookback window is actually swept.
  if (agentsServices.scheduler && stravaReconciliationService) {
    agentsServices.scheduler.registerTask('fitness:strava-reconcile', '23 * * * *', async () => {
      await stravaReconciliationService.reconcile();
    });
  }
  // Strava sync health — reads recorded state only (no Strava calls); pushes
  // on a healthy<->stale transition. Separate from the stages it watches, so a
  // sweep that stops running is still noticed.
  if (agentsServices.scheduler && stravaSyncHealth) {
    agentsServices.scheduler.registerTask('fitness:strava-sync-health', '*/15 * * * *', async () => {
      await stravaSyncHealth.evaluate();
    });
  }

  // Mount each registered agent's HTTP surface (run, run-stream, run-background) via mountAgentHttp
  for (const { id: agentId } of agentsServices.orchestrator.list()) {
    mountAgentHttp(app, {
      orchestrator: agentsServices.orchestrator,
      agentId,
      mountPath: '/api/v1/agents',
      wireFormat: 'native',
      logger: rootLogger.child({ module: `agents/${agentId}` }),
    });
  }

  // Memory CRUD router — mounted once for all agents (Phase 3 T4)
  const { AgentMemoryAdministrationService } = await import("../../__capabilities/agent-runtime/server/application/AgentMemoryAdministrationService.mjs");
  const { WorkingMemoryState } = await import("../../__capabilities/agent-runtime/server/application/framework/WorkingMemory.mjs");
  v1Routers.agentMemory = createAgentMemoryRouter({
    memoryAdministration: new AgentMemoryAdministrationService({
      orchestrator: agentsServices.orchestrator,
      workingMemory: agentsServices.workingMemory,
      createEmptyState: () => new WorkingMemoryState(),
    }),
    logger: rootLogger.child({ module: 'agent-memory' }),
  });
  app.use('/api/v1/agents', v1Routers.agentMemory);

  // Listing + assignments router — mounted once for all agents (Phase 3 T5)
  v1Routers.agentMeta = createAgentMetaRouter({
    orchestrator: agentsServices.orchestrator,
    logger: rootLogger.child({ module: 'agent-meta' }),
  });
  app.use('/api/v1/agents', v1Routers.agentMeta);

  // Expose for downstream consumers (createHealthMentionsRouter, createConciergeServices, scheduler)
  v1Routers.agents = {
    orchestrator: agentsServices.orchestrator,
    workingMemory: agentsServices.workingMemory,
    scheduler: agentsServices.scheduler,
    coachingOrchestrator: agentsServices.coachingOrchestrator,
    mealCoachingTrigger: agentsServices.mealCoachingTrigger,
    coaching: agentsServices.coaching,
    healthAnalyticsService: agentsServices.healthAnalyticsService,
  };

  healthAnalyticsService = v1Routers.agents?.healthAnalyticsService ?? null;

  // Recover Strava enrichment jobs left pending by a restart — deliberately
  // after v1Routers.agents exists (see onActivityFetched).
  try { stravaEnrichmentService?.recoverPendingJobs(); }
  catch (err) { rootLogger.error?.('strava.enrichment.recovery_failed', { error: err?.message }); }

  // Register morning debrief as a scheduled task (via agents scheduler)
  const agentsScheduler = v1Routers.agents?.scheduler;
  if (agentsScheduler && journalistServices?.journalistContainer && journalistAiGateway && journalistTelegramAdapter) {
    const debriefCron = journalistConfig.morning_debrief?.schedule || '0 7 * * *';
    const debriefUsername = configService.getHeadOfHousehold?.() || 'user_1';

    agentsScheduler.registerTask('journalist:morning-debrief', debriefCron, async () => {
      const container = journalistServices.journalistContainer;
      const generateMorningDebrief = container.getGenerateMorningDebrief();

      // Resolve conversation ID early so generation can use conversation context
      let conversationIdString;
      try {
        const identity = telegramIdentityAdapter.resolve('journalist', { username: debriefUsername });
        conversationIdString = identity.conversationIdString;
      } catch (err) {
        rootLogger.warn?.('journalist.scheduled_debrief.identity_failed', { error: err?.message });
      }

      const debrief = await generateMorningDebrief.execute({
        username: debriefUsername,
        conversationId: conversationIdString,
      });

      if (!debrief.success) {
        rootLogger.info?.('journalist.scheduled_debrief.skipped', {
          username: debriefUsername,
          reason: debrief.reason,
        });
        return;
      }

      // Send using already-resolved conversation ID
      try {
        const sendMorningDebrief = container.getSendMorningDebrief();
        await sendMorningDebrief.execute({
          conversationId: conversationIdString,
          debrief,
        });
        rootLogger.info?.('journalist.scheduled_debrief.sent', {
          username: debriefUsername,
          date: debrief.date,
        });
      } catch (err) {
        rootLogger.warn?.('journalist.scheduled_debrief.send_failed', {
          username: debriefUsername,
          error: err?.message,
        });
      }
    });
  } else if (agentsScheduler && journalistServices?.journalistContainer) {
    rootLogger.info?.('journalist.scheduled_debrief.disabled', { reason: 'ai_gateway_unavailable' });
  }

  // AI API router - provides direct AI endpoints (/api/ai/*)
  // Create adapters for OpenAI and Anthropic
  const anthropicApiKey = configService.getSecret('ANTHROPIC_API_KEY') || '';

  // Reuse shared AI adapter for OpenAI (loaded from integration system)
  const aiOpenaiAdapter = scopedGateway(sharedAiGateway, { app: 'ai-console' });

  // Anthropic adapter - could be loaded from integration system if configured
  // For now, create directly if API key is available
  let aiAnthropicAdapter = null;
  if (anthropicApiKey) {
    const { AnthropicAdapter } = await import('#adapters/ai/AnthropicAdapter.mjs');
    aiAnthropicAdapter = wrapAiWire(new AnthropicAdapter(
      { apiKey: anthropicApiKey },
      { httpClient: axios, logger: rootLogger.child({ module: 'ai-anthropic' }), aiUsageLedger }
    ));
  }

  const { AiGatewayService } = await import('#apps/ai/AiGatewayService.mjs');
  v1Routers.ai = createAIRouter({
    aiService: new AiGatewayService(
      { openai: aiOpenaiAdapter, anthropic: scopedGateway(aiAnthropicAdapter, { app: 'ai-console' }) },
      { logger: rootLogger.child({ module: 'ai-api' }) },
    ),
    logger: rootLogger.child({ module: 'ai-api' })
  });

  // Scheduling domain - DDD replacement for legacy /cron
  const schedulingJobStore = new YamlJobDatastore({
    dataService,
    logger: rootLogger.child({ module: 'scheduling-jobs' })
  });

  const schedulingStateStore = new YamlStateDatastore({
    dataService,
    logger: rootLogger.child({ module: 'scheduling-state' })
  });


  // Course watchlist job (jobs.yml: course-sequence) needs the content registry,
  // progress memory and the data-root YAML store besides the media basics.
  const {mediaExecutor,mediaDownloadService}=await createMediaJobsRuntime({
    rootLogger,mediaBasePath,loadFile,
    courseSequence: {
      contentRegistry,
      mediaProgressMemory,
      documents: new HouseholdYamlDocumentStore({ householdDirectory: dataDir }),
      timezone: configService.getTimezone?.() || null,
      newUid: crypto.randomUUID,
    },
  });

  // Camera detection ledger (Pipeline C). Registered unconditionally: it needs
  // no media path and no NAS — only the Reolink search API — so it should keep
  // running even when the heavier media plumbing is unavailable. It is the
  // perishable half of the camera archive (see cameraLedgerJobHandler).
  // D1: bootstrap owns which concrete camera adapters are used; the handlers
  // receive them through one semantic runtime gateway.
  await registerCameraJobs({ configService, householdAdapters, householdId, mediaExecutor, rootLogger });
  const schedulerService = new SchedulerService({ timezone: configService.getTimezone() });

  // NewsReporter — surfaces configured reporters as scheduler jobs and runs them.
  // Adapters/renderer are constructed in bootstrap (createNewsReporterServices);
  // the container receives instances (Decision D1).
  const newsReporter = createNewsReporterServices({
    configService,
    mediaDir: mediaBasePath || null,
    printerRegistry: hardwareAdapters.printerRegistry,
    dataService,
    httpClient: axios,
    logger: rootLogger.child({ module: 'newsreporter' }),
    agentUsageRecorder,
    // Edition reporters (the office paper): write on the household AI
    // gateway, pick on the typed-decision gateway, both attributed to
    // newsreporter/office-paper; inputs from the feed, the calendar and the
    // school digest; cost from the usage ledger.
    aiGateway: scopedGateway(sharedAiGateway, { app: 'newsreporter', feature: 'office-paper' }),
    decisionGateway: scopedGateway(decisionGateway, { app: 'newsreporter', feature: 'office-paper' }),
    headlineService: feedServices?.headlineService ?? null,
    feedSourceAdapters: feedRuntime?.feedSourceAdapters ?? [],
    webContentAdapter: feedRuntime?.webContentAdapter ?? null,
    loadCalendar: (username) => userLoadCurrent(username, 'calendar'),
    summarizeSchool: schoolDayDigest?.digest ? (args) => schoolDayDigest.digest.summarize(args) : null,
    costReader: aiUsageLedger,
  });

  // Media occasions (job 3): rebuilt nightly, and once after boot when the
  // stored file is a day old. Production (or ENABLE_CRON) only: the rebuild
  // calls the decision gateway, and a dev backend must not.
  let occasionsJob = null;
  if (mediaOccasions && enableScheduler && (process.env.NODE_ENV === 'production' || process.env.ENABLE_CRON === 'true')) {
    const { registerOccasionsJob } = await import("../../__app_modules/media/media-library/server/composition/occasions-job.mjs");
    occasionsJob = registerOccasionsJob({ occasions: mediaOccasions, mediaExecutor, householdId, logger: rootLogger.child({ module: 'media-occasions' }) });
  }

  // Compose the canonical jobs.yml store with the newsreporter store. Order is
  // [yaml, newsreporter] so jobs.yml ids win on collision.
  const compositeJobStore = new CompositeJobDatastore({
    stores: [schedulingJobStore, newsReporter.jobDatastore, ...(occasionsJob ? [occasionsJob.jobStore] : [])],
    logger: rootLogger.child({ module: 'scheduling-jobs' }),
  });

  // School housekeeping. The stale-session sweep had no way to run before
  // this: `listStale` was reachable only through a manual, teacher-gated
  // route, so the threshold in it was never consulted and an issued-and-
  // forgotten session stayed live indefinitely. Wired only when the school
  // lifecycle itself is (an install without it has no sessions to sweep).
  let schoolMaintenanceExecutor = null;
  if (schoolLifecycle.wired && schoolLifecycle.useCases?.markSessionAbandoned) {
    const { SchoolMaintenanceExecutor } = await import("../../__app_modules/learning/school/server/application-school-maintenance-executor.mjs");
    schoolMaintenanceExecutor = new SchoolMaintenanceExecutor({
      markSessionAbandoned: schoolLifecycle.useCases.markSessionAbandoned,
      sweepAnswerSheets: schoolLifecycle.useCases.sweepAnswerSheets ?? null,
      logger: rootLogger.child({ module: 'school-maintenance' }),
    });
  }

  const mediaMemoryValidator=createMediaMemoryValidator({contentRegistry,mediaMemoryPath});
  const applicationJobExecutor = createApplicationScheduledJobs({
    financeHarvestService: financeServices.harvestService,
    healthService: healthServices.healthService,
    archiveService: ArchiveService,
    loadArchiveConfig,
    foodLogStore: nutribotServices.foodLogStore,
    nutriListStore: nutribotServices.nutriListStore,
    mediaMemoryValidator,
    calendarReminders: notificationStack.calendarReminders,
    clock: installationClock,
    resolveHouseholdId: () => defaultHouseholdId,
    resolveUsername: jobDispatch ? currentJobPersonId : () => configService.getHeadOfHousehold?.() || 'user_1',
    logger: rootLogger.child({ module: 'scheduled-applications' }),
  });

  const schedulerDispatch = dispatchForScheduler(jobDispatch, 'scheduler');
  const schedulerOrchestrator = new SchedulerOrchestrator({
    schedulerService,
    timestampCodec: new SchedulerTimestampCodec({ timezone: process.env.TZ }),
    newExecutionId: () => crypto.randomUUID(),
    clock: installationClock.now,
    scheduler: new NodeApplicationScheduler(),
    jobStore: compositeJobStore,
    stateStore: schedulingStateStore,
    stateKey: jobDispatch?.stateKey,
    harvesterExecutor: harvesterServices.jobExecutor,
    applicationExecutor: applicationJobExecutor,
    mediaExecutor,
    newsReporterExecutor: newsReporter.executor,
    schoolExecutor: schoolMaintenanceExecutor,
    allowsJob: jobId => newsReporter.executor?.canHandle(jobId) ? features.isOn('newsreporter') : features.allowsJob(jobId),
    // AI spend a job causes is stamped `job:<id>` in the usage ledger.
    runInJobContext: (jobId, work, executor) => jobDispatch
      ? schedulerDispatch(jobId, receipt => runWithOrigin(`job:${jobId}`, () => work(receipt)), executor)
      : runWithOrigin(`job:${jobId}`, work),
    logger: rootLogger.child({ module: 'scheduler' })
  });

  const scheduler = new Scheduler({
    schedulerOrchestrator,
    intervalMs: 5000,
    clock: installationClock,
    logger: rootLogger.child({ module: 'scheduler' })
  });

  // Start scheduler (only if enableScheduler is true)
  if (enableScheduler) {
    startRuntime(() => scheduler.start());
  } else {
    rootLogger.info('scheduler.disabled', { reason: 'Disabled by configuration' });
  }

  // Ambient TV schedule — wakes the living-room TV to a scheduled art preset and
  // powers it off at the window's end, always yielding to active content. Reads
  // the `schedule:` block in artmode.yml; "is a video playing" comes from the
  // ScreenContentTracker. Shares the scheduler enable gate.
  const ambientDataDir = configService.getDataDir();
  const ambientScheduler = createAmbientScheduler({ jobDispatch: dispatchForScheduler(jobDispatch, 'ambient'), loadSchedule: async () => normalizeWindows(
      (await loadArtmodeConfig(configService.getHouseholdPath(''), rootLogger)).schedule,
      { defaultDevice: 'livingroom-tv' },
    ), tracker: screenContentTracker, wakeAndLoadService, deviceService: deviceServices.deviceService, dataDir: ambientDataDir, createScheduler: () => new NodeApplicationScheduler(), loggerFor: module => rootLogger.child({ module }) });
  if (enableScheduler) {
    startRuntime(() => ambientScheduler.start());
  }

  v1Routers.scheduling = createSchedulingRouter({
    schedulerOrchestrator,
    schedulerService,
    scheduler,
    logger: rootLogger.child({ module: 'scheduling-api' })
  });

  // NewsReporter API: POST /:id/run, and the edition routes (editions, image,
  // compose, deliver, printers) the office paper and its newsstand use.
  v1Routers.newsreporter = createNewsReporterRouter({
    newsReporterService: newsReporter.service,
    editionService: newsReporter.editionService,
    reporterDirectory: newsReporter.reporterDirectory,
    logger: rootLogger.child({ module: 'newsreporter-api' })
  });

  v1Routers.canvas = createCanvasRuntime({
    registry: contentRegistry, canvasBasePath: app.get('canvasBasePath'),
    server, clock: new NodeAsyncScheduler(), logger: rootLogger.child({ module: 'canvas' }),
  });
  if (starterLibrary) {
    v1Routers.canvas = [starterLibrary.starterAssetAliases.canvas, v1Routers.canvas];
  }
  v1Routers.starterLibrary = installedStarterLibraryRouter(starterLibrary);

  // Screens router for screen configurations
  const screensLogger = rootLogger.child({ module: 'screens-api' });
  const screensHouseholdDir = configService.getHouseholdPath('');
  // The screen host's housekeeping steps (archived, idempotent, screens/*.yml only)
  // change live screen configs, so they run only in the prod container.
  if (isDocker && enableScheduler) {
    new FilesystemScreenHousekeeping({ householdDir: screensHouseholdDir, steps: screenHousekeepingSteps, logger: screensLogger })
      .runPending()
      .catch((error) => screensLogger.error?.('screens.housekeeping.pass_failed', { message: error?.message }));
  } else {
    screensLogger.info?.('screens.housekeeping.skipped', { reason: 'not the prod container', isDocker, enableScheduler });
  }
  v1Routers.screens = createScreensRouter({
    screensQueryService: new ScreensQueryService({
      screensRepository: new FilesystemScreensRepository({
        householdDir: screensHouseholdDir,
        logger: screensLogger,
      }),
      logger: screensLogger,
      expandScreensaverPreset: createArtScreenPresets({ screensHouseholdDir, screensLogger }),
      // A device that is told what to show over a topic of its own (content_control provider websocket) hears commands there too.
      commandTopicFor: (deviceId) => {
        // A further screen of a device asks as its own page.
        const control = configService.getDeviceConfig(deviceId, householdId)?.content_control;
        return control?.provider === 'websocket' && typeof control.topic === 'string' && control.topic ? control.topic : null;
      },
    }),
    logger: screensLogger,
  });

  // Auth router
  const ownedDeviceTokenCheck = ownDeviceTokenCheck('auth-api');
  v1Routers.auth = createAuthRouter({
    // A device with an `owner:` is that person, on every page (__docs/reference/devices/ownership.md).
    deviceProofs: deviceTrustModule,
    deviceOwner: createDeviceOwnerCheck({
      device: deviceId => configService.getDeviceConfig?.(deviceId), householdId: () => configService.getDefaultHouseholdId(),
      tokenAccepted: ownedDeviceTokenCheck, isLost: isLostDevice, pairings,
      verifyStation: (credential, home) => (pairAhead?.registry ?? workloads).verifyStation(credential, home),
    }),
    deviceOwned: deviceId => Boolean(configService.getDeviceConfig?.(deviceId)?.owner), fromHome,
    deviceLost: ({ deviceId, token }) => ownedDeviceTokenCheck(deviceId, token) === 'device_lost',
    authService,
    jwtSecret,
    jwtConfig,
    roles: authConfig?.roles ?? {},
    demo: isDemoHousehold(configService.getDataDir()),
    sessionStore: authSessionStore,
    scopedAuth: scopedAuthRuntime?.routes,
    authPublicContext: new AuthPublicContextService({
      defaultHouseholdId: () => configService.getDefaultHouseholdId(),
      readHousehold: () => dataService.household.read('household') || {},
      listUserProfiles: () => configService.getAllUserProfiles(),
    }),
    logger: rootLogger.child({ module: 'auth-api' })
  });

  // Admin app-services — constructed at the composition root and injected into the
  // admin router so 4_api/**/admin/* never imports #apps. Persistence + rules live
  // in these services; the sub-routers are thin HTTP shells.
  const adminApiLogger = rootLogger.child({ module: 'admin-api' });
  // D5: the admin services decide WHICH config file; this store does the I/O.
  const adminConfigStore = new YamlAdminConfigStore({ dataRoot: configService.getDataDir(), configService, assertWritable:allowWrite });
  const householdAdminService = new HouseholdAdminService({
    configStore: adminConfigStore,
    ...createMemberAccess({
      accounts: new DataServiceAuthAccountRepository({ dataService, configService }), sessions: authSessionStore,
    }),
    logger: adminApiLogger.child?.({ submodule: 'household' }) || adminApiLogger
  });
  // Every kiosk runs the DaysideStation Android app; its adapter refuses a
  // device on any other provider as NOT_DAYSIDE_ANDROID.
  const kioskGateway = new DaysideAndroidRemoteAdministrationAdapter({
    readDevices: () => adminConfigStore.readDevices(),
    resolveAuth: authRef => {
      configService.refreshHouseholdAuth(authRef)?.catch(() => {});
      return configService.getHouseholdAuth(authRef);
    },
    httpClient: axios,
    logger: adminApiLogger.child?.({ submodule: 'dayside-android-transport' }) || adminApiLogger,
  });
  // Tells a phone when a kiosk that should be fully locked is not, and Admin what each one's lock is.
  // Reads only. Like the piano supervisor below it runs in the prod container only.
  const kioskLockWatch = createKioskLockWatch({
    isDocker, enableScheduler, dataService,
    readDevices: () => adminConfigStore.readDevices(),
    gateway: kioskGateway,
    sendPush: createPushSender({
      notificationService: notificationStack?.notificationService,
      category: 'household_alert', source: 'kiosk-lock-watch',
      recipient: () => configService.getHeadOfHousehold(),
    }),
    logger: rootLogger.child({ module: 'kiosk-lock-watch' }),
  });
  server?.once?.('close', () => kioskLockWatch.stop());
  // Opens the important pages on the real screens after each deploy, and tells a phone when one is broken.
  const screenChecks = createScreenChecks({
    isDocker, enableScheduler, commands: deviceCommands,
    folder: dataService.household.resolvePath('hardware/screen-checks', configService.getDefaultHouseholdId()),
    readDevices: () => adminConfigStore.readDevices(), timezone: () => configService.getTimezone(),
    sendPush: createPushSender({
      notificationService: notificationStack?.notificationService,
      category: 'household_alert', source: 'screen-checks',
      recipient: () => configService.getHeadOfHousehold(),
    }),
    logger: rootLogger.child({ module: 'screen-checks' }),
  });
  server?.once?.('close', () => screenChecks.stop());
  const deviceRemoteAdministrationService = new DeviceRemoteAdministrationService({
    gateway: kioskGateway,
    readLock: (deviceId) => kioskLockWatch.describe(deviceId),
    recheckLock: (deviceId) => kioskLockWatch.recheck(deviceId),
    // A session is for a household member; the roster is read fresh on each start.
    readHouseholdMembers: () => {
      const users = adminConfigStore.readHousehold()?.users;
      return Array.isArray(users)
        ? users.map(user => (typeof user === 'string' ? user : user?.username ?? user?.id)).filter(Boolean)
        : [];
    },
    // The idle rule an idle-only action (the kiosk-loss drill) must pass: the piano
    // tablet's, as piano-kiosk-idle.sh reads it. Any other device has none and is refused.
    checkDeviceIdle: createPianoKioskIdleCheckForDevices({ configService, householdId }),
    // Actions the server runs itself: the piano power drill cuts and restores the piano's
    // plug through the bridge supervisor (prod container only), for the tablet's doctor.
    hostActions: { 'drill-piano-power': createPianoPowerDrill() },
    logger: adminApiLogger.child?.({ submodule: 'device-remote' }) || adminApiLogger,
  });

  // Off-tablet watcher for the tablet app's piano bridge: restarts the app through
  // its lifeline port when the control API goes dark and pushes when that does not work. The tablet cannot
  // be trusted to restart its own bridge (2026-09-30: dead two days, unnoticed).
  // Prod container only, so a dev backend on the same data tree neither
  // relaunches the app nor pages anyone a second time.
  if (isDocker && enableScheduler) {
    let pianoPublisher;
    createPianoBridgeSupervisor({
      observeSpeaker(deviceId,reachable,intervalMs) {
        pianoPublisher ??= ActivityPublisher(deviceLivenessService.activityService,{deviceId,slot:'piano-speaker',intervalMs});
        pianoPublisher.replace([],{speaker:{reachable}});
      },
      configService,
      haGateway: homeAutomationAdapters.haGateway,
      sendPush: createPushSender({
        notificationService: notificationStack.notificationService,
        category: 'household_alert', source: 'piano-bridge-supervisor',
        recipient: (target) => recipientForNotifyService(target),
      }),
      householdId,
      eventBus,
      deviceService: deviceServices.deviceService,
      getScreenOverrideService,
      logger: rootLogger.child({ module: PIANO_BRIDGE_SUPERVISOR_LOG_MODULE }),
    });
  } else {
    rootLogger.info?.('piano-bridge.supervisor.skipped', { reason: 'not the prod container', isDocker, enableScheduler });
  }
  const yamlConfigFileService = new YamlConfigFileService({
    configStore: adminConfigStore,
    logger: adminApiLogger.child?.({ submodule: 'config' }) || adminApiLogger
  });
  const appsConfigService = new AppsConfigService({
    configStore: adminConfigStore,
    // Household clock for kiosk time windows (piano curfew / quiet hours).
    getHouseholdTimezone: () => configService.getTimezone?.() || null,
    logger: adminApiLogger.child?.({ submodule: 'apps' }) || adminApiLogger
  });
  const schedulerAdminService = new SchedulerAdminService({
    configStore: adminConfigStore,
    // Real manual-run path: the same orchestrator the scheduling loop uses.
    schedulerOrchestrator,
    logger: adminApiLogger.child?.({ submodule: 'scheduler' }) || adminApiLogger
  });
  const integrationsQueryService = new IntegrationsQueryService({
    configStore: adminConfigStore,
    // Environment resolved at the composition root (was process.env in the router).
    environment: process.env.DAYSIDE_ENV || 'docker',
    connectable: CONNECTABLE_SERVICES,
    logger: adminApiLogger.child?.({ submodule: 'integrations' }) || adminApiLogger
  });
  const listManagementService = new ListManagementService({
    readalongAdapter: contentRegistry.get('readalong'),
    timeZone: configService.getTimezone(),
    listStore: new YamlListDatastore({
      dataDir: configService.getDataDir(),
      listConfigCodec: ListConfigCodec,
      assertWritable:allowWrite,
    }),
    logger: adminApiLogger.child?.({ submodule: 'content' }) || adminApiLogger,
  });
  v1Routers.study = createStudyRouter({
    lists: listManagementService, memory: mediaProgressMemory, householdId, dataService,
    viewerForRequest: req => screenOrUserViewerFor(req, householdId),
    contentCatalog: contentServices.contentCatalog, timeZone: configService.getHouseholdTimezone(householdId),
  });
  // A player's queue saved as a household list (the phone's Queue → Save as playlist):
  // /api/v1/media/household/playlists, on the media router, through the same list service.
  await mountHouseholdPlaylists({ v1Routers, listManagementService, rootLogger });
  const adminArtService = createArtAdminService({ mediaBasePath, imgBasePath, configService, adminApiLogger });
  const adminImageService = new AdminImageService({
    store: new AdminImageFileStore({ mediaPath: mediaBasePath || imgBasePath }),
    source: new FetchAdminImageSource(),
    createId: () => crypto.randomUUID(),
    logger: adminApiLogger.child?.({ submodule: 'images' }) || adminApiLogger,
  });
  const adminNotificationOperations = new AdminNotificationOperations({
    configuration: notificationConfigService,
    ledger: notificationStack.ledgerStore,
  });

  // Reuse the household roster policy for all Admin routes that target a member.
  const isKnownHouseholdUser = (username) => (configService.getHouseholdUsers(configService.getDefaultHouseholdId()) || [])
    .map((user) => (typeof user === 'string' ? user : (user?.username || user?.userId || user?.name)))
    .includes(username);
  const healthCoachAdminRouter = createHealthCoachAdminApiRouter({
    isKnownUser: isKnownHouseholdUser,
    logger: adminApiLogger.child?.({ submodule: 'health-coach' }) || adminApiLogger,
  });

  // Withings reconnect: admin-only, server-side code exchange (Withings codes
  // expire in ~30s, so the exchange has to happen in the callback itself).
  // The redirect URI must match one registered with the Withings app; set
  // system auth withings.connect_redirect_uri when the request host differs.
  let oauthRouter = null;
  if (harvesterServices.withingsOAuth) {
    oauthRouter = createOAuthRouter({
      withingsOAuth: harvesterServices.withingsOAuth,
      authStore: harvesterServices.authStore,
      harvesterService: harvesterServices.harvesterService,
      resolveUsername: () => configService.getHeadOfHousehold(),
      isKnownUser: isKnownHouseholdUser,
      redirectUri: (req) => configService.getSystemAuth?.('withings', 'connect_redirect_uri')
        || `${(req.get('x-forwarded-proto') || req.protocol).split(',')[0].trim()}://${req.get('host')}${req.baseUrl}/withings/callback`,
      newState: () => crypto.randomUUID(),
      logger: adminApiLogger.child?.({ submodule: 'oauth' }) || adminApiLogger,
    });
  } else {
    adminApiLogger.info?.('oauth.withings.disabled', { reason: 'Withings client_id/client_secret not configured' });
  }

  // Content Segments admin: surround sidecar editor (writer + whole-recording peaks).
  const segmentsPlex = contentRegistry.get('plex');
  const segmentsSurroundDir = path.join(dataBasePath, 'content', 'surround');
  const contentSegmentsRouter = createAdminContentSegmentsRouter({
    writer: new YamlSurroundSegmentWriter({
      rootDir: segmentsSurroundDir,
      libraryDir: path.join(dataBasePath, 'content', 'library'),
      backupDir: path.join(segmentsSurroundDir, '_backups', 'segments'),
      logger: adminApiLogger.child?.({ submodule: 'content-segments' }) || adminApiLogger,
    }),
    peaks: new PlexRecordingPeaks({
      plex: segmentsPlex?.client ?? null,
      cacheDir: path.join(mediaBasePath, 'content-segments', 'peaks'),
      logger: adminApiLogger.child?.({ submodule: 'content-segments-peaks' }) || adminApiLogger,
    }),
    chapters: async (ratingKey) => {
      if (!segmentsPlex) return { chapters: [], duration: null };
      const [tc, meta] = await Promise.all([
        segmentsPlex.getTrackChapters?.(ratingKey),
        segmentsPlex.client.getMetadata(ratingKey).catch(() => null),
      ]);
      const ms = Number(meta?.MediaContainer?.Metadata?.[0]?.duration);
      return {
        chapters: (tc?.chapters ?? []).map((c) => ({ title: c.title, start: c.startMs / 1000, end: c.endMs / 1000 })),
        duration: Number.isFinite(ms) && ms > 0 ? ms / 1000 : null,
      };
    },
    logger: adminApiLogger,
  });

  // Admin router - combined content, images, and eventbus management
  const checkAuthority = createAdminRecheck({
    accounts: new DataServiceAuthAccountRepository({ dataService, configService }),
    sessions: authSessionStore, roles: authConfig?.roles,
  });
  const { signedInAdmin, starterLibrary: starterAuthority } = adminRouteAuthorities({
    scopedAuth: scopedAuthRuntime, checkAuthority, householdId: configService.getDefaultHouseholdId(),
  });
  // Recording takes: off unless system config has a `recording` block.
  const recordingStation = createRecordingStation({
    config: configService.get('recording'), householdId: configService.getDefaultHouseholdId(), checkAuthority: signedInAdmin,
    reservedPorts: [configService.getAppPort(), configService.getAppPort() + 1],
    // A filmed take leaves a workout in the demo household and nowhere else.
    isDemoHousehold: () => isDemoHousehold(configService.getDataDir()), saveWorkout: saveRecordedWorkout,
    nameOf: displayNameOf,
    logger: rootLogger.child({ module: 'recording' }),
  });
  if (recordingStation) {
    v1Routers.recording = recordingStation.controlRouter;
    recordingStation.follow(server);
  }
  v1Routers.admin = createAdminRouter({
    checkAuthority,
    recordingRouter: recordingStation?.operatorRouter,
    demoReset: createDemoReset({ checkAuthority: signedInAdmin }),
    directorRouter: createDemoDirectorRouter({
      dataDir: configService.getDataDir(), mediaDir: configService.getMediaDir(), checkAuthority,
      nameOf: displayNameOf,
      readTake: recordingStation?.readTake, logger: rootLogger.child({ module: 'demo-director' }),
    }),
    virtualDevicesRouter: virtualHardware?.createRouter({ checkAuthority }),
    serviceConnections: createServiceConnections({ configService }),
    nfcManager: phoneNfcTagAdmin.manager,
    appSetup: createAppSetup({ configService, householdAdminService, logger: adminApiLogger }),
    features,
    featurePermissions: createFeaturePermissions({ logger: adminApiLogger }),
    lessonsRouter: learning.router,
    contentSegmentsRouter,
    shutdownDiagnostics:{householdId,read:()=>shutdownService.diagnostics()},
    kioskCooldowns:kioskCooldownService,
    hardwareNames,
    agendaRouter:participantRuntime.agenda.adminRouter,
    healthCoachAdminRouter,
    starterLibraryRouter: starterLibrary?.createAdminRouter({
      checkAuthority: starterAuthority,
    }),
    economyAdminRouter: economyApi.market.adminRouter,
    peopleRouter:participantRuntime.peopleRouter,
    householdContext,
    listManagementService,
    adminArtService,
    adminImageService,
    sheetMusicAdminService,
    adminNotificationOperations,
    householdAdminService,
    deviceRemoteAdministrationService,
    yamlConfigFileService,
    appsConfigService,
    schedulerAdminService,
    integrationsQueryService,
    notificationConfigService,
    notificationLedgerStore: notificationStack.ledgerStore,
    stateGatesAdministration: stateGatesModule.administrationOperations,
    stateGatesActorFromRequest: stateGatesModule.actorFromRequest,
    oauthRouter,
    logger: adminApiLogger
  });

  // The access model, read-only: mounted in every mode, with or without scoped sign-in
  // or installed contracts. It asks the Admin parent's administrator check again itself.
  const accessModeRuntime = createAccessModeRuntime({
    dataService, ids: configService.getAllHouseholdIds(), iam: authConfig.iam, rollout,
    logger: rootLogger.child({ module: 'access-mode' }),
  });
  const accessModelSources = createAccessModelSources({
    activity,
    configService, dataService, clock: installationClock.epoch, appRoutes: authConfig?.app_routes,
    readMode: accessModeRuntime.read, liveEnforced,
    stations: (pairAhead ?? workloads) && { registry: pairAhead?.registry ?? workloads },
    logger: rootLogger.child({ module: 'access-model' }),
  });
  // Without scoped sign-in the policy routes read and edit the saved policy warning mode judges by.
  const unscopedPolicy = scopedAuthRuntime ? null : createUnscopedPolicyAdministration({
    configService, dataService, clock: installationClock.epoch, readMode: accessModeRuntime.read,
    authorize: accessModelAuthority({ checkAuthority, householdId: configService.getDefaultHouseholdId() }),
    sessionLive: sid => authSessionStore.isActive(sid), logger: rootLogger.child({ module: 'access-policy' }),
  });
  registerAccessModel?.({ ...accessModelSources, setAdvise(survey) {
    accessModelSources.setAdvise(survey);
    unscopedPolicy?.setAdvise(survey);
  } });
  // What Admin shows of the access rules is kept for a few seconds. A save makes it read the files again.
  // The judge and the live decisions have copies of their own and are not told.
  const showSavedAccess = () => { accessModelSources.forget(); unscopedPolicy?.forget(); };
  adminConfigStore.onPeopleSaved(showSavedAccess);
  let scopedPolicy = null;
  v1Routers.admin.use('/access', createAccessModelRouter({
    model: accessModelSources.model,
    coverage: (req, question) => unscopedPolicy ? unscopedPolicy.coverage(req, question)
      : scopedPolicy?.coverage(req.authIdentity, question) ?? { status: 503 },
    logger: rootLogger.child({ module: 'access-model' }),
    refusals: createRefusalsReader({ baseUrl: logStoreBase({ configService }), clock: installationClock.epoch,
      operationIdOf: installedOperationIds, logger: rootLogger.child({ module: 'access-model' }) }),
    authorize: signedInAdmin,
  }));
  if (workloads || pairAhead) {
    v1Routers.admin.use('/access/workloads', workloadManagementRouter(workloads ?? pairAhead.registry, { sharedScreen: sharedScreenPolicy,
      ...(pairAhead && { ahead: true, identify: pairAhead.identify }),
      screensFor: hid => pairableScreens(configService.getDevicePages(hid)), logger: rootLogger.child({ module: 'workloads' }),
    }));
  }
  if (scopedAuthRuntime) {
    const administration = createPolicyAdministration({ runtime: scopedAuthRuntime, dataService, configService, browserCutover });
    scopedPolicy = administration;
    const includeCatalog = selectedContracts?.owners.includes('__capabilities/iam') === true;
    mountAdministration(v1Routers.admin, administration, { path: '/access', includeCatalog, onSaved: showSavedAccess });
    if (includeCatalog) mountInspectableRouter(v1Routers.admin, '/api-explorer', createApiExplorerRouter(administration.explorer));
  }
  // Owner, administrator and member come from the profiles until there is scoped sign-in. Only the owner changes them.
  if (!scopedAuthRuntime) {
    createHouseholdMembershipRoutes({
      configStore: adminConfigStore, configService, dataService, householdId: configService.getDefaultHouseholdId(),
      clock: installationClock.epoch, logger: rootLogger.child({ module: 'access-membership' }),
      authorize: accessModelAuthority({ checkAuthority, householdId: configService.getDefaultHouseholdId() }),
      ...createMemberAccess({ accounts: new DataServiceAuthAccountRepository({ dataService, configService }), sessions: authSessionStore }),
    }).mount(v1Routers.admin, { path: '/access/membership' });
  }
  unscopedPolicy?.mount(v1Routers.admin, { path: '/access', onSaved: showSavedAccess });
  // The access mode (off | warn | enforce), behind Admin's own guard in every mode.
  mountAccessMode(v1Routers.admin, accessModeRuntime, {
    admitted: req => !scopedAuthRuntime || req.authIdentity?.householdId === req.householdId,
    // Without the live policy or scoped sign-in, Admin trusts the house network: read only.
    mayChange: req => (scopedAuthRuntime ? req.authIdentity?.householdId === req.householdId : liveActionAllowed(req, 'admin.enter')),
  });

  // Test infrastructure router (dev/test only)
  const { createTestRouter } = await import("./4_api/v1/routers/test.mjs");
  // Shutoff-valve test controls target the live registered Plex proxy instance
  // (per-instance state, no module-level singleton). Null when Plex isn't configured.
  const plexProxyAdapter = contentProxyService.getAdapter('plex');
  const plexShutoffControls = plexProxyAdapter
    ? {
        enable: (opts) => plexProxyAdapter.enableShutoff(opts),
        disable: () => plexProxyAdapter.disableShutoff(),
        getStatus: () => plexProxyAdapter.getShutoffStatus()
      }
    : null;

  v1Routers.test = createTestRouter({
    plexShutoffControls,
    logger: rootLogger.child({ module: 'test-api' })
  });

  // Launch & Sync routers
  const { createSyncRouter } = await import("./4_api/v1/routers/sync.mjs");
  const { SyncService } = await import("../../__capabilities/content-catalog/server/application/services/SyncService.mjs");
  const { AdbLauncher } = await import('#adapters/devices/AdbLauncher.mjs');

  const adbLauncher = new AdbLauncher({
    configService,
    logger: rootLogger.child({ module: 'adb-launcher' })
  });

  // RetroArch per-game overrides: before a game launches, its override file on
  // the device gets the catalog's `resume` flag as savestate_auto_load. The ADB
  // endpoint is the configured device's content_control.fallback.
  let prepareLaunch = null;
  const gamesLaunchConfig = configService.getHouseholdAppConfig(null, 'games')?.launch;
  const overrideDeviceId = gamesLaunchConfig?.game_overrides?.device;
  if (overrideDeviceId) {
    const overrideLogger = rootLogger.child({ module: 'retroarch-overrides' });
    const adbFallback = configService.getDeviceConfig(overrideDeviceId)?.content_control?.fallback;
    if (adbFallback?.provider === 'adb' && adbFallback.host) {
      const { AdbAdapter } = await import('#adapters/devices/AdbAdapter.mjs');
      const { createRetroArchPrepareLaunch } = await import("../../__capabilities/content-catalog/server/composition/retroarch-overrides.mjs");
      const overrideAdb = new AdbAdapter({ host: adbFallback.host, port: adbFallback.port }, { logger: overrideLogger });
      let adbConnected = false;
      prepareLaunch = createRetroArchPrepareLaunch({
        shell: async (script) => {
          if (!adbConnected) {
            const conn = await overrideAdb.connect();
            if (!conn.ok) return conn;
            adbConnected = true;
          }
          const result = await overrideAdb.shellArgv(script);
          if (!result.ok) adbConnected = false;
          return result;
        },
        getConfig: () => configService.getHouseholdAppConfig(null, 'games'),
        readCatalog: () => dataService.household.read('gaming/retroarch/catalog'),
        logger: overrideLogger
      });
    } else {
      overrideLogger.warn?.('retroarch.override.disabled', { reason: 'device has no adb fallback', device: overrideDeviceId });
    }
  }

  const launch = createLaunch({
    householdId, configService, rootLogger, prepareLaunch, parentalSupervision, gamePlayers, launchOrders,
    contentCatalog: contentServices.contentCatalog,
    deviceLauncher: adbLauncher,
    arcade: arcadeGameSessionTracking,
  });
  v1Routers.launch = launch.router;

  const syncService = new SyncService({
    logger: rootLogger.child({ module: 'sync-service' })
  });

  // Register RetroArch sync source if config exists
  const retroarchConfig = configService.getHouseholdAppConfig(null, 'games');
  if (retroarchConfig?.consoles && deviceFileSource) {
    const { RetroArchSyncAdapter } = await import("../../__capabilities/content-catalog/server/adapters/providers/retroarch/RetroArchSyncAdapter.mjs");
    const retroarchSyncAdapter = new RetroArchSyncAdapter({
      fileSource: deviceFileSource,
      sourceConfig: retroarchConfig.source || {},
      consoleConfig: retroarchConfig.consoles,
      readCatalog: () => dataService.household.read('gaming/retroarch/catalog'),
      writeCatalog: (data) => dataService.household.write('gaming/retroarch/catalog', data),
      logger: rootLogger.child({ module: 'retroarch-sync' })
    });
    syncService.registerSyncSource('retroarch', retroarchSyncAdapter);
  }

  v1Routers.sync = createSyncRouter({
    syncService,
    logger: rootLogger.child({ module: 'sync-api' })
  });

  // === Weekly Review ===
  await installWeeklyReview({ configService, dataService, immichConfig, contentRegistry, sharedAiGateway, rootLogger, householdId, userDataService, dataBasePath, mediaBasePath, fitnessServices, v1Routers, schoolLearnerWork, economyService: economyApi?.economyService ?? null, fitnessRings: fitnessRings ?? null, learners: () => schoolLearnerDirectory.listLearners() });

  // ==========================================================================
  // Mount API v1 Router
  // ==========================================================================
  // All DDD routers are now accessible under /api/v1/*
  // Route names can be changed in api.mjs without affecting frontend paths

  // Saved gatherings come back before any request. An abandoned one ends now, and ending its game asks every screen
  // service above what it shows, so this waits until they are all built.
  await gatherings.start();

  // Resolve safe config for /status endpoint (bootstrap resolves config values)
  const safeConfig = configService.getSafeConfig();

  const apiRouter = createApiRouter({
    safeConfig,
    routers: v1Routers,
    // POST /system/reload re-reads household app YAML through this. Omitting
    // it (as the 2026-08-29 boundary refactor did) makes the route answer 503.
    configReloadService: configService,
    logger: rootLogger.child({ module: 'api-v1' })
  });

  // DevProxy middleware - only intercepts webhook routes
  if (devProxy.middleware) {
    app.use('/api/v1/nutribot/webhook', devProxy.middleware);
    app.use('/api/v1/journalist/webhook', devProxy.middleware);
    app.use('/api/v1/homebot/webhook', devProxy.middleware);
    app.use('/api/v1/fitness/provider/webhook', devProxy.middleware);
  }

  // ==========================================================================
  // Concierge endpoint (OpenAI-compatible /v1) — for HA Voice / external clients
  // ==========================================================================
  try {
    const conciergeServices = await createConciergeServices({
      configService,
      agentUsageRecorder,
      dataService,
      agentOrchestrator: v1Routers.agents?.orchestrator ?? null,
      workingMemory: v1Routers.agents?.workingMemory ?? null,
      contentQueryService: contentServices?.contentQueryService ?? null,
      contentRegistry,
      haGateway: homeAutomationAdapters?.haGateway ?? null,
      devicesConfig,
      mediaLogsDir: join(configService.getMediaDir(), 'logs'),
      logger: rootLogger.child({ module: 'concierge' }),
      sendNotification: (intent) => notificationStack.notificationService.send(intent),
      recallCarMessage: (id) => notificationStack.carMessageText(id),
    });
    if (conciergeServices.carReplyHandler) notificationStack.notificationActions.register(conciergeServices.carReplyHandler);

    const bearerAuth = satelliteBearerAuth({
      satelliteRegistry: conciergeServices.satelliteRegistry,
      logger: rootLogger.child({ module: 'concierge-auth' }),
    });

    mountAgentHttp(app, {
      orchestrator: v1Routers.agents?.orchestrator ?? null,
      agentId: 'concierge',
      mountPath: '/v1',
      wireFormat: 'openai-chat-completions',
      authMiddleware: [bearerAuth],
      contextExtractor: (req) => ({
        satellite: req.satellite,
        conversationId: req.body?.conversation_id ?? req.body?.conversationId ?? null,
      }),
      advertisedModels: conciergeServices.advertisedModels,
      logger: rootLogger.child({ module: 'agents/concierge' }),
    });
  } catch (error) {
    rootLogger.error('concierge.mount_failed', { error: error.message, stack: error.stack });
  }
  // Installed third-party assets (npm run install:assets): media/vendor -> /vendor.
  // Before the SPA catch-all so a missing file 404s instead of returning index.html.
  app.use('/vendor', createVendorApiRouter({
    mediaDir: mediaBasePath,
    logger: rootLogger.child({ module: 'vendor-assets' })
  }));

  // ==========================================================================
  // Frontend Static Files (Production Only) - MUST be before API router
  // ==========================================================================

  // GUARDRAIL: Only serve static dist in production (Docker).
  // Dev server should NEVER serve dist - Vite handles frontend in development.
  // Static files are served BEFORE API router so frontend paths like /fitness
  // get the React app, not the API JSON response.
  if (isDocker || (process.env.NODE_ENV === 'test' && process.env.DAYSIDE_TEST_MOUNT_FRONTEND === '1')) {
    const frontendPath = join(__dirname, '..', '..', 'frontend', 'dist');
    const frontendExists = assetProbe.exists(frontendPath);

    if (frontendExists) {
      // Static assets, then index.html for every SPA route (never /api/v1 or
      // /ws). Documents are uncached and carry `frame-ancestors`: only the app
      // and http.allowed_origins may frame them (http.frame_ancestors: false
      // turns it off). __docs/reference/core/network-exposure.md.
      let frameAncestorsSetting = true;
      try { frameAncestorsSetting = configService.get('http.frame_ancestors') ?? true; } catch { frameAncestorsSetting = true; }
      const frameAncestors = frameAncestorsPolicy({ enabled: frameAncestorsSetting !== false, allowedOrigins });
      // The deploy script mounts the files of the last few builds here; without the mount there are none.
      const previousAssetsPath = join(__dirname, '..', '..', 'frontend', 'previous-assets');
      app.use(createFrontendStaticRouter({ frontendPath, frameAncestors, pages: demo?.pages(frontendPath),
        previousAssetsPath: assetProbe.exists(previousAssetsPath) ? previousAssetsPath : null }));
      registerRuntimeSurfaceInventory?.('spa', () => {
        const file = join(frontendPath, '.dayside-browser-routes.json');
        return inspectBuiltBrowserSurfaces(assetProbe.readJson(file), scopedAuthRuntime.catalog);
      });
      rootLogger.info('frontend.static.mounted', { path: frontendPath });
    } else {
      rootLogger.warn('frontend.not_found', { path: frontendPath });
    }
  } else {
    rootLogger.info('frontend.dev_mode', { message: 'Static serving disabled - use Vite dev server for frontend' });
  }

  // ==========================================================================
  // Mount API v1 Router (after static files in Docker)
  // ==========================================================================
  // API routes are only reached if:
  // - In dev mode (no static serving)
  // - Or the request wasn't caught by static serving above (API/WS paths)

  app.use('/api/v1', apiRouter);
  rootLogger.info('api.mounted', {
    path: '/api/v1',
    routerCount: Object.keys(v1Routers).length,
    routers: Object.keys(v1Routers)
  });

  // Error handler middleware - must be last
  app.use(errorHandlerMiddleware());

  // Graceful shutdown: let pending secret writes (a refreshed OAuth token on
  // its way to Infisical) land before the process exits. 5 s, well inside
  // Docker's default 10 s stop grace.
  process.on('SIGTERM', async () => {
    try {
      await configService.flushSecrets({ timeoutMs: 5000 });
    } catch (err) {
      rootLogger.error?.('secrets.shutdown.flush_error', { error: err?.message });
    }
  });

  // Graceful shutdown: flush pending progress sync writes
  if (progressSyncService) {
    process.on('SIGTERM', async () => {
      await progressSyncService.flush();
      progressSyncService.dispose();
    });
  }

  // Graceful shutdown: stop the HubStatusBroadcaster loop cleanly.
  if (playbackHubContainer) {
    process.on('SIGTERM', async () => {
      try {
        await playbackHubContainer.stop();
        rootLogger.info?.('playback-hub.shutdown.complete');
      } catch (err) {
        rootLogger.error?.('playback-hub.shutdown.error', { error: err?.message });
      }
    });
  }

  // Graceful shutdown: stop the IntakeObserver loop cleanly.
  if (intakeContainer) {
    process.on('SIGTERM', async () => {
      try {
        await intakeContainer.stop();
        rootLogger.info?.('intake.shutdown.complete');
      } catch (err) {
        rootLogger.error?.('intake.shutdown.error', { error: err?.message });
      }
    });
  }

  // Graceful shutdown: unsubscribe DoNow's eventBus-backed presence trackers
  // (MIDI, playback) so a redeploy doesn't leak listeners on the outgoing bus.
  if (donowModule) {
    process.on('SIGTERM', () => {
      try {
        donowModule.stop();
        rootLogger.info?.('donow.shutdown.complete');
      } catch (err) {
        rootLogger.error?.('donow.shutdown.error', { error: err?.message });
      }
    });
  }

  // Graceful shutdown: unsubscribe the School lifecycle's DoNow bridge
  // (the pending->approved half of the launch-unit loop).
  if (schoolLifecycle.donowSchoolBridge) {
    process.on('SIGTERM', () => {
      try {
        schoolLifecycle.donowSchoolBridge.stop();
        rootLogger.info?.('school.donow-bridge.shutdown.complete');
      } catch (err) {
        rootLogger.error?.('school.donow-bridge.shutdown.error', { error: err?.message });
      }
    });
  }

  // Graceful shutdown: unsubscribe the School lifecycle's completion bridge.
  if (schoolLifecycle.schoolCompletionBridge) {
    process.on('SIGTERM', () => {
      try {
        schoolLifecycle.schoolCompletionBridge.stop();
        rootLogger.info?.('school.completion-bridge.shutdown.complete');
      } catch (err) {
        rootLogger.error?.('school.completion-bridge.shutdown.error', { error: err?.message });
      }
    });
  }

  // Graceful shutdown: stop forwarding the economy's coins-changed to the Portal.
  if (schoolLifecycle.coinsChangedRelay) {
    process.on('SIGTERM', () => {
      try {
        schoolLifecycle.coinsChangedRelay.stop();
        rootLogger.info?.('school.coins-changed-relay.shutdown.complete');
      } catch (err) {
        rootLogger.error?.('school.coins-changed-relay.shutdown.error', { error: err?.message });
      }
    });
  }

  if (schoolStateGatesProducer) {
    process.on('SIGTERM', () => {
      schoolStateGatesProducer.stop();
      rootLogger.info?.('school.state-gates-producer.shutdown.complete');
    });
  }

  if (fitnessStateGatesProducer) {
    process.on('SIGTERM', () => {
      fitnessStateGatesProducer.stop();
      rootLogger.info?.('fitness.state-gates-producer.shutdown.complete');
    });
  }

  // Graceful shutdown: unsubscribe the Fitness-to-School assessment bridge.
  if (schoolLifecycle.fitnessSchoolAssessmentBridge) {
    process.on('SIGTERM', () => {
      try {
        schoolLifecycle.fitnessSchoolAssessmentBridge.stop();
        rootLogger.info?.('school.fitness-assessment-bridge.shutdown.complete');
      } catch (err) {
        rootLogger.error?.('school.fitness-assessment-bridge.shutdown.error', { error: err?.message });
      }
    });
  }

  process.on('SIGTERM', () => stateGatesModule.dispose());

  if (registerRuntimeSurfaceInventory) {
    // Cron can be disabled or still initializing when the operator asks
    // for coverage. Read configured jobs without triggering execution.
    if (scopedAuthRuntime && !compositeJobStore.loadedJobIds()) {
      try { await compositeJobStore.loadJobs(); }
      catch { rootLogger.warn('scheduler.inventory_unavailable'); }
    }
    const cli = await inspectInstalledCli(scopedAuthRuntime?.catalog, { listenerConfigured: Boolean(operatorAuthority) });
    registerRuntimeSurfaceInventory('cli', () => ({ ...cli,
      // Scoped installation semantics are independent of optional operator listener availability.
      scopedCli: Boolean(scopedAuthRuntime), mounted: cli.mounted.map(row => ({ ...row,
        workloadListenerListening: operatorEnrollment?.listenerListening?.() === true,
      })),
    }));
    registerRuntimeSurfaceInventory('job', () => ({ delegatedJobs: Boolean(jobDispatch), ...inspectRuntimeJobs({
      catalog: scopedAuthRuntime?.catalog,
      store: { loadedJobDescriptors: () => compositeJobStore.loadedJobDescriptors()
        ?.map(({ id }) => ({ id, executor: schedulerOrchestrator.executorOf(id) })) ?? null },
      agents: agentsServices.scheduler, ambient: enableScheduler,
    }) }));
  }
  accessObservation?.recordScheduledJobs(agentsServices.scheduler?.list?.() ?? []);

  // Start only once the application has finished booting, so a later startup
  // failure cannot leave a live remote receiver behind.
  let ambienceReceiver;
  if (enableMqtt && !legacyMqtt && ambienceRemote) {
    unavailableInputs.push({ channel: 'mqtt', householdId, reason: 'ambient_controller_has_no_scoped_authority' });
  }
  if (enableMqtt && legacyMqtt && ambienceRemote && mqttUrl) {
    const ambienceLifecycle = await startAmbienceReceiver({
      server, logger: ambienceLogger,
      createReceiver() {
        ambienceReceiver = new MqttActionAdapter({
          brokerUrl: mqttUrl, topics: [ambienceRemote.controller.mqtt_topic], controller: ambienceRemote, logger: ambienceLogger,
        });
        return ambienceReceiver;
      },
    });
    // A host with an awaited shutdown coordinator can drain the MQTT client.
    app.locals.stopAmbienceReceiver = ambienceLifecycle.stop;
  }

  registerRuntimeSurfaceInventory?.('mqtt', () => {
    if (!legacyMqtt) {
      const reports = [...householdInputs.values()].map(inputs => inputs.surfaceInventory());
      return reconcileHouseholdBrokerInventory({
        households: scopedHouseholds.map(id => ({
          householdId: id,
          fitness: configService.getHouseholdAppConfig(id, 'fitness') ?? {},
          partySelectors: buzzersToSelectors(configService.getHouseholdAppConfig(id, 'party-games')?.buzzers),
        })),
        reports,
        unavailable: unavailableInputs,
      });
    }
    const inputs = [];
    if (enableMqtt) {
      if (mqtt.host || hardwareAdapters.mqttAdapter) inputs.push(hardwareAdapters.mqttAdapter);
      if (hardwareAdapters.selectorAdapter) inputs.push(hardwareAdapters.selectorAdapter);
      if (ambienceRemote && mqttUrl) inputs.push(ambienceReceiver);
    }
    return inspectBrokerInputs(householdId, inputs);
  });

  registerWarningMode?.({
    activity,
    gamingSessionNeedsHost,
    configService, dataService, eventBus, clock: installationClock.epoch, appRoutes: authConfig?.app_routes,
    releasePinned: rollout.required,
    liveEnforced,
    // Entering warn saves the policy the judge proposes, once (seedPolicy.mjs).
    seed: createPolicySeeder({ dataService, clock: installationClock.epoch, logger: rootLogger.child({ module: 'access-policy' }) }),
    stations: (pairAhead ?? workloads) && { registry: pairAhead?.registry ?? workloads },
    signedIn,
  });
  harness?.install({
    scopedAuth: scopedAuthRuntime, configService, dataService, eventBus, features, schedulerOrchestrator,
    notificationService: notificationStack.notificationService, jobStateStore: schedulingStateStore, approvals: approvalsModule,
    app, telegramSecretFor,
  });
  return app;
}
