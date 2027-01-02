import { randomUUID } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { JoinMeetingService } from '#apps/devices/services/JoinMeetingService.mjs';
import { parseZoomUrl } from '../../../../__capabilities/device-dispatch/shared/zoomInvite.mjs';
import { AndroidMeetingLauncher } from '#adapters/devices/AndroidMeetingLauncher.mjs';
import { androidCredentialSource } from '#adapters/devices/androidCredentials.mjs';
import { createPianoScreenHoldPolicy } from "../../../../__app_modules/learning/piano/server/application/screenHoldPolicy.mjs";
// __backend/src/5_composition/modules/deviceApi.mjs
// Composition wiring for Device API router(s). Extracted from bootstrap.mjs (Task P2.7-E).

import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import { getScreenOverrideService } from '#composition/modules/screenOverride.mjs';
import { getVolumeBoostService } from '#composition/modules/volumeBoost.mjs';
import { getPhoneInboxService } from '#composition/modules/phoneInbox.mjs';
import { contentRequiresCamera } from "../policies/contentRequiresCamera.mjs";
import { DispatchIdempotencyService } from '#apps/devices/services/DispatchIdempotencyService.mjs';
import { DeviceFleetControlService } from '#apps/devices/services/DeviceFleetControlService.mjs';
import { DevicePresenceService } from '#apps/devices/services/DevicePresenceService.mjs';
import { DeviceSessionApiService } from '#apps/devices/services/DeviceSessionApiService.mjs';
import { RoutingSessionControl } from '#apps/devices/services/RoutingSessionControl.mjs';
import { DeviceScreenControlService } from '#apps/devices/services/DeviceScreenControlService.mjs';
import { ScreenSwitchControlService } from '#apps/devices/services/ScreenSwitchControlService.mjs';
import { DeviceContentDispatchService } from '#apps/devices/services/DeviceContentDispatchService.mjs';
import { DeviceRecoveryService } from '#apps/devices/services/DeviceRecoveryService.mjs';
import { DevicePlaybackPrepareService } from '#apps/devices/services/DevicePlaybackPrepareService.mjs';
import { AndroidExcursionGuard } from '#apps/devices/services/AndroidExcursionGuard.mjs';
import { DaysideAndroidForegroundProbe } from '#adapters/devices/DaysideAndroidForegroundProbe.mjs';
import { DaysideAndroidRestClient } from '#adapters/devices/DaysideAndroidRestClient.mjs';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { ConfigDeviceConfiguration } from '#adapters/devices/ConfigDeviceConfiguration.mjs';
import { ConfigMediaScreenCatalog } from '#adapters/devices/ConfigMediaScreenCatalog.mjs';
import { ConfigKeyboardBindingCatalog } from '#adapters/devices/ConfigKeyboardBindingCatalog.mjs';
import { ScreenAddressResolver } from '#adapters/devices/ScreenAddressResolver.mjs';

// Which screens a kiosk-launched excursion may reach before the guard sends the
// device home. Settings is the one that needs it: opening its pairing screen
// otherwise opens all of Settings (see AndroidExcursionGuard).
const EXCURSION_POLICIES = Object.freeze({
  'com.android.tv.settings': { allow: ['.accessories.'], maxMs: 10 * 60_000 },
});

/**
 * The name AndroidExcursionGuard recognises as "the kiosk is in front". The
 * app reports `kioskInForeground` itself and each device has its own package,
 * so the probe answers with this name instead of the package.
 */
const EXCURSION_KIOSK_PACKAGE = 'dayside-android';

/**
 * A foreground probe per kiosk device, built on first use. A device on the
 * Android kiosk app is asked through its control API; any other device has
 * no probe and is not guarded.
 */
