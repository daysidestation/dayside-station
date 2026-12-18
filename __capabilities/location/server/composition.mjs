/**
 * Location capability composition: the only place that builds this owner's
 * adapters and wires them into its use cases and routes. Backend services
 * (the HTTP client, user auth, the Home Assistant gateway, the harvester health
 * monitor, the scheduler) are injected by the backend's composition root.
 *
 * @module location/composition
 */
import { LocationSourceWatch } from './application/usecases/LocationSourceWatch.mjs';
import { IngestPoints } from './application/usecases/IngestPoints.mjs';
import { AuthorizeLocationDevice } from './application/usecases/AuthorizeLocationDevice.mjs';
import { ReadTimeline } from './application/usecases/ReadTimeline.mjs';
import { SyncLocationWaypoints } from './application/usecases/SyncLocationWaypoints.mjs';
import { ManagePlaces } from './application/usecases/ManagePlaces.mjs';
import { PublishSupervisorPresence } from './application/usecases/PublishSupervisorPresence.mjs';
import {
  SystemClock, HarvesterHealthSourceSink, HomeAssistantPresenceWitness, createGeoPulseStore,
  YamlIngestLedger, EventBusLocationEvents, DeviceTokenAuthorizer,
  YamlPlaceRepository, BackendScheduler, LifelogWaypointArchive,
  HomeAssistantPresenceReader, StateGatesSupervisorPresenceSink,
} from './adapters/index.mjs';
import { createLocationRouter } from './api/locationRouter.mjs';

const WATCH_INTERVAL_MS = 15 * 60 * 1000;
const HARVEST_SERVICE_ID = 'location-history';
// A presence change reaches the supervised decisions within this.
const SUPERVISOR_PRESENCE_INTERVAL_MS = 30 * 1000;

/**
 * @param {Object} deps
 * @param {{get: Function, post: Function}} deps.httpClient
 * @param {(service: string, user: string) => Object|null} deps.getUserAuth - per-user auth files
 * @param {() => string[]} deps.listUsers - household usernames
 * @param {(user: string) => string|null} [deps.trackerFor] - the user's companion device tracker entity
 * @param {() => Object|null} [deps.haGateway] - Home Assistant gateway, resolved per read
 * @param {(event: {serviceId: string, result: Object}) => unknown} [deps.recordSourceHealth] - harvester health monitor
 * @param {{every: (ms: number, task: Function) => Function}} [deps.scheduler]
 * @param {() => number} [deps.now]
 * @param {(user: string) => boolean} [deps.heartbeatExpected] - the user's phone sends hourly heartbeats
 * @param {(deviceKey: string) => Object|null} [deps.deviceConfig] - a household device's entry
 * @param {(deviceKey: string, token: string) => true|string} [deps.checkDeviceToken] - the phone token check
 * @param {() => string} [deps.ledgerPath] - the ingest ledger file, without extension
 * @param {(topic: string, payload: Object) => void} [deps.publish] - the household event bus
 * @param {() => string} [deps.placesPath] - the household places file, without extension
 * @param {(user: string, source: string) => unknown} [deps.loadLifelog] - strict lifelog read
 * @param {(user: string, source: string, data: unknown) => unknown} [deps.saveLifelog] - lifelog write; throws when not saved
 * @param {(user: string) => string} [deps.timezoneFor] - the user's time zone
 * @param {string} [deps.householdId] - the household the supervisor presence fact is about
 * @param {() => unknown} [deps.supervisors] - the supervisor config `{supervisors: [{id, tracker}]}`, read per run
 * @param {(assertion: Object) => Promise<unknown>} [deps.publishSupervisorPresence] - State Gates ingress for
 *   `household.supervisor-home`, bound to its publisher; absent, presence is not published
 * @param {Object} [deps.adapters] - replacements for the built adapters (tests): {timeline, store, ledger, places, scheduler, archive}
 * @param {Object} [deps.logger]
 */
