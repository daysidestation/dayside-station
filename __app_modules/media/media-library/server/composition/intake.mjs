import {HttpClient} from '#system/services/HttpClient.mjs';
import {NodeApplicationScheduler} from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import {IntakeContainer} from '../application/intake/IntakeContainer.mjs';
import {HttpAudioIntakeGateway} from '../adapters/intake/HttpAudioIntakeGateway.mjs';
import {IntakeContentSource} from '../adapters/intake/IntakeContentSource.mjs';
import {createIntakeRouter} from '../api/intake.mjs';

/** Household config (`media/intake.yml`) for auto-routing: shared/contracts/householdConfig.mjs `intake`. */
export const INTAKE_APP_CONFIG = 'intake';

/**
 * The screens port (IIntakeScreenLoader) over the device slice: the same
 * wake-and-load service as `GET /api/v1/device/:id/load?play=intake:<id>`,
 * and the screen session's transport `stop` to clear a screen.
 *
 * Each dependency is a getter, because app.mjs builds intake before the
 * device services; they are read only when a screen is used.
 *
 * @param {{
 *   wakeAndLoadService: () => { execute(deviceId: string, query: object, options?: object): Promise<object> },
 *   sessionControlService: () => { transport(deviceId: string, params: object): Promise<object>, getSnapshot(deviceId: string): object|null },
 *   deviceService: () => { has(deviceId: string): boolean },
 * }} deps
 */
export function createIntakeScreens({ wakeAndLoadService, sessionControlService, deviceService }) {
  return {
    hasScreen: (screen) => deviceService()?.has?.(screen) === true,
    load: (screen, contentId, { sendKind = 'home-automation' } = {}) => wakeAndLoadService().execute(screen, { play: contentId }, { sendKind }),
    stop: (screen) => sessionControlService().transport(screen, {
      action: 'stop', commandId: `intake-stop-${Date.now()}`,
    }),
    showing: (screen) => sessionControlService()?.getSnapshot?.(screen)?.snapshot?.currentItem?.contentId ?? null,
  };
}

/**
 * Audio intake: a phone streaming to the playback hub as a Bluetooth
 * speaker becomes the playable live item `intake:<id>`.
 *
 * Talks to the same hub as the playback-hub slice (`services.playback_hub`).
 * Starts the IntakeObserver, registers the `intake` content source and
 * returns the container (for shutdown) with the /api/v1/intake router.
 * Returns null when no hub is configured.
 *
 * Push needs no wiring here: the observer starts the gateway's watch()
 * itself (HttpAudioIntakeGateway follows /api/intake/events) and keeps
 * polling as the fallback.
 *
 * @param {Object} config
 * @param {Object} config.configService
 * @param {Object} config.eventBus - WebSocketEventBus
 * @param {Object} [config.contentRegistry] - ContentSourceRegistry
 * @param {Object} [config.screens] - IIntakeScreenLoader (createIntakeScreens); without it there is
 *   no auto-routing and move/stop answer 503
 * @param {Object} [config.logger]
 * @param {{ intervalMs?: number, resyncIntervalMs?: number, maxBackoffMs?: number }} [config.observerOptions]
 *   Observer cadence overrides (tests); production uses the defaults.
 * @returns {Promise<{ container: IntakeContainer, router: import('express').Router } | null>}
 */
export async function createIntakeServices(config) {
  const { configService, eventBus, contentRegistry, screens = null, logger = console, observerOptions } = config;

  const services = configService.getAllServices?.() ?? {};
  const hubServiceCfg = services.playback_hub;
  const baseUrl = hubServiceCfg?.docker;
  if (typeof baseUrl !== 'string' || baseUrl.length === 0) {
    logger.info?.('intake.disabled', {
      reason: hubServiceCfg ? 'services.playback_hub.docker missing' : 'services.playback_hub missing',
    });
    return null;
  }
  const requestTimeoutSec = typeof hubServiceCfg.request_timeout_sec === 'number'
    ? hubServiceCfg.request_timeout_sec
    : 2;

  const gateway = new HttpAudioIntakeGateway({
    baseUrl,
    requestTimeoutSec,
    // The observer owns outage reporting (one warning per failure streak);
    // keep the transport's per-probe network error out of the error stream,
    // as the playback-hub slice does.
    httpClient: new HttpClient({
      logger: {
        debug: logger.debug?.bind(logger),
        error: () => {},
      },
    }),
    logger,
  });

  // Observer publishes `{ topic, type, data }`; the bus multiplexes by topic.
  const eventPublisher = {
    publish(payload) {
      if (!payload || typeof payload !== 'object') return;
      const { topic, ...rest } = payload;
      if (typeof topic !== 'string' || topic.length === 0) return;
      eventBus.broadcast(topic, rest);
    },
  };

  const container = new IntakeContainer({
    gateway,
    eventPublisher,
    scheduler: new NodeApplicationScheduler(),
    logger,
    clock: () => Date.now(),
    ...(observerOptions ? { observerOptions } : {}),
    screens,
    getRoutingConfig: () => configService.getHouseholdAppConfig?.(null, INTAKE_APP_CONFIG) ?? null,
  });
  if (screens) {
    const routing = configService.getHouseholdAppConfig?.(null, INTAKE_APP_CONFIG);
    if (!routing) logger.info?.('intake.route.unconfigured', { reason: 'no media/intake.yml; phones are not auto-routed' });
  }

  if (contentRegistry && typeof contentRegistry.register === 'function') {
    contentRegistry.register(
      new IntakeContentSource({
        getIntakeSession: container.getIntakeSession,
        listIntakeSessions: container.listIntakeSessions,
        logger,
      }),
      { category: 'media', provider: 'intake' },
    );
  } else {
    logger.warn?.('intake.content_source.skipped', { reason: 'content registry unavailable' });
  }

  await container.start();

  const router = createIntakeRouter({
    operations: {
      listIntakeSessions: container.listIntakeSessions,
      getIntakeSession: container.getIntakeSession,
      sendIntakeCommand: container.sendIntakeCommand,
      openIntakeStream: container.openIntakeStream,
      moveIntakeSession: container.moveIntakeSession,
      stopIntakeSession: container.stopIntakeSession,
      screenOf: (sourceId) => container.routes.screenOf(sourceId),
    },
    logger,
  });

  logger.info?.('intake.bootstrap.complete', { baseUrl, requestTimeoutSec });
  return { container, router };
}

export default createIntakeServices;
