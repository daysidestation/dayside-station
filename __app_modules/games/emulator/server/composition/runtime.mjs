import { randomUUID, randomBytes, createHash, createHmac } from 'node:crypto';
import { FilesystemEmulatorCheckpointRepository } from '../adapters/FilesystemEmulatorCheckpointRepository.mjs';
import { SendGame } from '../application/SendGame.mjs';
import { EmulatorCheckpointService, savesHere } from '../application/EmulatorCheckpointService.mjs';
import path from 'node:path';
import { loadEmulatorConfig } from "../application/loadEmulatorConfig.mjs";
import { FilesystemEmulatorConfigRepository } from "../adapters/FilesystemEmulatorConfigRepository.mjs";
import { createDisplayNames } from "../application/displayNames.mjs";
import { ListStartablePlayers } from "../application/ListStartablePlayers.mjs";
import { EmulatorResourceService } from "../application/EmulatorResourceService.mjs";
import { FilesystemEmulatorAssetRepository } from "../adapters/FilesystemEmulatorAssetRepository.mjs";
import { FilesystemEmulatorSaveRepository } from "../adapters/FilesystemEmulatorSaveRepository.mjs";
import { EmulatorLibraryService } from "../application/EmulatorLibraryService.mjs";
import { buildCatalog, resolveGameRules } from "../application/EmulatorCatalog.mjs";
import { createEmulatorRouter } from "../api/emulator.mjs";
import { EmulatorEffectService } from "../application/EmulatorEffectService.mjs";
import { FilesystemEmulatorEffectStateRepository } from "../adapters/FilesystemEmulatorEffectStateRepository.mjs";
import { EmulatorAccessPolicy, createPlayerVerification } from "../application/EmulatorAccessPolicy.mjs";
import { createSentGames } from "../application/sentGames.mjs";
import { createRomTickets } from "../application/romTickets.mjs";
import { FilesystemEmulatorVerifiedPlayersRepository } from "../adapters/FilesystemEmulatorVerifiedPlayersRepository.mjs";
import { FilesystemEmulatorSentGamesRepository } from "../adapters/FilesystemEmulatorSentGamesRepository.mjs";

// The house fingerprint reader's matched scans (identityRelay rebroadcasts them).
const IDENTITY_TOPIC = 'fitness.identity.detected';

/**
 * A reader of the emulator's settings.yml (as written, not resolved), for
 * other modules that only need to know a switch, e.g. the economy Admin's
 * rollout checklist reading `paidPlay`. Reads the file on every call.
 */
export function emulatorSettingsReader({ configService }) {
  const configRepository = new FilesystemEmulatorConfigRepository({ emulationDir: path.join(configService.getMediaDir(), 'emulation') });
  return () => configRepository.readSettingsConfig();
}

/** How long a reading of the manifests is used: one listing asks about every game in it. */
const LINKS_HELD_MS = 5000;

/**
 * A reader of which catalog games the web library also has, for the content catalog. Like
 * `emulatorSettingsReader` it reads the files when called, so an edited manifest needs no restart; one reading
 * serves the calls of the next few seconds. What is wrong in a manifest is logged by the runtime's own reads
 * (`createEmulatorRuntime`), a file that is not valid YAML included, so it is not logged here a second time.
 * @returns {(catalogId: string) => null | {system: string, gameId: string, saveMode: string, savesHere: boolean, saveOwner: string|null}}
 */
export function emulatorLibraryLinks({ configService, logger }) {
  const emulationDir = path.join(configService.getMediaDir(), 'emulation');
  const configRepository = new FilesystemEmulatorConfigRepository({ emulationDir });
  let links = new Map();
  let readAt = -Infinity;
  const read = () => {
    // No sidecars: a memory map says nothing about the link.
    const { games, systems } = loadEmulatorConfig({ emulationDir, configRepository, readGameSidecar: () => null });
    return new Map(games.filter((game) => game.catalogId).map((game) => [game.catalogId, {
      system: game.system, gameId: game.id, saveMode: game.saveMode,
      savesHere: savesHere(game, systems[game.system]), saveOwner: game.saveOwner,
    }]));
  };
  return (catalogId) => {
    if (Date.now() - readAt >= LINKS_HELD_MS) {
      readAt = Date.now();
      try { links = read(); }
      catch (error) { logger?.warn?.('emulator.library_links.unreadable', { error: error.message }); }
    }
    return links.get(catalogId) ?? null;
  };
}

/**
 * Sending games to screens, for the device load. The console games of the catalog are the ones that can be sent.
 * @param {object} deps  as SendGame takes them, and `configService` to read the web library
 */
export function createGameSending({ configService, logger, ...deps }) {
  return new SendGame({ ...deps, catalogSource: 'retroarch', libraryLink: emulatorLibraryLinks({ configService, logger }), logger });
}

/**
 * @param {object} deps
 * @param {object} [deps.haGateway]     Home Assistant gateway for registry effects (lights, scenes).
 * @param {object} [deps.lightingHold]  { hold, release } — the fitness zone LED controller, so a
 *                                      game effect owns the garage strips while it is entered.
 * @param {string} [deps.ticketSecret]  stable secret for ROM tickets (the auth JWT secret);
 *                                      absent = a per-process one (tickets die on restart).
 * @param {(senderId: string, playerId: string) => boolean} deps.mayStartFor  whose saves a signed-in
 *                                      person may name besides their own (gamePlayers.mjs).
 * @param {(senderId: string|null, from: {atHome: boolean}) => string[]|null} deps.startableBy  everyone whose game that person may start;
 *                                      null when the members cannot be read.
 * @param {(memberId: string) => string} deps.personName
 * @param {(deviceId: string) => Promise<string|null>} deps.deviceName  the name somebody gave a screen, or null.
 * @param {(req: object) => boolean} deps.fromHome  whether a request certainly comes from the house.
 * @param {(req: object) => boolean} deps.isPairedScreen  whether the screen's own cookie proved which it is.
 * @param {(req: object, start: {contentId: string}) => Promise<void>} deps.startCheck  may this page open this game
 *                                      by hand now? Rejects with the refusal (LaunchService).
 * @param {(play: {deviceId: string, contentId: string}) => Promise<boolean>} deps.wasPlaying  was this game being
 *                                      played on that screen a moment ago (the arcade meter's record)?
 * @returns {{ router: import('express').Router, sentGames: ReturnType<typeof createSentGames> }}
 */
