import { IDeviceBlueprintFactory } from '#apps/devices/ports/IDeviceBlueprintFactory.mjs';
import { resolveDaysideAndroidToken } from './daysideAndroidAuth.mjs';

/**
 * Composition-owned device graph builder. It translates deployment topology,
 * selects providers, and constructs the concrete capabilities wired into a
 * semantic Device blueprint.
 */
export class ConfigDeviceBlueprintFactory extends IDeviceBlueprintFactory {
  #haGateway; #httpClient; #wsBus; #remoteExec; #daysideHost; #configService; #logger; #factories;
  #screenAddressResolver; #offWaitsForOn;

  constructor({
    haGateway = null,
    httpClient = null,
    wsBus = null,
    remoteExec = null,
    daysideHost = null,
    configService = null,
    factories = {},
    screenAddressResolver = null,
    offWaitsForOn = () => false,
    logger = console,
  } = {}) {
    super();
    this.#haGateway = haGateway;
    this.#httpClient = httpClient;
    this.#wsBus = wsBus;
    this.#remoteExec = remoteExec;
    this.#daysideHost = daysideHost;
    this.#configService = configService;
    this.#offWaitsForOn = offWaitsForOn;
    this.#factories = factories;
    this.#screenAddressResolver = screenAddressResolver;
    this.#logger = logger;
  }