export function createLocationModule({
  httpClient, getUserAuth, listUsers,
  trackerFor = () => null, haGateway = () => null,
  recordSourceHealth = null, scheduler = null, now = () => Date.now(),
  heartbeatExpected = () => false,
  deviceConfig = () => null, checkDeviceToken = () => 'no_token_check', ledgerPath = null, publish = null,
  placesPath = null, loadLifelog = null, saveLifelog = null, timezoneFor = () => 'UTC',
  householdId = null, supervisors = () => null, publishSupervisorPresence = null,
  adapters = {}, logger = console,
}) {
  const moduleLogger = logger.child?.({ module: 'location' }) ?? logger;
  const clock = new SystemClock({ now });
  const vendor = adapters.timeline && adapters.store
    ? null
    : createGeoPulseStore({ getUserAuth, httpClient, now, logger: moduleLogger });
  const timeline = adapters.timeline ?? vendor.timeline;
  const store = adapters.store ?? vendor.store;
  const ledger = adapters.ledger ?? (ledgerPath ? new YamlIngestLedger({ basePath: ledgerPath }) : null);

  const authorizeDevice = new AuthorizeLocationDevice({
    authorizer: new DeviceTokenAuthorizer({ deviceConfig, checkToken: checkDeviceToken }),
    logger: moduleLogger,
  });
  const ingestPoints = ledger ? new IngestPoints({
    store, ledger, events: new EventBusLocationEvents({ publish }), clock, logger: moduleLogger,
  }) : null;
  const places = adapters.places ?? (placesPath ? new YamlPlaceRepository({ basePath: placesPath }) : null);
  const placeScheduler = adapters.scheduler ?? (scheduler?.after ? new BackendScheduler({ scheduler }) : null);
  const readTimeline = new ReadTimeline({ timeline, places, logger: moduleLogger });
  const managePlaces = places && placeScheduler ? new ManagePlaces({
    places, timeline, scheduler: placeScheduler, clock, listUsers, logger: moduleLogger,
  }) : null;
  const archive = adapters.archive ?? (loadLifelog && saveLifelog
    ? new LifelogWaypointArchive({ load: loadLifelog, save: saveLifelog }) : null);
  const syncWaypoints = archive ? new SyncLocationWaypoints({ timeline, archive, clock, timezoneFor }) : null;
  const router = ingestPoints
    ? createLocationRouter({ authorizeDevice, ingestPoints, readTimeline, managePlaces })
    : null;

  /** The location-history harvest, in the shape the harvester service registers. */
  const harvester = syncWaypoints ? {
    serviceId: HARVEST_SERVICE_ID,
    category: 'social',
    harvest: (user, options) => syncWaypoints.execute(user, options),
    getStatus: () => syncWaypoints.status(),
    getParams: () => [],
  } : null;

  const sourceWatch = recordSourceHealth ? new LocationSourceWatch({
    timeline,
    witness: new HomeAssistantPresenceWitness({ trackerFor, gateway: haGateway, logger: moduleLogger }),
    sink: new HarvesterHealthSourceSink({ record: recordSourceHealth }),
    clock, listUsers, heartbeatExpected, logger: moduleLogger,
  }) : null;

  const supervisorPresence = publishSupervisorPresence && householdId ? new PublishSupervisorPresence({
    supervisors,
    reader: new HomeAssistantPresenceReader({ gateway: haGateway }),
    sink: new StateGatesSupervisorPresenceSink({ householdId, observe: publishSupervisorPresence }),
    clock, logger: moduleLogger,
  }) : null;
  // One run at a time: a slow read must not let a later run publish first and
  // an older value land after it. A tick that finds a run in flight is skipped.
  let presenceRun = null;
  const runSupervisorPresence = () => {
    if (presenceRun) return;
    presenceRun = supervisorPresence.run()
      .catch(error => moduleLogger.warn?.('location.supervisor-presence.run-failed', { error: error?.message }))
      .finally(() => { presenceRun = null; });
  };

  const stops = [];
  return {
    router,
    sourceWatch,
    ingestPoints,
    managePlaces,
    harvester,
    /** @type {import('./application/contracts/locationHistory.mjs').ReadLocationHistory} */
    readLocationHistory: (query) => readTimeline.history(query),
    /**
     * Start timers. The gap watch runs only in the copy that owns the data (the
     * container or a token writer), like the harvester health monitor itself.
     * @param {{watch?: boolean}} [options]
     */
    start({ watch = false } = {}) {
      if (watch && sourceWatch && scheduler?.every) {
        stops.push(scheduler.every(WATCH_INTERVAL_MS, () => { void sourceWatch.run(); }));
        moduleLogger.info?.('location.watch.started', { intervalMinutes: WATCH_INTERVAL_MS / 60000 });
      } else {
        moduleLogger.info?.('location.watch.disabled', { reason: watch ? 'no scheduler or monitor' : 'not the data owner' });
      }
      // Supervisor presence feeds State Gates, which only the data owner writes.
      if (watch && supervisorPresence && scheduler?.every) {
        runSupervisorPresence();
        stops.push(scheduler.every(SUPERVISOR_PRESENCE_INTERVAL_MS, runSupervisorPresence));
      } else {
        moduleLogger.info?.('location.supervisor-presence.disabled', {
          reason: !watch ? 'not the data owner' : supervisorPresence ? 'no scheduler' : 'no State Gates publisher',
        });
      }
    },
    stop() {
      while (stops.length) stops.pop()?.();
      managePlaces?.stop();
    },
  };
}

export default createLocationModule;
