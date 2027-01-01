/** Applies configured MQTT dial actions to their owning playback hub speaker. */
export class HubDialController {
  #configRepository;
  #gateway;
  #sendHubCommand;
  #logger;
  #timers;
  #getSnapshot;
  #pending = new Map();
  #levels = new Map();
  #inputs = Promise.resolve();
  #generation = 0;
  #active = new Map();
  #queues = new Map();

  constructor({ configRepository, gateway, sendHubCommand, getSnapshot = () => null, logger = console, timers = globalThis } = {}) {
    if (!configRepository?.getConfig || !gateway?.getStatus || !gateway?.playback || !sendHubCommand?.execute) {
      throw new TypeError('HubDialController requires configRepository, gateway, and sendHubCommand');
    }
    this.#configRepository = configRepository;
    this.#gateway = gateway;
    this.#sendHubCommand = sendHubCommand;
    this.#logger = logger;
    this.#timers = timers;
    this.#getSnapshot = getSnapshot;
  }

  handleAction(topic, sourceAction) {
    // Preserve MQTT order across asynchronous config reads. Never make a release
    // wait for a previous speaker request before it can cancel repeats.
    const generation = this.#generation;
    const receivedAt = Date.now();
    const input = this.#inputs.then(async () => {
      const config = await this.#configRepository.getConfig();
      if (generation !== this.#generation) return { result: false };
      return { result: this.#apply(config, topic, sourceAction, receivedAt) };
    });
    this.#inputs = input.then(() => {}, () => {});
    return input.then(({ result }) => result);
  }

  async #apply(config, topic, sourceAction, receivedAt) {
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
      if (Date.now() - receivedAt >= controls.timeoutMs) return false;
      this.#startRepeat(device, action, receivedAt);
      await this.#adjustVolume(device, action);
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

  #adjustVolume(device, direction) {
    const key = device.color.value;
    const delta = direction === 'volume_up' ? device.controls.step : -device.controls.step;
    const pending = this.#pending.get(key);
    if (pending) {
      pending.delta += delta;
      return pending.done;
    }

    // One outstanding write and at most one follow-up per speaker. Include
    // turns arriving during a slow initial status read in the first write.
    const batch = { delta, started: Date.now(), generation: this.#generation };
    this.#pending.set(key, batch);
    batch.done = this.#serialize(key, async () => {
      try {
        if (this.#pending.get(key) !== batch) return;
        const slot = device.position.value;
        const current = await this.#currentVolume(device);
        if (this.#pending.get(key) !== batch) return;
        if (current === null) {
          this.#pending.delete(key);
          this.#stopVolume(key);
          this.#logger.debug?.('playback-hub.dial.nothing_playing', { speaker: key });
          return;
        }
        this.#pending.delete(key);
        if (Date.now() - batch.started >= device.controls.timeoutMs) {
          this.#logger.warn?.('playback-hub.dial.volume_expired', { speaker: key });
          return;
        }
        const volume = device.volumeBounds.clamp(current + batch.delta, { explicit: true });
        if (volume === current) return;
        const result = await this.#gateway.playback(slot, 'volume', { volume });
        if (result?.ok === false) throw new Error(result.reason || 'Volume rejected');
        if (batch.generation !== this.#generation) return;
        const applied = result?.body?.volume ?? volume;
        this.#levels.set(key, { volume: applied, at: Date.now() });
        this.#logger.info?.('playback-hub.dial.volume', {
          speaker: key, volume: applied, elapsedMs: Date.now() - batch.started,
        });
      } catch (error) {
        if (batch.generation !== this.#generation) return;
        this.#pending.delete(key);
        this.#levels.delete(key);
        this.#stopVolume(key);
        throw error;
      }
    });
    return batch.done;
  }

  async #currentVolume(device) {
    const recent = this.#levels.get(device.color.value);
    if (recent && Date.now() - recent.at < device.controls.timeoutMs) return recent.volume;
    const matches = slot => (slot.position ?? slot.slot) === device.position.value;
    // The broadcaster polls every 3 s. Allow 500 ms of scheduling jitter.
    const snapshot = this.#getSnapshot();
    if (snapshot && Date.now() - snapshot.fetchedAt <= 3500 && (!recent || snapshot.fetchedAt > recent.at)) {
      const volume = snapshot.devices.find(matches)?.volume;
      if (Number.isFinite(volume)) return volume;
    }
    const status = (await this.#gateway.getStatus()).find(matches);
    if (Number.isFinite(status?.volume)) return status.volume;
    if (status && status.playing !== true) return null; // no player, so nothing has a volume
    throw new Error('No live volume for ' + device.color.value);
  }

  #startRepeat(device, direction, receivedAt) {
    const key = device.color.value;
    this.#stopVolume(key);
    const expires = receivedAt + device.controls.timeoutMs;
    const tick = () => {
      if (this.#active.get(key) !== timer) return;
      if (Date.now() >= expires) return this.#stopVolume(key);
      this.#adjustVolume(device, direction).catch(error => {
        this.#logger.warn?.('playback-hub.dial.volume_failed', { speaker: key, error: error.message });
      });
      timer = this.#timers.setTimeout(tick, device.controls.repeatMs);
      this.#active.set(key, timer);
    };
    let timer = this.#timers.setTimeout(tick, device.controls.repeatMs);
    this.#active.set(key, timer);
  }

  #stopVolume(key) {
    const record = this.#active.get(key);
    if (record !== undefined) this.#timers.clearTimeout(record);
    this.#active.delete(key);
  }

  #serialize(key, operation) {
    const previous = this.#queues.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(operation);
    this.#queues.set(key, next);
    return next.finally(() => { if (this.#queues.get(key) === next) this.#queues.delete(key); });
  }

  disconnect() {
    this.#generation++;
    this.#pending.clear();
    this.#levels.clear();
    for (const key of this.#active.keys()) this.#stopVolume(key);
  }

  async stop() { this.disconnect(); await Promise.allSettled(this.#queues.values()); }
}