export function createEmulatorRuntime({configService,rootLogger,eventBus,haGateway = null,lightingHold = null,ticketSecret = null,mayStartFor,startableBy,personName,deviceName,fromHome,isPairedScreen,startCheck,wasPlaying}) {
    const emulationDir = path.join(configService.getMediaDir(), 'emulation');
    const engineDir = path.join(emulationDir, '_engine');
    const emuLogger = rootLogger.child({ module: 'emulator-api' });
    const configRepository = new FilesystemEmulatorConfigRepository({ emulationDir, logger: emuLogger });
    const loadConfig = () => loadEmulatorConfig({ emulationDir, configRepository, logger: emuLogger });
    const assetRepository = new FilesystemEmulatorAssetRepository({ emulationDir, engineDir, loadCatalog: loadConfig });
    const saveRepository = new FilesystemEmulatorSaveRepository({ emulationDir });
    const names = createDisplayNames({ personName, deviceName, logger: emuLogger });
    const checkpointService = new EmulatorCheckpointService({
      checkpointRepository: new FilesystemEmulatorCheckpointRepository({ emulationDir, logger: emuLogger }),
      assetRepository, saveRepository, loadConfig, makeId: randomUUID, names,
    });
    const emulatorResources = new EmulatorResourceService({
      assetRepository,
      saveRepository,
      loadConfig,
      resolveGameRules,
      // handheld.yml: emulator apps + settings a handheld sets itself up from.
      readHandheldConfig: () => configRepository.readHandheldConfig(),
      logger: emuLogger,
    });
    const emulatorLibrary = new EmulatorLibraryService({ loadConfig, buildCatalog, resolveGameRules, logger: emuLogger });
    // Household effects a game's memory state can enter/exit (effects.yml).
    const effectService = new EmulatorEffectService({
      readRegistry: () => configRepository.readEffectsConfig(),
      haGateway,
      lightingHold,
      logger: rootLogger.child({ module: 'emulator-effects' }),
      // Coalescing waits and max-duration exits; unref so they never hold the process.
      setTimer: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; },
      clearTimer: (t) => clearTimeout(t),
      // Entered effects survive a restart (a deploy mid-battle must not strand the lights).
      stateRepository: new FilesystemEmulatorEffectStateRepository({ emulationDir }),
    });
    effectService.resume();

    // Who may fetch ROMs, run effects and touch saves (EmulatorAccessPolicy).
    const accessLogger = rootLogger.child({ module: 'emulator-access' });
    const verification = createPlayerVerification({
      store: new FilesystemEmulatorVerifiedPlayersRepository({ emulationDir }),
      logger: accessLogger,
    });
    if (typeof eventBus?.subscribe === 'function') {
      eventBus.subscribe(IDENTITY_TOPIC, (payload) => {
        // An admin's unconfirmed first touch names them but grants nothing.
        if (payload?.matched === true && payload.userId && !payload.confirmRequired) {
          // `at` is when the finger was read; without one the scan proves nothing about now.
          const opened = verification.recordScan(payload.userId, payload.at ?? NaN);
          accessLogger.debug(opened ? 'emulator.access.player_verified' : 'emulator.access.detection_ignored', { user: payload.userId });
        }
      });
    } else {
      accessLogger.warn('emulator.access.no_identity_feed', {});
    }
    const sentGames = createSentGames({
      store: new FilesystemEmulatorSentGamesRepository({ emulationDir }),
      logger: accessLogger,
    });
    const access = new EmulatorAccessPolicy({
      verification,
      sentGames,
      mayStartFor,
      fromHome,
      isPairedScreen,
      effectScreens: () => effectService.allowedScreens(),
      identityScreens: () => loadConfig().settings?.identityScreens ?? [],
      logger: accessLogger,
    });
    let secret = ticketSecret;
    if (!secret) {
      accessLogger.warn('emulator.access.ticket_secret_missing', { effect: 'rom tickets end at restart' });
      secret = randomBytes(32);
    } else {
      // Derived, so the auth secret itself never signs anything but sessions.
      secret = createHash('sha256').update(`dayside-emulator-rom-tickets:${secret}`).digest();
    }
    const romTickets = createRomTickets({ sign: (text) => createHmac('sha256', secret).update(text).digest('base64url') });

    const router = createEmulatorRouter({
      access,
      startCheck,
      wasPlaying,
      romTickets,
      effectService,
      logger: emuLogger,
      emulatorResources,
      emulatorLibrary,
      checkpointService,
      personName: names.person,
      startablePlayers: new ListStartablePlayers({ loadConfig, checkpoints: checkpointService, startableBy, openOn: sentGames.openOn, names, logger: emuLogger }),
      // Broadcasts the bt.pair.request bus topic the garage fitness bridge
      // listens for (puts the box into controller-pairing mode without SSH).
      // eventBus is already constructed (above) and in scope here.
      publishBtPair: (payload) => eventBus.broadcast('bt.pair.request', { topic: 'bt.pair.request', ...payload }),
    });
    return { router, sentGames };
}
