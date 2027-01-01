// Application service: the 60s tick of the legacy ambient windows. Gathers
// inputs (schedule, local time, per-device idle and current scene), calls the
// pure evaluator, executes the returned actions via injected ports, and
// persists next state.
//
// Power-off needs proof of ownership: the evaluator queues one only for a
// device whose fresh presence report still shows the scene this schedule
// loaded there. Expired presence is "unknown", never "idle and ours".
import { resolveNowParts } from "../../domain/ambient/timeParts.mjs";
import { evaluateAmbientSchedule } from "../../domain/ambient/evaluateAmbientSchedule.mjs";

const DEFAULT_INTERVAL_MS = 60000;

export class AmbientSchedulerService {
  #jobDispatch; #loadSchedule; #tracker; #wakeAndLoad; #deviceService; #stateStore;
  #pending = null;
  #timeZone; #logger; #clock; #scheduler; #cancelTick; #firstTick; #running;

  constructor({
    jobDispatch, loadSchedule, tracker, wakeAndLoadService, deviceService, stateStore,
    timeZone = 'America/Los_Angeles', logger = console, clock = Date, scheduler,
  }) {
    if (!scheduler?.every) throw new Error('AmbientSchedulerService requires scheduler');
    this.#jobDispatch = jobDispatch;
    this.#loadSchedule = loadSchedule;
    this.#tracker = tracker;
    this.#wakeAndLoad = wakeAndLoadService;
    this.#deviceService = deviceService;
    this.#stateStore = stateStore;
    this.#timeZone = timeZone;
    this.#logger = logger;
    this.#clock = clock;
    this.#scheduler = scheduler;
    this.#cancelTick = null;
    this.#firstTick = true;
    this.#running = false;
  }

  start(intervalMs = DEFAULT_INTERVAL_MS) {
    if (this.#cancelTick) return;
    const tick = () => this.runOnce().catch(
      (e) => this.#logger.error?.('ambient.tick.error', { error: String(e?.message ?? e) }));
    tick();
    this.#cancelTick = this.#scheduler.every(intervalMs, tick);
    this.#logger.info?.('ambient.started', { intervalMs });
  }

  stop() { this.#cancelTick?.(); this.#cancelTick = null; }

  async runOnce(date = new Date(this.#clock.now())) {
    const run = () => this.#tick(date);
    return this.#jobDispatch ? this.#jobDispatch('ambient-tv', run) : run();
  }

  async #tick(date) {
    if (this.#running) {
      this.#logger.info?.('ambient.tick.skipped-reentrant', {});
      return { actions: [], state: null, skipped: true };
    }
    this.#running = true;
    try {
      const { windows, warnings } = await this.#loadSchedule();
      warnings.forEach((w) => this.#logger.warn?.('ambient.window.invalid', w));

      const now = resolveNowParts(date, this.#timeZone);
      // Retry the receipt first. An interrupted save must not repeat a device action.
      if (this.#pending) {
        await this.#stateStore.save(this.#pending);
        this.#pending = null;
      }
      const state = this.#stateStore.loadForTick
        ? await this.#stateStore.loadForTick()
        : await this.#stateStore.load();

      const devices = [...new Set(windows.map((w) => w.device))];
      const idleByDevice = {};
      const sceneByDevice = {};
      for (const d of devices) {
        idleByDevice[d] = !this.#tracker.isPlaying(d);
        // null when presence has expired or carries no scene.
        sceneByDevice[d] = this.#tracker.current?.(d)?.scene ?? null;
      }

      const firstTick = this.#firstTick;
      this.#firstTick = false;

      const { actions, state: nextState } = evaluateAmbientSchedule({
        windows, now, state, idleByDevice, sceneByDevice, firstTick,
      });

      for (const a of actions) {
        try {
          if (a.type === 'load') {
            this.#logger.info?.('ambient.load', { device: a.device, preset: a.preset });
            // The load service answers { ok: false } for most failures and
            // throws for the rest; both mean the screen is not ours.
            const loaded = await this.#wakeAndLoad.execute(a.device, { display: a.display }, { sendKind: 'ambience' });
            if (loaded?.ok === false) throw new Error(loaded.error || 'load was not delivered');
          } else if (a.type === 'powerOff') {
            this.#logger.info?.('ambient.powerOff', { device: a.device });
            const dev = this.#deviceService.get(a.device);
            if (dev) await dev.powerOff();
          } else {
            this.#logger.info?.(`ambient.${a.type}`, a);
          }
        } catch (err) {
          this.#logger.error?.('ambient.action.failed', { type: a.type, device: a.device, error: String(err?.message ?? err) });
          // A failed load must not leave a phantom ownership (else we'd power off a
          // TV we never actually turned on).
          if (a.type === 'load' && nextState.owned[a.device]?.key === a.key) {
            delete nextState.owned[a.device];
          }
        }
      }

      this.#pending = nextState;
      await this.#stateStore.save(nextState);
      this.#pending = null;
      return { actions, state: nextState };
    } finally {
      this.#running = false;
    }
  }
}

export default AmbientSchedulerService;