export function createExcursionProbes({ configService, httpClient = null, kioskPackage = EXCURSION_KIOSK_PACKAGE, logger }) {
  const probes = new Map();
  const build = (deviceId) => {
    const control = configService?.getDeviceConfig?.(deviceId)?.content_control;
    if (control?.provider === 'dayside-android') {
      if (!control.host || !httpClient) return null;
      // The token comes from the household auth file only; one written into
      // devices.yml is ignored.
      if (control.token) logger?.warn?.('device.excursion.inline_token_ignored', { deviceId });
      const token = androidCredentialSource(configService, control.auth_ref, deviceId);
      return new DaysideAndroidForegroundProbe({
        restClient: new DaysideAndroidRestClient(
          { host: control.host, port: control.port, token: token || '' },
          { httpClient, logger },
        ),
        kioskPackage,
        logger,
      });
    }
    return null;
  };
  return (deviceId) => {
    if (!probes.has(deviceId)) probes.set(deviceId, build(deviceId));
    return probes.get(deviceId);
  };
}

/**
 * The one device fleet control service (power, volume, caps and boost timers).
 * Built once at boot and shared: the device router serves it, and Home Line's
 * call volume hold writes through it, so both see the same boost timers.
 */
export function createDeviceFleetControlService({ deviceServices, configService, callControl, activityService = null, sessionControlService = null, logger = console }) {
  return new DeviceFleetControlService({
    devices: deviceServices.deviceService,
    configuration: new ConfigDeviceConfiguration({ configService }),
    callControl,
    volumeBoosts: getVolumeBoostService(),
    scheduler: new NodeApplicationScheduler(),
    // What is on a screen is saved before the screen is turned off.
    ...(sessionControlService && { activities: activityService, sessions: sessionControlService, newCommandId: randomUUID }),
    logger,
  });
}

// A stalled adapter must not leave a room reserved or schedule a later launch.
// Bound each read and wake independently, in addition to the readiness deadline.
async function meetingStep(operation) {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Meeting control timeout')), 10000);
    })]);
  } finally { clearTimeout(timer); }
}

