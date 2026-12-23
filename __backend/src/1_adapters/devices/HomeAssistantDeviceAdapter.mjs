/**
 * HomeAssistantDeviceAdapter - Device control via Home Assistant scripts
 *
 * A display with `provider: terminal` gets its command from the terminal it is
 * wired to instead of a script; Home Assistant still says whether it is on.
 *
 * Implements IDeviceControl port using Home Assistant scripts for power control.
 * Supports multiple displays per device with configurable on/off scripts.
 * Volume is not here: a TV's level is a `volume:` block with
 * `provider: homeassistant` (HomeAssistantVolumeAdapter).
 *
 * @module adapters/devices
 */

import { InfrastructureError } from '#system/utils/errors/index.mjs';

/**
 * @typedef {Object} DisplayConfig
 * @property {string} provider - 'homeassistant', or 'terminal' (command goes to the device itself)
 * @property {string} on_script - Script entity to turn on display
 * @property {string} off_script - Script entity to turn off display
 * @property {string} [blocked_by] - terminal only: refuse power-on unless this entity is 'off'
 * @property {number} [settle_ms] - terminal only: wait before trusting the state sensor after a command
 */

import { IDeviceControl } from '#apps/devices/ports/IDeviceControl.mjs';

export class HomeAssistantDeviceAdapter extends IDeviceControl {
  #gateway;
  #terminal;
  #displays;
  #logger;
  #waitOptions;
  #powerOnWaitOptions;
  #scriptRunTimeoutMs;
  #metrics;

  /**
   * @param {Object} config
   * @param {Object.<string, DisplayConfig>} config.displays - Display configurations keyed by display ID
   * @param {Object} deps
   * @param {Object} deps.gateway - IHomeAutomationGateway implementation
   * @param {Object} [deps.logger]
   */
  constructor(config, deps = {}) {
    super();
    if (!deps.gateway) {
      throw new InfrastructureError('HomeAssistantDeviceAdapter requires gateway', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'gateway'
      });
    }

