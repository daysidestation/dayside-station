import { Satellite } from "../../domain/Satellite.mjs";

export class YamlSatelliteRegistry {
  #configService;
  #logger;
  #householdId;
  #byToken = new Map();
  #all = [];

  constructor({ configService, logger = console, householdId = null }) {
    if (!configService) throw new Error('YamlSatelliteRegistry: configService is required');
    this.#configService = configService;
    this.#logger = logger;
    this.#householdId = householdId;
  }

  get householdId() { return this.#householdId ?? this.#configService.getDefaultHouseholdId?.(); }

  async load() {
    const yaml = this.#configService.reloadHouseholdAppConfig?.(this.#householdId, 'concierge');
    const entries = Array.isArray(yaml?.satellites) ? yaml.satellites : [];
    this.#byToken.clear();
    this.#all = [];

    for (const entry of entries) {
      // `enabled: false` is a deliberate off switch; a missing token is not.
      if (entry.enabled === false) {
        this.#logger.info?.('concierge.satellite.disabled', { id: entry.id });
        continue;
      }

      // An in-process satellite (the car) is reached only from inside the backend:
      // it has no token, so no HTTP caller can ever act as it.
      const inProcess = entry.in_process === true;
      const tokenRef = entry.token_ref ?? '';
      const token = inProcess ? null : this.#resolveTokenRef(tokenRef);
      if (!token && !inProcess) {
        this.#logger.warn?.('concierge.satellite.missing_token', { id: entry.id, token_ref: tokenRef });
        continue;
      }

      try {
        const satellite = new Satellite({
          id: entry.id,
          mediaPlayerEntity: entry.media_player_entity,
          area: entry.area ?? null,
          allowedSkills: entry.allowed_skills ?? [],
          defaultVolume: entry.default_volume ?? null,
          defaultMediaClass: entry.default_media_class ?? null,
          scopes_allowed: entry.scopes_allowed ?? [],
          scopes_denied: entry.scopes_denied ?? [],
          media_policy: entry.media_policy ?? null,
        });
        if (token) this.#byToken.set(token, satellite);
        this.#all.push(satellite);
      } catch (err) {
        this.#logger.warn?.('concierge.satellite.invalid', { id: entry.id, error: err.message });
      }
    }

    this.#logger.info?.('concierge.satellite.config_reload', { count: this.#all.length });
  }

  #resolveTokenRef(ref) {
    if (typeof ref !== 'string' || !ref.startsWith('ENV:')) return null;
    const key = ref.slice(4);
    // ENV: prefix means an environment variable. Check process.env first so
    // operators can rotate tokens without editing data/system/secrets.yml,
    // then fall back to the secrets store for compatibility.
    return process.env[key] ?? this.#configService.getSecret?.(key) ?? null;
  }

  async findByToken(token) {
    if (!token) return null;
    return this.#byToken.get(token) ?? null;
  }

  /** A satellite by id, token or not (the in-process ones are found only this way). */
  async findById(id) {
    if (!id) return null;
    return this.#all.find((satellite) => satellite.id === id) ?? null;
  }

  async list() {
    return [...this.#all];
  }
}

export default YamlSatelliteRegistry;
