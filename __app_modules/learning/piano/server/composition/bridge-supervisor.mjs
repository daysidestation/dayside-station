/**
 * PianoBridgeSupervisorService factory — reads the piano app config's
 * `bridge_supervisor` block and, when enabled, starts the off-tablet watcher
 * that restarts the tablet's MIDI bridge (the DaysideStation Android app's
 * payload, through its lifeline) and pushes when it cannot.
 *
 * Config (`household/piano/config.yml`):
 *
 *   bridge_supervisor:
 *     enabled: true
 *     device_id: yellow-room-tablet          # defaults to midi_wake.device_id; its
 *                                            # devices.yml content_control (provider
 *                                            # dayside-android) gives address, port and token
 *     location: Yellow Room                  # room name used in the push text
 *     notify_service: mobile_app_...         # HA notify target; unset = log error only
 *     piano_power_entity: binary_sensor...   # defaults to screen_power_sync's
 *     interval_ms: 30000
 *     alert_after_ms: 300000
 *     one_way_alert_after_ms: 600000
 *
 *   speaker_recovery:                      # top-level block, sibling of bridge_supervisor
 *     enabled: true
 *     plug_entity: switch....                # HA switch feeding the piano; unset = Bluetooth rungs only
 *     max_plug_cycles_per_hour: 2
 *     healthy_reset_ms: 600000
 *     give_up_backoff_ms: 3600000
 *
 *   link_recovery:                         # top-level: a one-way MIDI link repairs itself
 *     enabled: true
 *     adapter_device: midi-recorder          # hardware/devices.yml key of the MIDI adapter;
 *                                            # its manufacturer picks how it resets
 *     plug_entity: switch....                # instrument plug; defaults to speaker_recovery's
 *     adapter_plug_entity: switch....        # the adapter's OWN plug; lets a hung adapter be restarted
 *     max_adapter_resets_per_hour: 2
 *     max_power_cycles_per_hour: 2
 *     max_busy_wait_ms: (unset)              # cap on waiting for an idle piano; unset = wait
 *
 * Both ladders take the tablet's repair lease (`/doctor/lease`) before each rung. There is
 * no config for it: a tablet without the endpoint is treated as having no lease.
 *
 * @module 5_composition/modules/pianoBridgeSupervisor
 */

import { PianoBridgeSupervisorService, DEFAULT_INTERVAL_MS } from "../application/services/PianoBridgeSupervisorService.mjs";
import { PianoBridgeHealthProbeAdapter } from "../adapters/bridge/PianoBridgeHealthProbeAdapter.mjs";
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { composePianoBridgePush } from "../domain/bridge/pianoBridgePush.mjs";
import { PianoBridgeSpeakerActionsAdapter } from "../adapters/bridge/PianoBridgeSpeakerActionsAdapter.mjs";
import { createHaPlugCycle, resumePlugCycles } from "../adapters/bridge/haPlugCycle.mjs";
import { createPlugCycleJournal } from "../adapters/bridge/plugCycleJournal.mjs";
import { PianoBridgeLinkActionsAdapter } from "../adapters/bridge/PianoBridgeLinkActionsAdapter.mjs";
import { PianoBridgeLeaseAdapter } from "../adapters/bridge/PianoBridgeLeaseAdapter.mjs";
import { createMidiAdapterControl } from "../adapters/bridge/midiAdapterControl.mjs";
import { createScreenHold } from "../adapters/bridge/screenHold.mjs";
import { createSpeakerReadinessCheck } from "../adapters/bridge/speakerReadiness.mjs";
import { createLogStoreQuery, logStoreBaseFromSinkUrl } from "#adapters/logging/logStoreQuery.mjs";
import { composePianoSpeakerPush } from "../domain/bridge/pianoSpeakerPush.mjs";
import { PianoBridgeLifelineRestartAdapter } from "../adapters/bridge/PianoBridgeLifelineRestartAdapter.mjs";
import { getPianoWakeHoldSync, _resetForTests as resetWakeHoldSync } from "./wake-hold-sync.mjs";
import { resolvePianoBridgeEndpoint } from "./bridge-endpoint.mjs";

/**
 * The logger `module` this supervisor's events carry. app.mjs names its child logger
 * with it, and the weekly summary / readiness budget query the log store by it — one
 * string, so a rename cannot silently break either.
 */
export const PIANO_BRIDGE_SUPERVISOR_LOG_MODULE = 'piano-bridge-supervisor';

/** @type {PianoBridgeSupervisorService | null} */
let instance = null;

/**
 * @param {Object} deps
 * @param {Object} deps.configService
 * @param {{getState:Function, callService:Function}|null} [deps.haGateway]
 * @param {string|null} [deps.householdId]
 * @param {Object} [deps.logger]
 * @param {{broadcast:Function}|null} [deps.eventBus] - carries `piano.speaker` to the kiosk
 * @param {{get:Function}|null} [deps.deviceService] - reads the tablet's screen state for the plug-cycle hold
 * @param {Function|null} [deps.getScreenOverrideService] - the shared override map the screen authority honours
 * @returns {{ pianoBridgeSupervisor: PianoBridgeSupervisorService|null }}
 */
