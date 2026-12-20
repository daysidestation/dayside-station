/** Applies configured MQTT dial actions to their owning playback hub speaker. */
export class HubDialController {
  #configRepository;
  #gateway;
  #sendHubCommand;
  #logger;
  #timers;
  #active = new Map();
  #queues = new Map();

  constructor({ configRepository, gateway, sendHubCommand, logger = console, timers = globalThis } = {}) {
    if (!configRepository?.getConfig || !gateway?.getStatus || !gateway?.playback || !sendHubCommand?.execute) {
      throw new TypeError('HubDialController requires configRepository, gateway, and sendHubCommand');
    }
    this.#configRepository = configRepository;
    this.#gateway = gateway;
    this.#sendHubCommand = sendHubCommand;
    this.#logger = logger;
    this.#timers = timers;
  }

  async handleAction(topic, sourceAction) {
    const config = await this.#configRepository.getConfig();
    const device = config.devices.find(item => item.controls?.mqttTopic === topic);
    if (!device) return false;
    const controls = device.controls;
    const action = controls.actions[sourceAction];
    if (!action) return false;
    const key = device.color.value;
    if (action === 'volume_stop') {
      this.#stopVolume(key);
      return true;
    }
    if (action === 'volume_up' || action === 'volume_down') {
      await this.#adjustVolume(device, action);
      this.#startRepeat(device, action);
      return true;
    }
    this.#stopVolume(key);
    await this.#serialize(key, async () => {
      if (action === 'next') {
        const result = await this.#gateway.playback(device.position.value, 'next');
        this.#logger.info?.('playback-hub.dial.next', { speaker: key, ok: result.ok, reason: result.reason });
        return;
      }
      const slots = await this.#gateway.getStatus();
      const status = slots.find(slot => (slot.position ?? slot.slot) === device.position.value);
      if (!status) throw new Error(`Playback hub speaker ${key} is missing from live status`);
      const paused = status.paused === true;
      const playback = status.playing === true || status.now_playing !== null && status.now_playing !== undefined;
      if (paused && playback) await this.#gateway.playback(device.position.value, 'play');
      else if (playback) await this.#gateway.playback(device.position.value, 'pause');
      else await this.#sendHubCommand.execute({ action: 'play', target: key, contentId: controls.defaultContent });
    });
    return true;
  }

  async #adjustVolume(device, direction) {
    await this.#serialize(device.color.value, async () => {
      const slots = await this.#gateway.getStatus();
      const status = slots.find(slot => (slot.position ?? slot.slot) === device.position.value);
      if (!status) throw new Error(`Playback hub speaker ${device.color.value} is missing from live status`);
      const bounds = device.volumeBounds;
      const current = Number(status.volume ?? bounds.default);
      const delta = direction === 'volume_up' ? device.controls.step : -device.controls.step;
      const value = bounds.clamp(current + delta, { explicit: true });
      await this.#gateway.playback(device.position.value, 'volume', { volume: value });
    });
  }

  #startRepeat(device, direction) {
    const key = device.color.value;
    const old = this.#active.get(key);
    if (old) {
      old.direction = direction;
      old.expires = Date.now() + device.controls.timeoutMs;
      return;
    }
    const record = { direction, expires: Date.now() + device.controls.timeoutMs, timer: null };
    const tick = async () => {
      if (this.#active.get(key) !== record) return;
      if (Date.now() >= record.expires) return this.#stopVolume(key);
      try { await this.#adjustVolume(device, record.direction); }
      catch (error) { this.#logger.warn?.('playback-hub.dial.volume_failed', { speaker: key, error: error.message }); this.#stopVolume(key); return; }
      record.timer = this.#timers.setTimeout(tick, device.controls.repeatMs);
    };
    record.timer = this.#timers.setTimeout(tick, device.controls.repeatMs);
    this.#active.set(key, record);
  }

  #stopVolume(key) {
    const record = this.#active.get(key);
    if (record) this.#timers.clearTimeout(record.timer);
    this.#active.delete(key);
  }

  #serialize(key, operation) {
    const previous = this.#queues.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(operation);
    this.#queues.set(key, next);
    return next.finally(() => { if (this.#queues.get(key) === next) this.#queues.delete(key); });
  }

  disconnect() {
    for (const key of this.#active.keys()) this.#stopVolume(key);
  }

  async stop() { this.disconnect(); await Promise.allSettled(this.#queues.values()); }
}