function createMeetings({ householdId, configService, shareTargets, httpClient, callControl, sessionControlService,
  phoneNfcTokenCheck, otpRegistry, deviceServices, wakeVolume = null }, screenCatalog, fleet) {
  function target(id) {
    if (!householdId || householdId !== configService?.getDefaultHouseholdId?.() || !httpClient
        || !shareTargets?.some(t => t.id === id)) return null;
    const screen = screenCatalog.list(householdId).find(s => s.screenId === id);
    const control = configService.getDeviceConfig(id, householdId)?.content_control;
    if (!screen || screen.type === 'speaker' || control?.provider !== 'dayside-android'
        || control.meetings?.zoom !== true || !control.auth_ref) return null;
    // Plain HTTP control is restricted to explicitly commissioned RFC1918
    // literals. No names, DNS changes, embedded ports, proxies or redirects.
    const { host, port, auth_ref } = control;
    if (!isIPv4(host) || !/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host)
        || (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535))) return null;
    const token = androidCredentialSource(configService, auth_ref, id, householdId);
    return token.read(false) ? { host, port, token, screen } : null;
  }
  const launcher = new AndroidMeetingLauncher({
    clientFor(id, options) {
      const configured = target(id);
      if (!configured) return null;
      const { host, port, token } = configured;
      // The fleet status probe refreshes credentials. Read the current value
      // synchronously after the final grant check, with no delayed refresh.
      return new DaysideAndroidRestClient({ host, port, token: token.read, ...options }, { httpClient, logger: {} });
    },
  });
  const service = new JoinMeetingService({
    launcher,
    idempotency: new DispatchIdempotencyService({ clock: { now: Date.now }, logger: {} }),
    fleet: {
      async powerOn(id, displayId) {
        const configured = target(id);
        if (!configured) return null;
        if (configured.screen.power === 'screen') {
          const result = await meetingStep(deviceServices.deviceService.get(id)?.setScreen(true));
          return result?.ok ? { kind: 'ok' } : null;
        }
        const turnOn = () => fleet.powerOn(id, displayId);
        const wake = await meetingStep(wakeVolume ? wakeVolume.wake(id, turnOn).then(({ power }) => power) : turnOn());
        return wake?.result?.ok === false ? null : wake;
      },
      keepOn: (id, displayId) => deviceServices.deviceService?.get(id)?.keepOn(displayId),
    },
    async inspect(id, selectedDisplay) {
      const configured = target(id);
      if (!configured || !sessionControlService || !callControl) return null;
      const { state } = await meetingStep(fleet.state(id));
      const { content, power } = state ?? {};
      const snapshot = sessionControlService.getSnapshot(id);
      // Background music behind a picture gives way to a meeting, as the picture does.
      const occupied = snapshot?.online === true && !['idle', 'ended'].includes(snapshot.snapshot?.state)
        && snapshot.snapshot?.meta?.background !== true;
      const busy = callControl.hasActive(id) !== false || occupied
        || (content?.screenOn !== false && content?.kioskInForeground === false);
      // Aggregate power includes unrelated displays such as projectors.
      // Keep the first selected display through wake, polling and delivery.
      const displays = power?.displays ?? {};
      const ids = Object.keys(displays);
      const displayId = selectedDisplay ?? ['monitor', 'tv'].find(key => Object.hasOwn(displays, key))
        ?? (ids.length === 1 ? ids[0] : undefined);
      const ownScreen = configured.screen.power === 'screen';
      if (!ownScreen && ((ids.length && !displayId) || (displayId && !Object.hasOwn(displays, displayId)))) return null;
      const display = ownScreen
        ? (content?.screenOn === true ? 'on' : content?.screenOn === false ? 'off' : null)
        : (displayId ? displays[displayId] : power?.state);
      const ready = content?.ready === true && content.kioskInForeground === true && content.screenOn !== false;
      return { allowed: true, busy, displayId, wakeable: configured.screen.wakeable, power: display === 'on' && !ready ? null : display };
    },
  });
  return {
    capability: id => target(id)?.screen,
    join: input => service.join(input),
    // For a parent-approved ask: which screens can open a meeting, what an
    // ask may name, and what the approval card calls the screen.
    screens: () => (shareTargets ?? []).map(t => t?.id).filter(id => typeof id === 'string' && target(id))
      .map(id => ({ id, label: target(id).screen.name })),
    accepts: ({ deviceId, url }) => Boolean(parseZoomUrl(url)) && Boolean(target(deviceId)),
    label: id => target(id)?.screen.name ?? null,
    async phone(req, id, ownerKey, principal) {
      const device = configService.getDeviceConfig(id, householdId);
      const credential = /^Bearer (\S+)$/i.exec(req.headers.authorization)?.[1];
      if (!credential || device?.content_control?.provider !== 'phone-inbox' || !ownerKey || device.owner !== ownerKey
          || phoneNfcTokenCheck?.(id, credential) !== true) return false;
      const phone = await otpRegistry?.verify({ credential, usage: 'phone-inbox', originHouseholdId: householdId });
      return phone?.credentialId === principal.credentialId && phone.id === id && phone.version === principal.version
        && phone.bindingRevision === principal.bindingRevision;
    },
  };
}

/**
 * Create device API router
 * @param {Object} config
 * @param {Object} config.deviceServices - Services from createDeviceServices
 * @param {import('#system/config/index.mjs').ConfigService} [config.configService] - Config service for device configuration
 * @param {Object} [config.logger] - Logger instance
 * @returns {express.Router}
 */
