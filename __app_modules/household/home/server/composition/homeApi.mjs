// __backend/src/5_composition/modules/homeApi.mjs
// Composition wiring for HomeAutomation API router(s). Extracted from bootstrap.mjs (Task P2.7-E).

import { createHomeAutomationRouter } from "../api/homeAutomation.mjs";
import { HomeAutomationContainer } from "../application/home-automation/HomeAutomationContainer.mjs";
import { CallHomeAssistantService } from "../../../../../__capabilities/home-control/server/application/CallHomeAssistantService.mjs";
import { ReadHomeAssistantEntity } from "../../../../../__capabilities/home-control/server/application/ReadHomeAssistantEntity.mjs";
import { HomeStateService } from "../application/home-automation/HomeStateService.mjs";
import { LegacyHomeAutomationService } from "../application/home-automation/LegacyHomeAutomationService.mjs";
import { createHomeAutomationAdapters } from "../../../../../__backend/src/5_composition/bootstrap.mjs";
import { YamlHomeDashboardConfigRepository } from "../adapters/persistence/YamlHomeDashboardConfigRepository.mjs";
import { createHomeDashboardRouter } from "../api/home-dashboard.mjs";
import { dataService } from "../../../../../__backend/src/5_composition/runtimePersistence.mjs";
import { YamlWeatherDatastore } from '#adapters/persistence/yaml/YamlWeatherDatastore.mjs';
import { buildPhotoTitle, formatPhotoDate, orderPeopleByFace } from '#shared/content/immich/photoLabels.mjs';
import { HouseholdHomeStateRepository } from "../adapters/HouseholdHomeStateRepository.mjs";
import { HomeAssistantEntityGateway } from "../adapters/HomeAssistantEntityGateway.mjs";
import { HomeAssistantHistoryGateway } from "../adapters/HomeAssistantHistoryGateway.mjs";
import { YamlSavedHomeReadings } from "../adapters/persistence/YamlSavedHomeReadings.mjs";
import { createNoOpGateway } from "../../../../../__capabilities/home-control/server/application/ports/IHomeAutomationGateway.mjs";

/**
 * Create home automation API router
 * @param {Object} config
 * @param {Object} config.adapters - Adapters from createHomeAutomationAdapters
 * @param {Function} [config.loadFile] - Function to load state files
 * @param {Function} [config.saveFile] - Function to save state files
 * @param {string} [config.householdId] - Household ID
 * @param {Object} [config.entropyService] - Entropy service for data freshness
 * @param {Object} [config.configService] - Config service for user lookup
 * @param {Object} [config.eventAggregationService] - Event aggregation service
 * @param {Object} [config.logger] - Logger instance
 * @returns {express.Router}
 */
export function createHomeAutomationApiRouter(config) {
  const {
    adapters,
    loadFile,
    saveFile,
    householdId,
    entropyService,
    configService,
    eventAggregationService,
    immichAdapter,
    artAdapter,
    logger = console
  } = config;

  // HA-call use case: wraps haGateway.callService for the /ha/call and
  // /ha/script/:scriptId endpoints. Constructed inline because there's no
  // home-automation container that owns it yet; if more HA-call call sites
  // appear, lift this into HomeAutomationContainer.
  const callHomeAssistantService = adapters.haGateway
    ? new CallHomeAssistantService({ haGateway: adapters.haGateway, logger })
    : null;
  // GET /ha/state/:entityId — the playback hub reads a speaker light's state.
  const readHomeAssistantEntity = adapters.haGateway?.getState
    ? new ReadHomeAssistantEntity({ haGateway: adapters.haGateway })
    : null;

  const weatherRepository = dataService
      ? new YamlWeatherDatastore({ dataService, configService, householdId, logger })
      : null;
  const stateRepository = typeof loadFile === 'function'
    ? new HouseholdHomeStateRepository({ load: loadFile, save: saveFile })
    : null;
  const homeStateService = stateRepository
    ? new HomeStateService({
      repository: stateRepository,
      remoteExecGateway: adapters.remoteExecAdapter,
      weatherRepository,
    })
    : null;
  const homeAutomationService = new LegacyHomeAutomationService({
    tvGateway: adapters.tvAdapter,
    taskerGateway: adapters.taskerAdapter,
    remoteExecGateway: adapters.remoteExecAdapter,
    homeStateService,
    gallerySource: immichAdapter,
    artSource: artAdapter,
    buildPhotoTitle,
    formatPhotoDate,
    orderPeopleByFace,
    logger,
  });

  return createHomeAutomationRouter({
    homeAutomationService,
    householdId,
    getEntropyReport: entropyService
      ? () => entropyService.getReport(configService.getHeadOfHousehold())
      : null,
    eventAggregationService,
    callHomeAssistantService,
    readHomeAssistantEntity,
    logger
  });
}

/**
 * Create the home-dashboard Express router for /api/v1/home-dashboard.
 *
 * Composes the YAML config repository and the HomeAutomationContainer,
 * then produces a thin Express router. Without a connected Home Assistant the
 * dashboard still opens: it reads `household/home/saved-readings.yml` when the
 * household has one, and says that nothing is connected.
 *
 * @param {Object} config
 * @param {Object} [config.haGateway] - Home Assistant gateway
 * @param {Object} config.configService - ConfigService for household resolution
 * @param {Object} [config.logger] - Logger instance
 * @returns {import('express').Router}
 */
export function createHomeDashboardApiRouter(config) {
  const { configService, logger = console } = config;
  // An unconfigured provider arrives as null or as a stand-in that reports
  // itself disconnected and implements only part of the port.
  const connected = Boolean(config.haGateway) && config.haGateway.isConnected?.() !== false;
  const haGateway = connected ? config.haGateway : createNoOpGateway();
  if (!connected) logger.info?.('home.dashboard.not_connected', {});

  const configRepository = new YamlHomeDashboardConfigRepository({
    dataService,
    configService,
    logger,
  });

  // One "now" for the history use cases and the history gateway: the window's
  // floored start and an open window's ceiled end come from the same clock.
  const clock = () => Date.now();
  const saved = connected ? null : new YamlSavedHomeReadings({ dataService, configService, clock });
  const container = new HomeAutomationContainer({
    configRepository,
    haGateway,
    connected,
    entityGateway: saved ?? new HomeAssistantEntityGateway({}, { gateway: haGateway, logger }),
    historyGateway: saved ?? new HomeAssistantHistoryGateway({}, { gateway: haGateway, logger, clock }),
    timeZone: configService.getHouseholdTimezone(),
    clock,
    logger,
  });

  return createHomeDashboardRouter({
    operations: {
      getConfig: container.getDashboardConfig(),
      getState: container.getDashboardState(),
      getHistory: container.getDashboardHistory(),
      toggleEntity: container.toggleDashboardEntity(),
      activateScene: container.activateDashboardScene(),
      getEntities: container.getHomeEntities(),
      getTimeline: container.getHomeTimeline(),
      getEntityHistory: container.getEntityHistory(),
    },
    logger,
  });
}
