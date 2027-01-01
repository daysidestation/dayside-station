/**
 * YAML persistence for play intents.
 *
 * Layout: `gaming/arcade-game-sessions/intents/{deviceId}.yml` — one standing intent
 * per device, overwritten by the next launch. Nothing is deleted; a superseded
 * or expired intent simply stops authorising anything, and remains readable as
 * a record of what was last attempted on that device.
 */
import path from 'path';
import { loadYamlForUpdate, saveYaml } from '#system/utils/FileIO.mjs';
import { preserveArcadeOriginal, readArcadeYaml } from './readArcadeYaml.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { IArcadeGameSessionIntentRepository } from "../../application/ports/IArcadeGameSessionIntentRepository.mjs";
import { ArcadeGameSessionIntent } from "../../domain/value-objects/ArcadeGameSessionIntent.mjs";

export class YamlArcadeGameSessionIntentDatastore extends IArcadeGameSessionIntentRepository {
  #configService; #logger;

  constructor({ configService, logger = console } = {}) {
    super();
    if (!configService) {
      throw new InfrastructureError('YamlArcadeGameSessionIntentDatastore requires configService', {
        code: 'MISSING_DEPENDENCY', dependency: 'configService',
      });
    }
    this.#configService = configService;
    this.#logger = logger;
  }

  #intentPath(deviceId, householdId) {
    return path.join(
      this.#configService.getHouseholdPath('gaming/arcade-game-sessions', householdId),
      'intents', String(deviceId),
    );
  }

  #read(deviceId, householdId) {
    const { file, value, found } = readArcadeYaml(this.#intentPath(deviceId, householdId),
      path => loadYamlForUpdate(path, row => row?.deviceId === deviceId));
    let intent = null;
    if (found) {
      try {
        const restored = ArcadeGameSessionIntent.fromSnapshot(value);
        if (restored.deviceId === deviceId) intent = restored;
      } catch { /* An unreadable intent cannot authorize play. */ }
      if (!intent) this.#logger.warn?.('arcade.intent.unreadable', { deviceId });
    }
    return { file, found, intent };
  }

  async record(intent, { householdId = null } = {}) {
    const existing = this.#read(intent.deviceId, householdId);
    if (existing.found && !existing.intent) preserveArcadeOriginal(existing.file);
    saveYaml(existing.file, intent.toSnapshot(), { noRefs: true });
    return intent;
  }

  async findForDevice(deviceId, { householdId = null } = {}) {
    return this.#read(deviceId, householdId).intent;
  }
}

export default YamlArcadeGameSessionIntentDatastore;
