import { ValidationError } from '#domains/core/errors/index.mjs';

const ACTIONS = new Set(['toggle', 'next', 'volume_up', 'volume_down', 'volume_stop']);

/** Validated configuration for one MQTT controller attached to a hub speaker. */
export class HubControls {
  constructor({ mqttTopic, defaultContent, actions, step = 2, repeatMs = 250, timeoutMs = 2000 } = {}) {
    if (typeof mqttTopic !== 'string' || !mqttTopic.trim()) {
      throw new ValidationError('controls.mqtt_topic must be a non-empty string', { code: 'INVALID_HUB_CONTROLS' });
    }
    if (typeof defaultContent !== 'string' || !defaultContent.trim()) {
      throw new ValidationError('controls.default_content must be a non-empty content reference', { code: 'INVALID_HUB_CONTROLS' });
    }
    if (!actions || typeof actions !== 'object' || Array.isArray(actions) || Object.keys(actions).length === 0) {
      throw new ValidationError('controls.actions must map MQTT actions to hub controls', { code: 'INVALID_HUB_CONTROLS' });
    }
    for (const [source, action] of Object.entries(actions)) {
      if (!source.trim() || !ACTIONS.has(action)) {
        throw new ValidationError(`controls.actions has an invalid mapping for ${source}`, { code: 'INVALID_HUB_CONTROLS' });
      }
    }
    for (const [key, value] of Object.entries({ step, repeat_ms: repeatMs, timeout_ms: timeoutMs })) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        throw new ValidationError(`controls.volume.${key} must be a positive number`, { code: 'INVALID_HUB_CONTROLS' });
      }
    }
    this.mqttTopic = mqttTopic;
    this.defaultContent = defaultContent;
    this.actions = Object.freeze({ ...actions });
    this.step = step;
    this.repeatMs = repeatMs;
    this.timeoutMs = timeoutMs;
    Object.freeze(this);
  }

  static parse(raw) {
    if (raw === undefined || raw === null) return null;
    return new HubControls({
      mqttTopic: raw.mqtt_topic,
      defaultContent: raw.default_content,
      actions: raw.actions,
      step: raw.volume?.step ?? 2,
      repeatMs: raw.volume?.repeat_ms ?? 250,
      timeoutMs: raw.volume?.timeout_ms ?? 2000,
    });
  }
}