  /**
   * A device that loads content but declares no `screen_path` gets its screen
   * from the resolver: a fuzzy match against the household's screens first,
   * the legacy default last. Resolved here, once, so every consumer
   * (wake-and-load, recovery, calls) agrees on the same screen.
   */
  #resolveScreenPath(deviceId, source) {
    if (source.screen_path || !source.content_control || !this.#screenAddressResolver) {
      return source.screen_path;
    }
    const resolved = this.#screenAddressResolver.resolve({
      id: deviceId, location: source.location, content_control: source.content_control,
    });
    if (resolved.source === 'none') return null;
    const log = resolved.source === 'default' ? this.#logger.warn : this.#logger.info;
    log?.call(this.#logger, `deviceFactory.screenPath.${resolved.source}`, { deviceId, path: resolved.path });
    return resolved.path;
  }

  async createBlueprint(deviceId, source = {}) {
    const capabilities = {
      deviceControl: source.device_control?.displays
        ? this.#createDeviceControl(deviceId, source.device_control)
        : null,
      osControl: source.os_control ? this.#createOsControl(source.os_control) : null,
      contentControl: source.content_control
        ? this.#createContentControl(deviceId, source.content_control)
        : null,
      volumeControl: source.volume ? this.#createVolumeControl(deviceId, source) : null,
    };

    return {
      descriptor: {
        id: deviceId,
        type: source.type,
        // How a person names this device. devices.yml has carried `name`,
        // `location` and `icon` from the start; nothing read them, so every
        // picker built on GET /api/v1/device showed the raw slug
        // ("yellow-room-tablet") instead of "Piano Tablet · Yellow Room".
        name: source.name ?? null,
        location: source.location ?? null,
        icon: source.icon ?? null,
        // Whether this device may be the far end of a Home Line call.
        //
        // DECLARED, never inferred. A call needs a camera and a microphone at
        // the far end, and nothing else in this file reliably implies either:
        // `content_control` is what every kiosk panel has, which is why /call
        // used to offer the office PC and two cameraless tablets alongside the
        // one TV that can actually answer. A device opts in with
        // `video_call: true`; anything silent is not a call target, so a new
        // screen is never offered a camera it does not have.
        videoCall: source.video_call === true,
        // How an instructor's visit is taken: `ask` rings, `drop-in` opens by itself, `off` takes none. A video call
        // target rings unless it says otherwise. Another screen with a camera and microphone declares `visits`.
        visits: source.visits ?? (source.video_call === true && source.content_control ? 'ask' : null),
        // Whether this device's play time is metered, and whether it may carry
        // a countdown overlay.
        //
        // DECLARED, never inferred, for the same reason as `video_call` above
        // and with sharper consequences. Observation costs a polling loop
        // against a device; the overlay is durable device state that renders
        // over EVERYTHING that screen shows, not only over games. Inferring
        // either from "has a screen" or "can launch a game" would eventually
        // put a countdown on a wall panel showing artwork. A device opts in;
        // silence means no meter and no overlay, with no code path that can
        // create one.
        playObservation: source.arcade_session_observation === true,
        playOverlay: source.arcade_session_overlay === true,
        defaultVolume: source.default_volume,
        // Volume governance. `cap` is the everyday ceiling; `boost_max` is the
        // highest a temporary override may ever reach. Absent `volume:` block =
        // ungoverned, which is how every device behaved before this existed.
        volumeCap: source.volume?.cap ?? null,
        volumeBoostMax: source.volume?.boost_max ?? null,
        screenPath: this.#resolveScreenPath(deviceId, source),
        notifyService: source.notify_service ?? null,
        // Plex client identity for this surface, DECLARED in devices.yml the
        // same way `video_call` and `arcade_session_observation` are — never generated.
        //
        // A generated identifier would not rename a device on the Plex side, it
        // would create a NEW one, and Plex never reclaims those: per-request
        // identifiers grew the server's `devices` table to 81,009 rows and
        // wedged its statistics pass for ~26s of every ~56s (2026-09-16).
        //
        // Absent on everything that is not a media surface — speakers, cameras,
        // scanners and relays are not Plex clients and get no session.
        // See ops:docs/superpowers/specs/2026-09-16-plex-first-class-clients-design.md
        plexClient: source.plex ?? null,
      },
      capabilities,
    };
  }

  #createDeviceControl(deviceId, config) {
    if (!this.#haGateway) {
      this.#logger.warn?.('deviceFactory.noHaGateway');
      return null;
    }
    const displays = {};
    for (const [displayId, displayConfig] of Object.entries(config.displays)) {
      displays[displayId] = {
        on_script: displayConfig.on_script,
        off_script: displayConfig.off_script,
        state_sensor: displayConfig.state_sensor,
        ...(displayConfig.powerOnRetries != null && { powerOnRetries: displayConfig.powerOnRetries }),
        ...(displayConfig.lit_check && { lit_check: displayConfig.lit_check }),
        ...(displayConfig.provider === 'terminal' && {
          provider: 'terminal',
          blocked_by: displayConfig.blocked_by,
          settle_ms: displayConfig.settle_ms,
        }),
      };
    }
    const adapterConfig = { displays };
    if (config.powerOnWaitOptions) adapterConfig.powerOnWaitOptions = config.powerOnWaitOptions;
    if (config.waitOptions) adapterConfig.waitOptions = config.waitOptions;
    if (this.#offWaitsForOn(deviceId)) adapterConfig.offWaitsForOn = true;
    const viaTerminal = Object.values(displays).some((display) => display.provider === 'terminal');
    if (viaTerminal && !this.#wsBus) this.#logger.warn?.('deviceFactory.noWsBus');
    return this.#factories.deviceControl?.(adapterConfig, {
      gateway: this.#haGateway,
      ...(viaTerminal && this.#wsBus && { terminal: this.#factories.terminalPower?.(deviceId, { eventBus: this.#wsBus }) }),
      logger: this.#logger,
    }) ?? null;
  }

  #createOsControl(config) {
    if (config.provider !== 'ssh') {
      this.#logger.warn?.('deviceFactory.unsupportedOsProvider', { provider: config.provider });
      return null;
    }
    if (!this.#remoteExec) {
      this.#logger.warn?.('deviceFactory.noRemoteExec');
      return null;
    }
    return this.#factories.sshOs?.({
      host: config.host,
      user: config.user,
      port: config.port,
      commands: config.commands || {},
    }, { remoteExec: this.#remoteExec, logger: this.#logger }) ?? null;
  }

  /**
   * Build the explicit volume capability from a `volume:` block. The Android
   * kiosk app reuses the panel's content_control address and per-device token
   * rather than asking for them twice, so the two blocks cannot drift apart.
   * Home Assistant drives a TV's speaker through its media_player entity.
   */
  #createVolumeControl(deviceId, source) {
    const config = source.volume;
    if (config.provider === 'dayside-android') {
      return this.#createDaysideAndroidVolumeControl(deviceId, source);
    }
    if (config.provider === 'homeassistant') {
      return this.#createHomeAssistantVolumeControl(config);
    }
    this.#logger.warn?.('deviceFactory.unsupportedVolumeProvider', { provider: config.provider });
    return null;
  }

  #createHomeAssistantVolumeControl(config) {
    if (!this.#haGateway) {
      this.#logger.warn?.('deviceFactory.noHaGateway');
      return null;
    }
    if (typeof config.entity !== 'string' || !config.entity.startsWith('media_player.')) {
      this.#logger.warn?.('deviceFactory.volumeWithoutMediaPlayer', { entity: config.entity ?? null });
      return null;
    }
    return this.#factories.homeAssistantVolume?.({ entity: config.entity }, {
      gateway: this.#haGateway, logger: this.#logger,
    }) ?? null;
  }

  /** The Android kiosk app's token for one device; see resolveDaysideAndroidToken. */
  #daysideAndroidToken(deviceId, config, block = 'content_control') {
    return resolveDaysideAndroidToken({
      configService: this.#configService, deviceId, config, block, logger: this.#logger,
    });
  }

  #createDaysideAndroidVolumeControl(deviceId, source) {
    const config = source.volume;
    if (!this.#httpClient) {
      this.#logger.warn?.('deviceFactory.noHttpClient');
      return null;
    }
    const content = source.content_control;
    if (content?.provider !== 'dayside-android') {
      this.#logger.warn?.('deviceFactory.volumeWithoutDaysideAndroidContent', {
        contentProvider: content?.provider ?? null,
      });
      return null;
    }
    return this.#factories.daysideAndroidVolume?.({
      host: config.host || content.host,
      port: config.port || content.port,
      token: this.#daysideAndroidToken(deviceId, {
        token: config.token,
        auth_ref: config.auth_ref || content.auth_ref,
      }, 'volume'),
      stream: config.stream,
    }, { httpClient: this.#httpClient, logger: this.#logger }) ?? null;
  }

  #createContentControl(deviceId, config) {
    if (config.provider === 'dayside-android') {
      if (!this.#httpClient) {
        this.#logger.warn?.('deviceFactory.noHttpClient');
        return null;
      }
      // ADB here serves the host-side camera probe and the reboot fallback.
      // The app restarts itself through its own control API.
      const adbAdapter = config.fallback?.provider === 'adb'
        ? this.#factories.adb?.({
          host: config.fallback.host,
          port: config.fallback.port,
        }, { logger: this.#logger }) ?? null
        : null;
      return this.#factories.daysideAndroid?.({
        host: config.host,
        port: config.port,
        token: this.#daysideAndroidToken(deviceId, config),
        daysideHost: this.#daysideHost,
      }, { httpClient: this.#httpClient, logger: this.#logger, adbAdapter }) ?? null;
    }

    if (config.provider === 'websocket') {
      if (!this.#wsBus) {
        this.#logger.warn?.('deviceFactory.noWsBus');
        return null;
      }
      return this.#factories.websocket?.({
        topic: config.topic,
        deviceId,
        daysideHost: this.#daysideHost,
      }, { wsBus: this.#wsBus, logger: this.#logger }) ?? null;
    }

    if (config.provider === 'phone-inbox') {
      // The phone app: commands wait in an inbox its long-poll collects (PhoneInboxService).
      return this.#factories.phoneInbox?.({ deviceId }, { logger: this.#logger }) ?? null;
    }

    this.#logger.warn?.('deviceFactory.unsupportedContentProvider', { provider: config.provider });
    return null;
  }
}

export default ConfigDeviceBlueprintFactory;