    this.#gateway = deps.gateway;
    this.#terminal = deps.terminal ?? null; // (power) => Promise<{ ok, error? }>
    this.#displays = config.displays || {};
    this.#logger = deps.logger || console;
    this.#waitOptions = {
      timeoutMs: config.waitOptions?.timeoutMs ?? 30000,
      pollIntervalMs: config.waitOptions?.pollIntervalMs ?? 2000
    };
    this.#powerOnWaitOptions = {
      timeoutMs: config.powerOnWaitOptions?.timeoutMs ?? 8000,
      pollIntervalMs: config.powerOnWaitOptions?.pollIntervalMs ?? 1500
    };
    // How long a still-running on-script may take before a retry re-calls it.
    this.#scriptRunTimeoutMs = config.powerOnWaitOptions?.scriptRunTimeoutMs ?? 90000;

    this.#metrics = {
      startedAt: Date.now(),
      operations: { on: 0, off: 0 }
    };
  }

  // =============================================================================
  // IDeviceControl Implementation
  // =============================================================================

  /**
   * Power on displays
   * @param {string} [displayId] - Specific display, or all if not specified
   * @returns {Promise<Object>}
   */
  async powerOn(displayId) {
    const startTime = Date.now();

    if (displayId) {
      const display = this.#displays[displayId];
      if (!display) {
        return { ok: false, error: `Display '${displayId}' not found` };
      }
      return this.#powerOnDisplay(displayId, display, startTime);
    }

    // Power on all displays
    const results = await Promise.all(
      Object.entries(this.#displays).map(([id, config]) =>
        this.#powerOnDisplay(id, config, startTime)
      )
    );

    const allOk = results.every(r => r.ok);
    const anyVerified = results.some(r => r.verified === true);
    const anyVerifyFailed = results.some(r => r.verifyFailed === true);
    const allUnverifiedSkipped = !anyVerified &&
      results.every(r => r.verified === true || r.verifySkipped === 'no_state_sensor');
    this.#metrics.operations.on++;

    return {
      ok: allOk,
      displays: results,
      verified: anyVerified,
      verifyFailed: anyVerifyFailed,
      ...(allUnverifiedSkipped && { verifySkipped: 'no_state_sensor' }),
      attempts: Math.max(...results.map(r => r.attempts || 0)),
      elapsedMs: Date.now() - startTime
    };
  }

  /**
   * Power off displays
   * @param {string} [displayId] - Specific display, or all if not specified
   * @returns {Promise<Object>}
   */
  async powerOff(displayId) {
    const startTime = Date.now();

    if (displayId) {
      const display = this.#displays[displayId];
      if (!display) {
        return { ok: false, error: `Display '${displayId}' not found` };
      }
      return this.#powerOffDisplay(displayId, display, startTime);
    }

    // Power off all displays
    const results = await Promise.all(
      Object.entries(this.#displays).map(([id, config]) =>
        this.#powerOffDisplay(id, config, startTime)
      )
    );

    const allOk = results.every(r => r.ok);
    this.#metrics.operations.off++;

    return {
      ok: allOk,
      displays: results,
      elapsedMs: Date.now() - startTime
    };
  }

  /**
   * Get state of all displays
   * @returns {Promise<Object>}
   */
  async getState() {
    const displayStates = {};

    for (const [displayId, config] of Object.entries(this.#displays)) {
      if (config.state_sensor) {
        const state = await this.#gateway.getState(config.state_sensor);
        displayStates[displayId] = state?.state || 'unknown';
      } else {
        displayStates[displayId] = 'unknown';
      }
    }

    return {
      state: Object.values(displayStates).includes('on') ? 'on' : 'off',
      displays: displayStates
    };
  }

  /**
   * Get list of display IDs
   * @returns {string[]}
   */
  getDisplayIds() {
    return Object.keys(this.#displays);
  }

  // =============================================================================
  // Private Methods
  // =============================================================================

  /** Send one power command, by the display's own route. @private */
  async #command(config, power) {
    if (config.provider !== 'terminal') {
      return this.#gateway.runScript(power === 'on' ? config.on_script : config.off_script);
    }
    if (!this.#terminal) return { ok: false, error: 'No event bus for this terminal' };
    if (power === 'on' && config.blocked_by) {
      const block = await this.#gateway.getState(config.blocked_by);
      if (block?.state !== 'off') {
        this.#logger.warn?.('device.ha.powerOn.blocked', { by: config.blocked_by, state: block?.state ?? null });
        return { ok: false, error: `Blocked by ${config.blocked_by}` };
      }
    }
    const result = await this.#terminal(power);
    if (result.ok && power === 'on' && config.settle_ms) {
      await new Promise((r) => setTimeout(r, config.settle_ms));
    }
    return result;
  }

  /**
   * Power on a single display
   * @private
   */
  async #powerOnDisplay(displayId, config, startTime) {
    const maxAttempts = config.powerOnRetries ?? 2;
    const sensor = config.state_sensor;

    this.#logger.info?.('device.ha.powerOn', { displayId, script: config.on_script, sensor, maxAttempts });

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const scriptResult = await this.#command(config, 'on');

      if (!scriptResult.ok) {
        return {
          ok: false,
          displayId,
          action: 'on',
          error: scriptResult.error,
          elapsedMs: Date.now() - startTime
        };
      }

      // If no state sensor configured, trust the script result (legacy behavior)
      if (!sensor) {
        this.#logger.info?.('device.ha.powerOn.noSensor', { displayId, attempt });
        return {
          ok: true,
          displayId,
          action: 'on',
          verified: false,
          verifySkipped: 'no_state_sensor',
          elapsedMs: Date.now() - startTime
        };
      }

      // Poll state sensor to verify display actually turned on
      const waitResult = await this.#gateway.waitForState(sensor, 'on', {
        timeoutMs: this.#powerOnWaitOptions.timeoutMs,
        pollIntervalMs: this.#powerOnWaitOptions.pollIntervalMs
      });

      if (waitResult.reached) {
        return this.#confirmLit(displayId, config, attempt, startTime, {});
      }

      // State not reached — but the script may still be working through its
      // own recovery (IR retries, plug restore). Re-calling it now interrupts
      // that recovery (a `mode: restart` script starts over; on 2026-12-08 the
      // re-calls power-cycled the office TV twice and it never woke). Let the
      // script finish, then judge by the sensor.
      const settled = await this.#awaitScriptFinish(config.on_script, sensor, displayId, attempt);
      if (settled?.state === 'on') {
        return this.#confirmLit(displayId, config, attempt, startTime, { afterScript: true });
      }

      // State not reached — log and retry (unless last attempt)
      this.#logger.warn?.('device.ha.powerOn.verifyFailed', {
        displayId, attempt, maxAttempts,
        sensorState: waitResult.finalState,
        elapsedMs: Date.now() - startTime
      });
    }

    // All attempts exhausted — display did not turn on
    this.#logger.error?.('device.ha.powerOn.allAttemptsFailed', {
      reason: 'state-sensor-never-reported-on',
      displayId, maxAttempts, elapsedMs: Date.now() - startTime
    });

    return {
      ok: false,
      displayId,
      action: 'on',
      verified: false,
      verifyFailed: true,
      attempts: maxAttempts,
      elapsedMs: Date.now() - startTime,
      error: 'Display did not respond after power-on verification'
    };
  }

  /**
   * The state sensor said "on". With a `lit_check`, make sure the panel is
   * really lit before calling it verified.
   *
   * WHY: a power-threshold sensor reads "on" for any draw over its line, and a
   * TV can sit above that line with a dark panel. On 2026-12-16 the living-room
   * TV sat at ~33 W (threshold 30 W) for six minutes with nothing on screen and
   * its own network integration unavailable; a lit panel draws ~75 W. The
   * on-script skips its wake steps once that sensor reads "on", so re-running
   * it changes nothing. A `rewake` sequence (configured, e.g. the streamer's
   * sleep -> wake, which re-sends the HDMI-CEC wake) is the second chance.
   *
   * lit_check (all optional except one of power_sensor / on_entity):
   *   power_sensor, on_watts       lit when the sensor's watts >= on_watts
   *   on_entity, on_entity_states  lit when the entity is in one of the states (default ['on'])
   *   timeoutMs, pollIntervalMs    how long to wait for "lit" (default 25000 / 2000)
   *   rewake                       steps: { service: 'domain.service', entity_id, data? } | { delay_ms }
   *   rewake_timeoutMs             how long to wait for "lit" after the rewake (default timeoutMs)
   * @private
   */
  async #confirmLit(displayId, config, attempt, startTime, extra) {
    const verified = (more = {}) => {
      this.#logger.info?.('device.ha.powerOn.verified', {
        displayId, attempt, ...extra, ...more, elapsedMs: Date.now() - startTime
      });
      return { ok: true, displayId, action: 'on', verified: true, attempt, ...more, elapsedMs: Date.now() - startTime };
    };
    const check = config.lit_check;
    if (!check || (!check.power_sensor && !check.on_entity)) return verified();

    const timeoutMs = check.timeoutMs ?? 25000;
    const pollIntervalMs = check.pollIntervalMs ?? 2000;
    let seen = await this.#waitLit(check, timeoutMs, pollIntervalMs);
    if (seen.lit) return verified({ lit: true, watts: seen.watts });

    const steps = Array.isArray(check.rewake) ? check.rewake : [];
    this.#logger.warn?.('device.ha.powerOn.unlit', {
      displayId, attempt, watts: seen.watts, onWatts: check.on_watts ?? null,
      entityState: seen.entityState, rewake: steps.length > 0, elapsedMs: Date.now() - startTime
    });

    if (steps.length > 0) {
      const ran = await this.#runRewake(displayId, steps);
      if (ran) {
        seen = await this.#waitLit(check, check.rewake_timeoutMs ?? timeoutMs, pollIntervalMs);
        if (seen.lit) return verified({ lit: true, rewoke: true, watts: seen.watts });
      }
    }

    this.#logger.error?.('device.ha.powerOn.unverified', {
      reason: 'drew-power-but-never-lit',
      displayId, attempt, watts: seen.watts, onWatts: check.on_watts ?? null,
      entityState: seen.entityState, rewoke: steps.length > 0, elapsedMs: Date.now() - startTime
    });
    return {
      ok: false,
      displayId,
      action: 'on',
      verified: false,
      verifyFailed: true,
      lit: false,
      watts: seen.watts,
      attempts: attempt,
      elapsedMs: Date.now() - startTime,
      error: 'Display drew power but never lit'
    };
  }

  /** Poll the lit signals until one says lit or the window closes. @private */
  async #waitLit(check, timeoutMs, pollIntervalMs) {
    const t0 = Date.now();
    let seen = await this.#readLit(check);
    while (!seen.lit && Date.now() - t0 < timeoutMs) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
      seen = await this.#readLit(check);
    }
    return seen;
  }

  /** @private */
  async #readLit(check) {
    let watts = null;
    let entityState = null;
    if (check.power_sensor) {
      const s = await this.#gateway.getState?.(check.power_sensor);
      const n = Number.parseFloat(s?.state);
      watts = Number.isFinite(n) ? n : null;
    }
    if (check.on_entity) {
      entityState = (await this.#gateway.getState?.(check.on_entity))?.state ?? null;
    }
    const onStates = check.on_entity_states ?? ['on'];
    const wattsLit = watts !== null && check.on_watts != null && watts >= check.on_watts;
    const entityLit = entityState !== null && onStates.includes(entityState);
    return { lit: wattsLit || entityLit, watts, entityState };
  }

  /** Run the configured rewake steps. Returns false if a step failed. @private */
  async #runRewake(displayId, steps) {
    this.#logger.info?.('device.ha.powerOn.rewake', { displayId, steps: steps.length });
    for (const step of steps) {
      if (step?.delay_ms != null) {
        await new Promise((r) => setTimeout(r, step.delay_ms));
        continue;
      }
      const [domain, service] = String(step?.service || '').split('.');
      if (!domain || !service) {
        this.#logger.error?.('device.ha.powerOn.rewakeFailed', { displayId, reason: 'bad-step', step });
        return false;
      }
      const data = { ...(step.data || {}), ...(step.entity_id && { entity_id: step.entity_id }) };
      const res = await this.#gateway.callService(domain, service, data);
      if (res && res.ok === false) {
        this.#logger.error?.('device.ha.powerOn.rewakeFailed', { displayId, service: step.service, error: res.error });
        return false;
      }
    }
    return true;
  }

  /**
   * If the on-script is still running, wait for it to finish (bounded), then
   * read the state sensor once. Returns null when the script was not running
   * or its state could not be read — the caller then retries as before.
   * @private
   */
  async #awaitScriptFinish(scriptId, sensor, displayId, attempt) {
    if (typeof scriptId !== 'string' || !scriptId) return null;
    const entityId = scriptId.startsWith('script.') ? scriptId : `script.${scriptId}`;
    const script = await this.#gateway.getState?.(entityId);
    if (script?.state !== 'on') return null;

    this.#logger.info?.('device.ha.powerOn.awaitingScript', { displayId, attempt, script: entityId });
    const finished = await this.#gateway.waitForState(entityId, 'off', {
      timeoutMs: this.#scriptRunTimeoutMs,
      pollIntervalMs: this.#powerOnWaitOptions.pollIntervalMs
    });
    if (!finished.reached) {
      this.#logger.warn?.('device.ha.powerOn.scriptStillRunning', {
        displayId, attempt, script: entityId, elapsedMs: finished.elapsedMs
      });
    }
    return this.#gateway.getState?.(sensor) ?? null;
  }

  /**
   * Power off a single display
   * @private
   */
  async #powerOffDisplay(displayId, config, startTime) {
    this.#logger.info?.('device.ha.powerOff', { displayId, script: config.off_script });

    const result = await this.#command(config, 'off');

    return {
      ok: result.ok,
      displayId,
      action: 'off',
      elapsedMs: Date.now() - startTime,
      error: result.error
    };
  }
}

export default HomeAssistantDeviceAdapter;
