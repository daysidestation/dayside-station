/** One remote's gesture state and serialized commands. Raw actions must be mapped. */
export class AmbienceRemote {
  constructor({selector, service, readScreen, sessions, fleet, clock = Date, timers = globalThis, newId, logger} = {}) {
    this.selector = selector; this.controller = selector?.controller || {}; this.service = service;
    this.readScreen = readScreen; this.sessions = sessions; this.fleet = fleet;
    this.clock = clock; this.timers = timers; this.newId = newId || (() => crypto.randomUUID()); this.logger = logger;
    this.arm = null; this.armGeneration = 0; this.pending = new Map(); this.initials = new Map(); this.suppressed = new Set();
    this.queue = Promise.resolve(); this.epoch = 0; this.deferredActions = [];
  }
  status() {
    if (this.arm && this.clock.now() >= this.arm.expiresAt) this.clearArm();
    return this.arm ? {...this.arm} : {tier:'art',expiresAt:null};
  }
  clearArm() { this.arm = null; this.armGeneration++; }
  armTier(tier) {
    this.armGeneration++;
    this.arm = {tier,expiresAt:this.clock.now() + this.controller.arm_ms};
    this.logger?.info?.('ambience.arm',this.status());
  }
  cancelPending(dot) {
    const timer = this.pending.get(dot);
    if (timer !== undefined) this.timers.clearTimeout(timer);
    this.pending.delete(dot);
  }
  cancelInitial(dot) {
    const timer = this.initials.get(dot);
    if (timer !== undefined) this.timers.clearTimeout(timer);
    this.initials.delete(dot);
  }
  flushDeferred() {
    if (this.pending.size || this.initials.size) return;
    for (const action of this.deferredActions.splice(0)) this.enqueue(() => this.dispatchLogged(action));
  }
  logGesture(action, outcome) {
    this.logger?.info?.('ambience.gesture', {action, ...this.status(), outcome});
  }
  async dispatchLogged(action) {
    try {
      const outcome = await this.dispatch(action);
      this.logGesture(action, outcome ?? 'ignored');
    } catch (error) {
      this.logGesture(action, 'failed');
      throw error;
    }
  }
  enqueue(fn) {
    const epoch = this.epoch;
    this.queue = this.queue.then(() => epoch === this.epoch ? fn() : undefined).catch(error => {
      this.logger?.warn?.('ambience.gesture.failed',{error:String(error?.message ?? error)});
    });
    return this.queue;
  }
  async handleAction(topic, raw) {
    if (topic !== this.controller.mqtt_topic || typeof raw !== 'string') return false;
    const action = this.controller.actions?.[raw];
    if (typeof action !== 'string') return false;
    const dot = /^dots_([12])_(initial_press|short_release|double_press|long_press|long_release)$/.exec(action);
    if (dot) {
      const [, n, event] = dot;
      if (event === 'initial_press') {
        this.suppressed.delete(n); this.cancelInitial(n);
        const epoch = this.epoch;
        this.initials.set(n, this.timers.setTimeout(() => {
          this.initials.delete(n);
          if (epoch === this.epoch) this.flushDeferred();
        }, Math.max(2000, this.controller.settle_ms)));
        this.logGesture(action, 'pending');
        return true;
      }
      if (event === 'short_release') {
        this.cancelInitial(n);
        if (this.suppressed.has(n)) { this.logGesture(action, 'suppressed'); return true; }
        this.cancelPending(n);
        const epoch = this.epoch;
        const timer = this.timers.setTimeout(() => {
          this.pending.delete(n);
          if (epoch !== this.epoch) return;
          this.armTier(n === '1' ? 'active' : 'showtime');
          this.logGesture(action, 'armed');
          this.flushDeferred();
        }, this.controller.settle_ms);
        this.pending.set(n,timer);
        this.logGesture(action, 'pending');
        return true;
      }
      for (const pendingDot of this.pending.keys()) this.cancelPending(pendingDot);
      for (const initialDot of this.initials.keys()) this.cancelInitial(initialDot);
      this.suppressed.add(n);
      if (event === 'double_press') {
        this.clearArm();
        await this.enqueue(() => this.dispatchLogged('double'));
      } else this.clearArm();
      this.logGesture(action, event === 'double_press' ? 'dispatched' : 'cleared');
      this.flushDeferred();
      return true;
    }
    if (!['toggle','track_previous','track_next','volume_up','volume_down'].includes(action)) return false;
    if (this.pending.size || this.initials.size || this.deferredActions.length) {
      this.deferredActions.push(action); this.logGesture(action, 'deferred'); return true;
    }
    await this.enqueue(() => this.dispatchLogged(action));
    return true;
  }
  async dispatch(action) {
    const epoch = this.epoch;
    const screen = await this.readScreen();
    if (epoch !== this.epoch || !screen || !['on','off'].includes(screen.power)) return;
    const deviceId = this.selector.device;
    const scene = screen.scene;
    const state = screen.state;
    if (action === 'double') {
      if (screen.power !== 'on' || !scene?.ready) return;
      if (scene.kind === 'media' || scene.kind === 'active') {
        const result = await this.service.start({deviceId,source:'step-back',tier:'art'});
        return result?.status || 'failed';
      }
      if (scene.kind === 'art') { await this.sessions.input(deviceId,{action:'home',commandId:this.newId()}); return 'sent'; }
      return 'ignored';
    }
    if (action === 'toggle' && screen.power === 'off') {
      const {tier} = this.status(); const generation = this.armGeneration;
      const result = await this.service.start({deviceId,source:'remote',tier});
      if (result?.status === 'started' && generation === this.armGeneration) this.clearArm();
      return result?.status || 'failed';
    }
    if (screen.power !== 'on' || !scene?.ready) return;
    if (action === 'volume_up' || action === 'volume_down') {
      await this.fleet.volume(deviceId,action === 'volume_up' ? '+' : '-',{viaLegacyRoute:false}); return 'sent';
    }
    if (!scene?.ready || !['media','art','active'].includes(scene.kind)) return;
    if (action === 'track_previous' || action === 'track_next') {
      await this.sessions.transport(deviceId,{action:action === 'track_next' ? 'skipNext' : 'skipPrev',commandId:this.newId()}); return 'sent';
    }
    if (action === 'toggle') {
      const playback = scene.kind === 'media' ? state : (scene.paused === true ? 'paused' : scene.paused === false ? 'playing' : null);
      if (playback === 'playing' || playback === 'paused') {
        await this.sessions.transport(deviceId,{action:playback === 'playing' ? 'pause' : 'play',commandId:this.newId()});
        return 'sent';
      }
    }
  }
  disconnect() {
    this.epoch++;
    for (const dot of this.pending.keys()) this.cancelPending(dot);
    for (const dot of this.initials.keys()) this.cancelInitial(dot);
    this.suppressed.clear(); this.deferredActions = [];
  }
}
