import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { resolveDanceLightingConfig } from "./danceLightingConfig.mjs";

/**
 * DanceLightingController — drives the garage Hue strips for "Party Mode":
 * white lights off + colorloop base, rate-capped strobe accents, simple restore.
 * Reuses IHomeAutomationGateway. Leaves the zone-driven AmbientLedAdapter alone.
 */
export class DanceLightingController {
  #gateway;
  #loadFitnessConfig;
  #logger;
  #lastAccentAt = -Infinity;
  #lastBpmSentAt = -Infinity;
  #lastBpmValue = null;

  constructor({ gateway, loadFitnessConfig, logger } = {}) {
    if (!gateway) throw new InfrastructureError('DanceLightingController requires gateway', { code: 'MISSING_DEPENDENCY', dependency: 'gateway' });
    if (!loadFitnessConfig) throw new InfrastructureError('DanceLightingController requires loadFitnessConfig', { code: 'MISSING_DEPENDENCY', dependency: 'loadFitnessConfig' });
    this.#gateway = gateway;
    this.#loadFitnessConfig = loadFitnessConfig;
    this.#logger = logger || console;
  }

  #config(householdId) {
    return resolveDanceLightingConfig(this.#loadFitnessConfig(householdId));
  }

  /** The gateway reports failure as { ok: false, error } rather than throwing. */
  async #call(domain, service, data) {
    const result = await this.#gateway.callService(domain, service, data);
    if (result?.ok === false) throw new Error(result.error || 'HA service call failed');
    return result;
  }

  async start(householdId) {
    const cfg = this.#config(householdId);
    if (!cfg.enabled || (cfg.colorStrips.length === 0 && cfg.plugs.length === 0)) {
      return { ok: true, skipped: true, reason: 'lighting_not_configured' };
    }
    let flagFailed = false;
    if (cfg.partyModeFlag) {
      try {
        // Raise the HA party-mode flag BEFORE touching any lights so the
        // garage deactivation guards yield to the party.
        await this.#call('input_boolean', 'turn_on', { entity_id: cfg.partyModeFlag });
      } catch (error) {
        flagFailed = true;
        this.#logger.warn?.('fitness.dance.lighting.party_flag_on_failed', { entity: cfg.partyModeFlag, error: error.message });
      }
    }
    // Smart plugs (e.g. the disco light) turn on with the party. Fired in their
    // own try so a plug failure never blocks the Hue strips and vice versa.
    if (cfg.plugs.length) {
      try {
        await this.#call('switch', 'turn_on', { entity_id: cfg.plugs });
        this.#logger.info?.('fitness.dance.lighting.plugs_on', { plugs: cfg.plugs.length });
      } catch (error) {
        this.#logger.warn?.('fitness.dance.lighting.plugs_on_failed', { error: error.message });
      }
    }
    if (cfg.colorStrips.length === 0) {
      return { ok: true, started: true, plugsOnly: true };
    }
    try {
      // If the flag failed to raise, skip the white-lights turn_off so the
      // unguarded deactivation trigger can't fire; party proceeds with overheads on.
      if (cfg.whiteLights.length && !flagFailed) {
        await this.#call('light', 'turn_off', { entity_id: cfg.whiteLights });
      }
      await this.#call('light', 'turn_on', { entity_id: cfg.colorStrips, effect: cfg.baseEffect });
      this.#lastAccentAt = -Infinity;
      this.#logger.info?.('fitness.dance.lighting.start', { strips: cfg.colorStrips.length, effect: cfg.baseEffect });
      return { ok: true, started: true };
    } catch (error) {
      this.#logger.error?.('fitness.dance.lighting.start_failed', { error: error.message });
      return { ok: false, error: error.message };
    }
  }

  async accent(householdId, now = Date.now()) {
    const cfg = this.#config(householdId);
    if (!cfg.enabled || cfg.colorStrips.length === 0) {
      return { ok: true, skipped: true, reason: 'lighting_not_configured' };
    }
    if (now - this.#lastAccentAt < cfg.accent.minIntervalMs) {
      return { ok: true, skipped: true, reason: 'rate_limited' };
    }
    this.#lastAccentAt = now;
    try {
      const pop = cfg.accent.mode === 'flash'
        ? { entity_id: cfg.colorStrips, flash: 'short' }
        : { entity_id: cfg.colorStrips, effect: cfg.accent.mode };
      await this.#call('light', 'turn_on', pop);
      // Re-assert the base effect so colorloop resumes after the pop.
      await this.#call('light', 'turn_on', { entity_id: cfg.colorStrips, effect: cfg.baseEffect });
      return { ok: true, accented: true };
    } catch (error) {
      this.#logger.error?.('fitness.dance.lighting.accent_failed', { error: error.message });
      return { ok: false, error: error.message };
    }
  }

  /**
   * Mirror the music's live BPM into the configured HA input_number so
   * HA-side strobe scripts (which re-read it on every flip) follow the song
   * tempo. Storm guards: unchanged values are dropped, and sends are
   * rate-capped (bpmMinIntervalMs); value clamps to the entity's 10–200 range.
   */
  async setBpm(householdId, bpm, now = Date.now()) {
    const cfg = this.#config(householdId);
    if (!cfg.enabled || !cfg.bpmEntity) {
      return { ok: true, skipped: true, reason: 'bpm_entity_not_configured' };
    }
    const value = Math.round(Number(bpm));
    if (!Number.isFinite(value)) {
      return { ok: false, error: 'invalid_bpm' };
    }
    const clamped = Math.min(200, Math.max(10, value));
    if (clamped === this.#lastBpmValue) {
      return { ok: true, skipped: true, reason: 'unchanged' };
    }
    if (now - this.#lastBpmSentAt < cfg.bpmMinIntervalMs) {
      return { ok: true, skipped: true, reason: 'rate_limited' };
    }
    this.#lastBpmSentAt = now;
    this.#lastBpmValue = clamped;
    try {
      await this.#call('input_number', 'set_value', { entity_id: cfg.bpmEntity, value: clamped });
      this.#logger.info?.('fitness.dance.lighting.bpm_set', { entity: cfg.bpmEntity, bpm: clamped });
      return { ok: true, bpm: clamped };
    } catch (error) {
      // Allow the next attempt to resend the same value after a failure.
      this.#lastBpmValue = null;
      this.#logger.error?.('fitness.dance.lighting.bpm_set_failed', { error: error.message });
      return { ok: false, error: error.message };
    }
  }

  async stop(householdId) {
    const cfg = this.#config(householdId);
    // Every device gets its command even when an earlier one fails.
    const steps = [
      [cfg.whiteLights, 'light', 'turn_on'],
      [cfg.colorStrips, 'light', 'turn_off'],
      [cfg.plugs, 'switch', 'turn_off'],
    ];
    const failures = [];
    for (const [entities, domain, service] of steps) {
      if (!entities.length) continue;
      try {
        await this.#call(domain, service, { entity_id: entities });
      } catch (error) {
        failures.push(error.message);
      }
    }
    if (failures.length) {
      // The party flag stays raised so the garage guards keep yielding.
      this.#logger.error?.('fitness.dance.lighting.stop_failed', { error: failures[0], failed: failures.length });
      return { ok: false, error: failures[0] };
    }
    this.#logger.info?.('fitness.dance.lighting.stop', {});
    if (cfg.partyModeFlag) {
      try {
        // Clear the HA party-mode flag AFTER restoring lights; the 4h HA
        // auto-expire automation is the backstop if this fails.
        await this.#call('input_boolean', 'turn_off', { entity_id: cfg.partyModeFlag });
      } catch (error) {
        this.#logger.warn?.('fitness.dance.lighting.party_flag_off_failed', { entity: cfg.partyModeFlag, error: error.message });
      }
    }
    return { ok: true, stopped: true };
  }
}

export default DanceLightingController;
