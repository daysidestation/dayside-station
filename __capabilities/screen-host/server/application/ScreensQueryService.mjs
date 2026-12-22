import { SCREEN_APP_IDS } from '../../portable/appIds.mjs';
import { builtInScreen } from './builtInScreens.mjs';

/**
 * Application queries for screen summaries and expanded screen configuration.
 */
export class ScreensQueryService {
  /** @type {import('./ports/IScreensRepository.mjs').IScreensRepository} */
  #repository;
  #logger;
  #expandScreensaverPreset;
  #commandTopicFor;

  /**
   * @param {(deviceId: string) => string|null} [commandTopicFor] the topic a device is configured to hear commands on
   *   besides screen:<id> / homeline:<id> (its own content_control topic), or null; served to the screen as
   *   `websocket.commandTopics` so its receiver subscribes to exactly the topics it needs.
   */
  constructor({ screensRepository, logger = console, expandScreensaverPreset = null, commandTopicFor = null } = {}) {
    if (!screensRepository) {
      throw new Error('ScreensQueryService requires screensRepository');
    }
    this.#repository = screensRepository;
    this.#logger = logger;
    this.#expandScreensaverPreset = expandScreensaverPreset;
    this.#commandTopicFor = commandTopicFor;
  }

  roomView({ stationId, householdId, appId }, screen) {
    if (!screen || screen.id !== stationId || screen.householdId !== householdId
        || screen.appId !== appId || !(SCREEN_APP_IDS.includes(appId)
          || (screen.activity === true && ['piano', 'fitness'].includes(appId)))) return null;
    return { stationId, householdId, appId };
  }

  async listScreens() {
    const { entries, unreadable, directoryMissing } =
      await this.#repository.listScreenDocuments();
    if (directoryMissing) {
      this.#logger.debug?.('screens.list.empty', { reason: 'directory not found' });
      return { screens: [] };
    }

    const usable = (value) => Number.isFinite(value) && value > 0;
    const screens = entries.map(({ id, document }) => {
      const resolution = usable(document?.resolution?.width)
        && usable(document?.resolution?.height)
        ? {
            width: document.resolution.width,
            height: document.resolution.height,
          }
        : null;
      return {
        id,
        name: document?.name || document?.screen || id,
        resolution,
      };
    });
    this.#logger.debug?.('screens.list.success', { count: screens.length, unreadable });
    return { screens };
  }

  async getScreen(screenId) {
    let config;
    try {
      config = await this.#repository.findScreenById(screenId);
    } catch (error) {
      this.#logger.error?.('screens.get.error', { screenId, error: error.message });
      throw error;
    }

    // `null` is the repository's explicit not-found result. An existing but
    // empty/scalar YAML document is an invalid config, not a missing file.
    if (config === null) {
      // No household file: a built-in screen (adhoc), or not found.
      const builtIn = builtInScreen(screenId);
      if (builtIn) {
        this.#logger.debug?.('screens.get.built-in', { screenId });
        return { outcome: 'found', screen: builtIn };
      }
      this.#logger.debug?.('screens.get.notfound', { screenId });
      return { outcome: 'not-found' };
    }
    if (!config?.screen) {
      this.#logger.warn?.('screens.get.invalid', {
        screenId,
        reason: 'missing screen field',
      });
      return { outcome: 'invalid-config' };
    }

    if (config.screensaver?.preset) {
      await this.#expandScreensaverPreset?.(config, screenId);
    }

    this.#logger.debug?.('screens.get.success', { screenId });
    return { outcome: 'found', screen: this.#withCommandTopics(config, screenId) };
  }

  /** A copy of the screen naming its device's own command topic, when it has one (the stored document is not touched). */
  #withCommandTopics(config, screenId) {
    const device = config.websocket?.guardrails?.device;
    if (!this.#commandTopicFor || typeof device !== 'string' || !device) return config;
    let topic = null;
    try {
      topic = this.#commandTopicFor(device);
    } catch (error) {
      this.#logger.warn?.('screens.get.command-topic-failed', { screenId, error: error?.message });
    }
    if (typeof topic !== 'string' || !topic) return config;
    return { ...config, websocket: { ...config.websocket, commandTopics: [topic] } };
  }
}

export default ScreensQueryService;