export function createDeviceApiRouter(config) {
  const {
    deviceServices,
    wakeAndLoadService,
    sessionControlService,
    // Playback-hub speakers' session control (HubSessionControl); null when no
    // hub is configured, and speakers then answer as they always did.
    speakerSessionControl = null,
    dispatchIdempotencyService,
    configService,
    loadFile,
    pianoMidiWakeService,
    kioskFrictionTracker,
    callControl,
    startStatusService = null,
    prewarmService = null,
    // HubSpeakerLoad: POST /device/:id/prepare on a playback-hub speaker warms it at the hub.
    hubSpeakerLoad = null,
    httpClient = null,
    // The shared fleet service (createDeviceFleetControlService); built here only
    // when the caller has none.
    fleetService = null,
    // The phone's sticker taps (device-dispatch PhoneNfcTapIngress), or an object
    // whose handleTap reaches it once trigger dispatch is built later in boot.
    phoneNfcTaps = null,
    // An admin phone's tag changes (device-dispatch PhoneNfcTagAdmin), the same shape.
    phoneNfcAdmin = null,
    phoneNfcTokenCheck = null,
    phoneOtpEnrollment = null,
    logger = console
  } = config;

  const devices = deviceServices.deviceService;
  const configuration = new ConfigDeviceConfiguration({ configService });
  // Whether home can turn a screen on before content loads (devices.yml; read per ask).
  const screenCatalog = new ConfigMediaScreenCatalog({ configService });
  const wakeable = (deviceId) => screenCatalog.list().some((s) => s.screenId === deviceId && s.wakeable);
  const keyboardBindings = typeof loadFile === 'function'
    ? new ConfigKeyboardBindingCatalog({ loadFile })
    : null;
  const idempotency = dispatchIdempotencyService
    ?? new DispatchIdempotencyService({ clock: { now: () => Date.now() }, logger });

  const fleet = fleetService ?? createDeviceFleetControlService({ deviceServices, configService, callControl, activityService: config.activityService, sessionControlService, logger });
  const meetings = createMeetings(config, screenCatalog, fleet);
  config.onMeetings?.(meetings);
  const screenService = new DeviceScreenControlService({
    devices,
    holdPolicy: createPianoScreenHoldPolicy({ getPianoConfig: () => configService?.getHouseholdAppConfig?.(null, 'piano') || {} }),
    screenOverrides: getScreenOverrideService(),
    midiWake: pianoMidiWakeService,
    logger,
  });
  return createDeviceRouter({
    logger,
    activityService: config.activityService,
    meetings,
    phoneInbox: getPhoneInboxService({ logger }),
    phoneNfcTaps,
    phoneNfcAdmin,
    phoneNfcTokenCheck,
    phoneOtpEnrollment,
    otpRegistry: config.otpRegistry,
    approverUnlocks: config.approverUnlocks,
    tabletEscape: config.tabletEscape,
    otpTlsProxyIp: process.env.DAYSIDE_OTP_TLS_PROXY_IP,
    senderOf: config.senderOf,
    ambienceRuntime: config.ambienceRuntime ?? null,
    // The audio mix capability (__capabilities/audio-mix): /device/:id/mix routes
    // and the offline fallback for a phone's mix command.
    audioMix: config.audioMix ?? null,
    screenPairs: config.screenPairs ?? null,
    deviceScreens: config.deviceScreens ?? null,
    screenGrants: config.screenGrants,
    pagesScreen: config.pagesScreen,
    fleetService: fleet,
    presenceService: new DevicePresenceService({
      store: config.presenceStore ?? null,
      readGate: config.readGate ?? null,
    }),
    sessionService: new DeviceSessionApiService({
      activityService: config.activityService,
      sessionControl: sessionControlService && speakerSessionControl
        ? new RoutingSessionControl({ screens: sessionControlService, speakers: speakerSessionControl })
        : sessionControlService,
      wakeable,
      logger,
    }),
    screenService,
    switchService: config.screenSwitches ? new ScreenSwitchControlService({
      switches: config.screenSwitches, fleet, screenControl: screenService,
      addressOf: page => config.deviceScreens?.addressOf(page) ?? page, logger,
    }) : null,
    dispatchService: new DeviceContentDispatchService({
      wakeAndLoad: wakeAndLoadService,
      idempotency,
      configuration,
      keyboardBindings,
      logger,
    }),
    recoveryService: new DeviceRecoveryService({
      devices, contentRequiresCamera, screenAddressResolver: new ScreenAddressResolver(),
      scheduler: new NodeApplicationScheduler(), logger,
    }),
    kioskFrictionTracker,
    startStatusService,
    prepareService: new DevicePlaybackPrepareService({ prewarm: prewarmService, hubSpeakers: hubSpeakerLoad, configuration, logger }),
    excursionGuard: new AndroidExcursionGuard({
      probeFor: createExcursionProbes({ configService, httpClient, logger }),
      policies: EXCURSION_POLICIES,
      kioskPackage: EXCURSION_KIOSK_PACKAGE,
      scheduler: new NodeApplicationScheduler(),
      logger,
    }),
  });
}
