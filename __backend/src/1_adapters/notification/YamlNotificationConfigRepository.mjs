import { isRecord } from '#system/utils/canonicalJson.mjs';
import { INotificationConfigRepository } from '#apps/notification/ports/INotificationConfigRepository.mjs';

/** Owns notification config addressing, YAML persistence, and cache refresh. */
export class YamlNotificationConfigRepository extends INotificationConfigRepository {
  #configService;
  #configFiles;

  constructor({ configService, configFiles }) {
    super();
    this.#configService = configService;
    this.#configFiles = configFiles;
  }

  load() {
    return this.#configService.reloadHouseholdAppConfig?.(null, 'notifications') || {};
  }

  save(config) {
    const location = this.#configService.getHouseholdAppConfigPath(null, 'notifications');
    // Read the original document. Saving the expanded runtime projection
    // would inline references and discard settings this form does not own.
    const current = this.#configFiles.readYaml(location, {});
    const referenced = value => isRecord(value) && Object.hasOwn(value, '$ref');
    const blocked = key => {
      if (!Object.hasOwn(current, key)) return false;
      const section = current[key];
      return !isRecord(section) || referenced(section)
        || Object.keys(config[key] ?? {}).some(field => referenced(section[field]));
    };
    if (!isRecord(current) || referenced(current) || blocked('quiet_hours') || blocked('cooldowns')) {
      throw new Error('Review the notification settings or their references in the YAML editor before saving.');
    }
    this.#configFiles.writeYaml(location, {
      ...current,
      quiet_hours: { ...current.quiet_hours, ...config.quiet_hours },
      cooldowns: { ...current.cooldowns, ...config.cooldowns },
    });
    this.#configService.reloadHouseholdAppConfig?.(null, 'notifications');
  }
}