export function createPianoBridgeSupervisor({
  configService, haGateway = null, sendPush = null, householdId = null, logger = console, eventBus = null,
  observeSpeaker = null, deviceService = null, getScreenOverrideService = null,
  speakerActionsFactory = (options) => new PianoBridgeSpeakerActionsAdapter(options),
  probeFactory = (options) => new PianoBridgeHealthProbeAdapter(options),
  scheduler = new NodeApplicationScheduler(),
  restartFactory = (options) => new PianoBridgeLifelineRestartAdapter(options),
  linkActionsFactory = (options) => new PianoBridgeLinkActionsAdapter(options),
  leaseFactory = (options) => new PianoBridgeLeaseAdapter(options),
  adapterControlFactory = (device) => createMidiAdapterControl(device),
  plugJournal = undefined,
  wakeHoldSync = undefined,
} = {}) {
  if (instance) {
    logger.warn?.('piano-bridge.supervisor.already-created');
    return { pianoBridgeSupervisor: instance };
  }

  const piano = configService?.getHouseholdAppConfig?.(householdId, 'piano') ?? {};
  const cfg = piano.bridge_supervisor;
  if (!cfg?.enabled) {
    logger.info?.('piano-bridge.supervisor.disabled', { enabled: !!cfg?.enabled });
    return { pianoBridgeSupervisor: null };
  }

  const deviceId = cfg.device_id || piano.midi_wake?.device_id;
  const endpoint = deviceId
    ? resolvePianoBridgeEndpoint({ deviceId, configService, logger, event: 'piano-bridge.supervisor' })
    : null;
  if (!deviceId || !endpoint) {
    // A watcher that cannot start is itself the silent failure it exists to
    // prevent, so this is an error, not a warning.
    logger.error?.('piano-bridge.supervisor.not-started', { deviceId: deviceId || null });
    return { pianoBridgeSupervisor: null };
  }
  const { httpBase, headers } = endpoint;
  // The bridge lives in the app's payload, and the shell's lifeline restarts the
  // payload even when the control port is down.
  const lifeline = restartFactory({ lifelineBase: endpoint.lifelineBase, headers: endpoint.recoveryHeaders });
  const relaunch = () => lifeline.restart();

  const powerEntity = cfg.piano_power_entity || piano.screen_power_sync?.piano_power_entity || null;
  const readPianoPower = powerEntity && haGateway?.getState
    ? async () => {
      const state = (await haGateway.getState(powerEntity))?.state;
      return state === 'on' || state === 'off' ? state : 'unknown';
    }
    : null;

  const notifyService = cfg.notify_service || null;
  // Through NotificationService (the Android app, else HA at notify_service).
  const notify = notifyService && sendPush
    ? (push) => sendPush({ ...push, haNotifyService: notifyService })
    : null;

  const sink = configService?.get?.('logging.remoteSink');
  // A disabled sink ships nothing: every read of it would come back empty.
  const logStoreBase = sink?.enabled ? logStoreBaseFromSinkUrl(sink.url) : null;
  const queryLogs = logStoreBase ? createLogStoreQuery({ baseUrl: logStoreBase }) : null;

  // A plug cycle cut short by a restart (a deploy) is finished at boot.
  let journal = plugJournal;
  if (journal === undefined) {
    try {
      journal = createPlugCycleJournal({ file: configService.getRuntimeCachePath('piano/plug-cycle.json', householdId), logger });
    } catch (err) {
      journal = null;
      logger.warn?.('piano.plug-journal.unavailable', { error: String(err?.message ?? err) });
    }
  }
  if (journal && haGateway?.callService) {
    resumePlugCycles({ haGateway, journal, logger }).catch((err) => logger.error?.('piano.plug.resume-failed', { error: String(err?.message ?? err) }));
  }

  const speakerCfg = piano.speaker_recovery;
  let speaker = null;
  let plugEntity = null;
  if (speakerCfg?.enabled) {
    plugEntity = speakerCfg.plug_entity || null;
    const plugCycle = plugEntity && haGateway?.callService
      ? createHaPlugCycle({ haGateway, entityId: plugEntity, journal })
      : null;
    if (!plugCycle) logger.warn?.('piano.speaker.no-plug', { plugEntity, hasHa: !!haGateway?.callService });
    const holdScreen = deviceService?.get && getScreenOverrideService
      ? createScreenHold({ deviceService, overrides: getScreenOverrideService(), deviceId })
      : null;
    if (plugCycle && !holdScreen) logger.warn?.('piano.speaker.no-screen-hold', { deviceId });
    const actions = speakerActionsFactory({ bridgeUrl: httpBase, headers });
    speaker = {
      actions,
      checkReady: createSpeakerReadinessCheck({ actions, haGateway, plugEntity }),
      queryLogs,
      plugCycle,
      holdScreen,
      publish: typeof eventBus?.broadcast === 'function'
        ? (payload) => eventBus.broadcast('piano.speaker', payload)
        : null,
      compose: composePianoSpeakerPush,
      policy: {
        maxPlugCyclesPerHour: speakerCfg.max_plug_cycles_per_hour,
        healthyResetMs: speakerCfg.healthy_reset_ms,
        giveUpBackoffMs: speakerCfg.give_up_backoff_ms,
      },
    };
  }

  const linkCfg = piano.link_recovery;
  let link = null;
  if (linkCfg?.enabled) {
    const linkPlugEntity = linkCfg.plug_entity || speakerCfg?.plug_entity || null;
    const linkPlugCycle = linkPlugEntity === plugEntity && speaker?.plugCycle ? speaker.plugCycle
      : linkPlugEntity && haGateway?.callService ? createHaPlugCycle({ haGateway, entityId: linkPlugEntity, journal }) : null;
    const holdScreen = speaker?.holdScreen ?? (deviceService?.get && getScreenOverrideService
      ? createScreenHold({ deviceService, overrides: getScreenOverrideService(), deviceId })
      : null);
    // The adapter's own plug: the only thing that restarts one that has stopped answering.
    const adapterPlugEntity = linkCfg.adapter_plug_entity || null;
    const adapterPlugShared = !!adapterPlugEntity && (adapterPlugEntity === linkPlugEntity || adapterPlugEntity === plugEntity);
    if (adapterPlugShared) logger.warn?.('piano.link.adapter-plug-ignored', { deviceId, adapterPlugEntity, reason: 'same-as-the-piano-plug' });
    const adapterPlugCycle = adapterPlugEntity && !adapterPlugShared && haGateway?.callService
      ? createHaPlugCycle({ haGateway, entityId: adapterPlugEntity, journal }) : null;
    const adapterKey = linkCfg.adapter_device || 'midi-recorder';
    const adapter = adapterControlFactory(configService?.getDeviceConfig?.(adapterKey) ?? null);
    link = {
      actions: linkActionsFactory({ bridgeUrl: httpBase, headers }),
      adapter,
      plugCycle: linkPlugCycle,
      adapterPlugCycle,
      queryLogs,
      holdScreen,
      policy: {
        maxAdapterResetsPerHour: linkCfg.max_adapter_resets_per_hour,
        maxPowerCyclesPerHour: linkCfg.max_power_cycles_per_hour,
        maxBusyWaitMs: linkCfg.max_busy_wait_ms,
        healthyResetMs: linkCfg.healthy_reset_ms,
        giveUpBackoffMs: linkCfg.give_up_backoff_ms,
      },
    };
    logger.info?.('piano.link.recovery-configured', {
      deviceId, adapterDevice: adapterKey, adapter: adapter.describe(), plugEntity: linkPlugEntity, adapterPlugEntity: adapterPlugCycle ? adapterPlugEntity : null,
    });
  }

  // The note-wake hold is re-synced after boot and after a failed relay.
  const holdSync = wakeHoldSync !== undefined ? wakeHoldSync
    : getPianoWakeHoldSync({ endpoint, deviceId, getScreenOverrideService, logger });

  const afterReachable = holdSync ? async () => { await holdSync.reconcile(); } : null;

  const service = new PianoBridgeSupervisorService({
    probe: probeFactory({ bridgeUrl: httpBase, headers,
      ...(observeSpeaker && {observeSpeaker: reachable => observeSpeaker(deviceId,reachable,cfg.interval_ms ?? DEFAULT_INTERVAL_MS)}) }),
    relaunch,
    readPianoPower,
    notify,
    compose: composePianoBridgePush,
    scheduler,
    logger,
    deviceId,
    location: cfg.location || null,
    timezone: configService?.getHouseholdTimezone?.(householdId) ?? null,
    intervalMs: cfg.interval_ms,
    alertAfterMs: cfg.alert_after_ms,
    oneWayAlertAfterMs: cfg.one_way_alert_after_ms,
    speaker,
    link,
    // The tablet's repair lease: the ladders take it before a rung so a person's repair, or the
    // tablet's own doctor, is never fought. Without a ladder there is nothing to lease for.
    lease: speaker || link ? leaseFactory({ bridgeUrl: httpBase, headers }) : null,
    logModule: PIANO_BRIDGE_SUPERVISOR_LOG_MODULE,
    afterReachable,
  });
  service.start();
  instance = service;
  logger.info?.('piano-bridge.supervisor.created', {
    deviceId, provider: endpoint.provider, bridgeUrl: httpBase, notifyService, powerEntity, speakerRecovery: !!speaker, plugEntity, screenHold: !!speaker?.holdScreen,
    linkRecovery: !!link, readiness: !!speaker?.checkReady, weeklySummary: !!speaker?.queryLogs, wakeHoldSync: !!holdSync,
  });
  return { pianoBridgeSupervisor: service };
}

/**
 * The running supervisor, or null (not the prod container, or disabled). The piano API
 * reads it per request: the router is built before the supervisor.
 * @returns {PianoBridgeSupervisorService|null}
 */
export function getPianoBridgeSupervisor() {
  return instance;
}

/** Test-only: reset the module singleton. */
export function _resetForTests() {
  if (instance) { try { instance.stop(); } catch { /* ignore */ } }
  instance = null;
  resetWakeHoldSync();
}
