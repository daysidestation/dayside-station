import { describe, it, expect, beforeEach } from 'vitest';
import { IntakeObserver } from "../../../__app_modules/media/media-library/server/application/intake/runtime/IntakeObserver.mjs";
import { IntakeSessionRegistry } from "../../../__app_modules/media/media-library/server/application/intake/IntakeSessionRegistry.mjs";
import { FakeAudioIntakeGateway } from "../../../__app_modules/media/media-library/server/application/intake/test/FakeAudioIntakeGateway.mjs";

/** Manual scheduler: every wait() parks until the test releases it. */
class ManualScheduler {
  waits = [];
  #pending = [];
  wait(ms) {
    this.waits.push(ms);
    return new Promise((resolve) => this.#pending.push(resolve));
  }
  release() {
    const next = this.#pending.shift();
    next?.();
  }
  releaseAll() {
    while (this.#pending.length) this.#pending.shift()();
  }
}

class RecordingLogger {
  entries = [];
  #log(level) { return (event, data) => this.entries.push({ level, event, data }); }
  debug = this.#log('debug');
  info = this.#log('info');
  warn = this.#log('warn');
  error = this.#log('error');
  events(level) { return this.entries.filter((e) => !level || e.level === level).map((e) => e.event); }
}

const settle = () => new Promise((r) => setImmediate(r));

const track = (title) => ({ title, artist: 'Debussy', album: null, durationMs: 300000 });
const source = ({ id = 'pixel', name = 'Pixel', connected = true, title = 'Clair de Lune', status = 'playing', positionMs = 0, sampledAt = 1000 } = {}) => ({
  id, name, connected,
  observation: title === null ? null : { status, positionMs, sampledAt, track: track(title) }
});

describe('IntakeObserver', () => {
  let gateway, registry, published, scheduler, logger, now, observer;

  beforeEach(() => {
    gateway = new FakeAudioIntakeGateway();
    registry = new IntakeSessionRegistry();
    published = [];
    scheduler = new ManualScheduler();
    logger = new RecordingLogger();
    now = 1000;
    observer = new IntakeObserver({
      gateway, registry, scheduler, logger,
      eventPublisher: { publish: (e) => published.push(e) },
      clock: () => now,
    });
  });

  it('requires its dependencies', () => {
    const eventPublisher = { publish() {} };
    expect(() => new IntakeObserver({})).toThrow(/gateway required/);
    expect(() => new IntakeObserver({ gateway })).toThrow(/registry required/);
    expect(() => new IntakeObserver({ gateway, registry })).toThrow(/eventPublisher/);
    expect(() => new IntakeObserver({ gateway, registry, eventPublisher })).toThrow(/scheduler required/);
  });

  it('publishes intake.session.started with the snapshot', async () => {
    gateway.setSources([source()]);
    expect(await observer.tick()).toBe(true);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      topic: 'intake:session',
      type: 'intake.session.started',
      data: { sourceId: 'pixel', sourceName: 'Pixel', transport: 'playing', positionMs: 0, track: { title: 'Clair de Lune' } }
    });
  });

  it('publishes nothing for an unchanged poll', async () => {
    gateway.setSources([source()]);
    await observer.tick();
    gateway.setSources([source({ positionMs: 1000, sampledAt: 2000 })]);
    now = 2000;
    await observer.tick();
    expect(published.map((e) => e.type)).toEqual(['intake.session.started']);
  });

  it('publishes progressed', async () => {
    gateway.setSources([source()]);
    await observer.tick();
    gateway.setSources([source({ positionMs: 1000, sampledAt: 4000 })]);
    now = 4000;
    await observer.tick();
    expect(published[1]).toMatchObject({ type: 'intake.session.progressed', data: { positionMs: 1000 } });
  });

  it('publishes ended when the title disappears', async () => {
    gateway.setSources([source()]);
    await observer.tick();
    gateway.setSources([{ ...source(), observation: { status: 'stopped', positionMs: 0, sampledAt: 2000, track: { title: '' } } }]);
    await observer.tick();
    expect(published[1]).toEqual({ topic: 'intake:session', type: 'intake.session.ended', data: { sourceId: 'pixel' } });
    expect(registry.get('pixel')).toBeNull();
  });

  it('ends the session when the phone disconnects', async () => {
    gateway.setSources([source()]);
    await observer.tick();
    gateway.setSources([source({ connected: false })]);
    await observer.tick();
    expect(published[1].type).toBe('intake.session.ended');
    expect(registry.get('pixel')).toBeNull();
  });

  it('ends the session when the source is no longer listed', async () => {
    gateway.setSources([source()]);
    await observer.tick();
    gateway.setSources([]);
    await observer.tick();
    expect(published[1]).toEqual({ topic: 'intake:session', type: 'intake.session.ended', data: { sourceId: 'pixel' } });
  });

  it('a malformed observation for one source does not block another', async () => {
    gateway.setSources([
      source({ id: 'pixel', sampledAt: -1 }),
      source({ id: 'ipad', name: 'iPad', title: 'Reverie' }),
    ]);
    expect(await observer.tick()).toBe(true);
    expect(published.map((e) => e.data.sourceId)).toEqual(['ipad']);
    const invalid = logger.entries.find((e) => e.event === 'intake.observe.invalid');
    expect(invalid.data).toMatchObject({ sourceId: 'pixel' });
  });

  it('gateway failure publishes nothing, backs off doubling, and recovers', async () => {
    gateway.setError(new Error('hub down'));
    observer.start();
    await settle();
    for (let i = 0; i < 5; i += 1) {
      scheduler.release();
      await settle();
    }
    expect(published).toHaveLength(0);
    expect(scheduler.waits.slice(0, 5)).toEqual([2000, 4000, 8000, 15000, 15000]);
    expect(logger.events('warn')).toEqual(['intake.observe.failed']);

    gateway.setError(null);
    gateway.setSources([source()]);
    scheduler.release();
    await settle();
    expect(logger.events('info')).toContain('intake.observe.recovered');
    expect(published.map((e) => e.type)).toEqual(['intake.session.started']);
    expect(scheduler.waits.at(-1)).toBe(1000);

    const stopping = observer.stop();
    scheduler.releaseAll();
    await stopping;
  });

  it('a second failure streak warns again', async () => {
    gateway.setError(new Error('down'));
    await observer.tick();
    await observer.tick();
    gateway.setError(null);
    await observer.tick();
    gateway.setError(new Error('down again'));
    expect(await observer.tick()).toBe(false);
    expect(logger.events('warn')).toEqual(['intake.observe.failed', 'intake.observe.failed']);
  });

  it('polls at the interval while healthy and stops cleanly', async () => {
    gateway.setSources([]);
    observer.start();
    observer.start();
    await settle();
    scheduler.release();
    await settle();
    expect(gateway.listCalls).toBe(2);
    expect(scheduler.waits).toEqual([1000, 1000]);
    const stopping = observer.stop();
    scheduler.releaseAll();
    await stopping;
    expect(gateway.listCalls).toBe(2);
  });

  it('refresh() returns false without polling when stopped', async () => {
    gateway.setSources([source()]);
    expect(await observer.refresh()).toBe(false);
    expect(gateway.listCalls).toBe(0);
  });

  it('refresh() during a tick in flight chains exactly one follow-up tick', async () => {
    const releases = [];
    gateway.setSources([source()]);
    gateway.listHook = () => new Promise((r) => releases.push(r));
    observer.start();                       // loop tick #1 in flight
    await settle();
    const a = observer.refresh();
    const b = observer.refresh();
    expect(b).toBe(a);
    releases.shift()();                     // finish tick #1
    await settle();
    expect(gateway.listCalls).toBe(2);      // follow-up started, after #1
    releases.shift()();
    expect(await a).toBe(true);
    expect(gateway.listCalls).toBe(2);
    const stopping = observer.stop();
    scheduler.releaseAll();
    await stopping;
  });

  it('refresh() with nothing in flight runs one tick', async () => {
    gateway.setSources([]);
    observer.start();
    await settle();                         // loop tick done, now waiting
    expect(await observer.refresh()).toBe(true);
    expect(gateway.listCalls).toBe(2);
    const stopping = observer.stop();
    scheduler.releaseAll();
    await stopping;
  });

  it('the loop survives a scheduler that rejects once', async () => {
    gateway.setSources([]);
    let failOnce = true;
    const realWait = scheduler.wait.bind(scheduler);
    scheduler.wait = (ms) => {
      if (failOnce) { failOnce = false; return Promise.reject(new Error('timer broke')); }
      return realWait(ms);
    };
    observer.start();
    await settle();                         // tick 1, wait rejects, backoff wait parks
    expect(logger.events('warn')).toContain('intake.observe.loop_error');
    scheduler.release();
    await settle();                         // tick 2
    scheduler.release();
    await settle();                         // tick 3
    expect(gateway.listCalls).toBe(3);
    const stopping = observer.stop();
    scheduler.releaseAll();
    await stopping;
  });

  it('the loop can be restarted after it stops on its own', async () => {
    gateway.setSources([]);
    scheduler.wait = () => Promise.reject(new Error('timer broke'));
    observer.start();
    await settle();
    expect(logger.events('error')).toContain('intake.observe.loop_stopped');
    const calls = gateway.listCalls;
    scheduler.wait = (ms) => ManualScheduler.prototype.wait.call(scheduler, ms);
    observer.start();
    await settle();
    expect(gateway.listCalls).toBe(calls + 1);
    const stopping = observer.stop();
    scheduler.releaseAll();
    await stopping;
  });

  it('stop() then start() without awaiting leaves exactly one loop', async () => {
    gateway.setSources([]);
    observer.start();
    await settle();                         // loop 1 parked in wait
    const stopping = observer.stop();
    observer.start();                       // loop 2 starts at once
    await settle();
    expect(gateway.listCalls).toBe(2);
    scheduler.releaseAll();                 // wakes both; loop 1 must exit
    await settle();
    expect(gateway.listCalls).toBe(3);
    scheduler.release();
    await settle();
    expect(gateway.listCalls).toBe(4);
    await stopping;
    const final = observer.stop();
    scheduler.releaseAll();
    await final;
  });

  it('ends every session once after endAfterFailures consecutive failures', async () => {
    gateway.setSources([source(), source({ id: 'ipad', name: 'iPad', title: 'Reverie' })]);
    await observer.tick();
    published.length = 0;
    gateway.setError(new Error('hub down'));
    await observer.tick();
    await observer.tick();
    expect(published).toEqual([]);
    await observer.tick();                  // third failure
    expect(published).toEqual([
      { topic: 'intake:session', type: 'intake.session.ended', data: { sourceId: 'pixel' } },
      { topic: 'intake:session', type: 'intake.session.ended', data: { sourceId: 'ipad' } },
    ]);
    expect(registry.list()).toEqual([]);
    await observer.tick();
    expect(published).toHaveLength(2);
  });

  it('a publish failure is logged and the other events still go out', async () => {
    gateway.setSources([source(), source({ id: 'ipad', name: 'iPad', title: 'Reverie' })]);
    let first = true;
    const sent = [];
    const flaky = new IntakeObserver({
      gateway, registry, scheduler, logger, clock: () => now,
      eventPublisher: { publish: (e) => { if (first) { first = false; throw new Error('bus gone'); } sent.push(e); } },
    });
    expect(await flaky.tick()).toBe(true);
    expect(sent.map((e) => e.data.sourceId)).toEqual(['ipad']);
    const failed = logger.entries.find((e) => e.event === 'intake.publish.failed');
    expect(failed.level).toBe('warn');
    expect(failed.data).toMatchObject({ type: 'intake.session.started', sourceId: 'pixel' });
    expect(logger.events('warn')).not.toContain('intake.observe.failed');
  });

  describe('push (gateway.watch)', () => {
    let pushGateway;
    let pushObserver;

    beforeEach(() => {
      pushGateway = new FakeAudioIntakeGateway({ watchable: true });
      pushGateway.setSources([]);
      pushObserver = new IntakeObserver({
        gateway: pushGateway, registry, scheduler, logger,
        eventPublisher: { publish: (e) => published.push(e) },
        clock: () => now,
        resyncIntervalMs: 10000,
      });
    });

    const stopIt = async (o) => {
      const stopping = o.stop();
      scheduler.releaseAll();
      await stopping;
    };

    it('a gateway without watch keeps polling only (watch never called)', async () => {
      gateway.setSources([]);
      observer.start();
      await settle();
      expect(scheduler.waits).toEqual([1000]);
      await stopIt(observer);
    });

    it('start() watches; a pushed source is applied and published without a poll', async () => {
      pushObserver.start();
      await settle();
      expect(pushGateway.watchCalls).toBe(1);
      expect(pushGateway.listCalls).toBe(1);
      pushGateway.emitSource(source());
      await settle();
      expect(pushGateway.listCalls).toBe(1);
      expect(published.map((e) => e.type)).toEqual(['intake.session.started']);
      expect(published[0].data).toMatchObject({ sourceId: 'pixel', track: { title: 'Clair de Lune' } });
      await stopIt(pushObserver);
    });

    it('a burst of 5 pushed views in 1 s makes no listSources call and publishes only what changed', async () => {
      pushObserver.start();
      await settle();
      const callsAfterBoot = pushGateway.listCalls;
      for (let i = 0; i < 5; i += 1) {
        const t = 1000 + i * 200;
        now = t;
        // Position advancing with the clock: the registry calls it unchanged.
        pushGateway.emitSource(source({ positionMs: i * 200, sampledAt: t }));
      }
      now = 2000;
      pushGateway.emitSource(source({ title: 'Reverie', positionMs: 0, sampledAt: 2000 }));
      await settle();
      expect(pushGateway.listCalls).toBe(callsAfterBoot);
      expect(published.map((e) => e.type)).toEqual(['intake.session.started', 'intake.session.changed']);
      await stopIt(pushObserver);
    });

    it('a pushed disconnected or null-state view ends the session', async () => {
      pushObserver.start();
      await settle();
      pushGateway.emitSource(source());
      pushGateway.emitSource(source({ connected: false }));
      pushGateway.emitSource(source());
      pushGateway.emitSource(source({ title: null }));
      await settle();
      expect(published.map((e) => e.type)).toEqual([
        'intake.session.started', 'intake.session.ended', 'intake.session.started', 'intake.session.ended',
      ]);
      expect(published[1].data).toEqual({ sourceId: 'pixel' });
      await stopIt(pushObserver);
    });

    it('a poll in flight when a push lands does not overwrite the pushed state', async () => {
      pushObserver.start();
      await settle();                         // boot poll: no sources
      pushGateway.emitSource(source({ status: 'playing' }));
      expect(published.map((e) => e.type)).toEqual(['intake.session.started']);

      const releases = [];
      pushGateway.listHook = () => new Promise((r) => releases.push(r));
      pushGateway.setSources([source({ status: 'playing' })]);   // what the poll read
      now = 2000;
      const polling = pushObserver.tick();    // request starts at 2000
      await settle();
      now = 2100;
      pushGateway.emitSource(source({ status: 'paused', positionMs: 1100, sampledAt: 2100 }));
      expect(published.map((e) => e.type)).toEqual(['intake.session.started', 'intake.session.changed']);
      now = 2200;
      releases.shift()();                     // the older poll answer lands
      expect(await polling).toBe(true);
      expect(published).toHaveLength(2);
      expect(registry.list()[0].toSnapshot(now).transport).toBe('paused');
      pushGateway.listHook = null;
      await stopIt(pushObserver);
    });

    it('a poll in flight does not end a source a later push reported', async () => {
      pushObserver.start();
      await settle();
      const releases = [];
      pushGateway.listHook = () => new Promise((r) => releases.push(r));
      now = 2000;
      const polling = pushObserver.tick();    // will answer: no sources
      await settle();
      now = 2100;
      pushGateway.emitSource(source({ sampledAt: 2100 }));
      releases.shift()();
      await polling;
      expect(published.map((e) => e.type)).toEqual(['intake.session.started']);
      pushGateway.listHook = null;
      await stopIt(pushObserver);
    });

    it('a poll started after the push is applied normally', async () => {
      pushObserver.start();
      await settle();
      now = 2000;
      pushGateway.emitSource(source({ status: 'paused', positionMs: 0, sampledAt: 2000 }));
      now = 3000;
      pushGateway.setSources([source({ status: 'playing', positionMs: 0, sampledAt: 3000 })]);
      await pushObserver.tick();
      expect(published.map((e) => e.type)).toEqual(['intake.session.started', 'intake.session.changed']);
      expect(registry.list()[0].toSnapshot(now).transport).toBe('playing');
      now = 4000;
      pushGateway.setSources([]);
      await pushObserver.tick();               // vanished, and nothing pushed since: ended
      expect(published.at(-1).type).toBe('intake.session.ended');
      await stopIt(pushObserver);
    });

    it('a malformed pushed observation is logged and skipped; a throwing publish is isolated', async () => {
      pushObserver.start();
      await settle();
      pushGateway.emitSource(source({ sampledAt: -1 }));
      pushGateway.emitSource(null);
      pushGateway.emitSource({ name: 'no id' });
      expect(logger.events('warn')).toContain('intake.observe.invalid');
      const failing = new IntakeObserver({
        gateway: pushGateway, registry: new IntakeSessionRegistry(), scheduler, logger,
        eventPublisher: { publish: () => { throw new Error('bus down'); } },
        clock: () => now,
      });
      failing.start();
      await settle();
      expect(() => pushGateway.emitSource(source())).not.toThrow();
      expect(logger.events('warn')).toContain('intake.publish.failed');
      await stopIt(failing);
      await stopIt(pushObserver);
    });

    it('while push is connected the loop waits resyncIntervalMs; on disconnect it wakes and returns to intervalMs', async () => {
      pushObserver.start();
      await settle();
      expect(scheduler.waits).toEqual([1000]);
      pushGateway.emitStatus('connected');
      scheduler.release();
      await settle();
      expect(scheduler.waits).toEqual([1000, 10000]);
      expect(pushGateway.listCalls).toBe(2);

      pushGateway.emitStatus('disconnected'); // wakes the 10 s wait at once
      await settle();
      expect(pushGateway.listCalls).toBe(3);
      expect(scheduler.waits.at(-1)).toBe(1000);
      expect(logger.events('info').filter((e) => e.startsWith('intake.push.'))).toEqual([
        'intake.push.connected', 'intake.push.disconnected',
      ]);
      await stopIt(pushObserver);
    });

    it('logs each transition once', async () => {
      pushObserver.start();
      await settle();
      pushGateway.emitStatus('disconnected');  // never connected: no log, no wake
      pushGateway.emitStatus('connected');
      pushGateway.emitStatus('connected');
      pushGateway.emitStatus('disconnected');
      pushGateway.emitStatus('disconnected');
      await settle();
      expect(logger.events('info').filter((e) => e.startsWith('intake.push.'))).toEqual([
        'intake.push.connected', 'intake.push.disconnected',
      ]);
      await stopIt(pushObserver);
    });

    it('a resync-length wait does not hold stop() up', async () => {
      pushObserver.start();
      await settle();
      pushGateway.emitStatus('connected');
      scheduler.release();
      await settle();                         // parked in the 10 s wait
      await pushObserver.stop();              // resolves without a release
      expect(pushGateway.watchStops).toBe(1);
    });

    it('stop() stops the watch; an old generation watch cannot drive the new one', async () => {
      pushObserver.start();
      await settle();
      const [first] = pushGateway.watchers;
      await stopIt(pushObserver);
      expect(pushGateway.watchStops).toBe(1);
      pushObserver.start();
      await settle();
      expect(pushGateway.watchCalls).toBe(2);
      const calls = pushGateway.listCalls;
      first.onSource(source());               // stale callback from generation 1
      first.onStatus('connected');
      await settle();
      expect(pushGateway.listCalls).toBe(calls);
      expect(logger.events('info')).not.toContain('intake.push.connected');
      await stopIt(pushObserver);
    });

    it('stop() resets push status: a restart polls at intervalMs until connected again', async () => {
      pushObserver.start();
      await settle();
      pushGateway.emitStatus('connected');
      await stopIt(pushObserver);
      scheduler.waits.length = 0;
      pushObserver.start();
      await settle();
      expect(scheduler.waits).toEqual([1000]);
      await stopIt(pushObserver);
    });

    it('a watch() that throws is logged and polling carries on', async () => {
      pushGateway.watch = () => { throw new Error('no push'); };
      pushObserver.start();
      await settle();
      expect(logger.events('warn')).toContain('intake.push.unavailable');
      expect(pushGateway.listCalls).toBe(1);
      expect(scheduler.waits).toEqual([1000]);
      await stopIt(pushObserver);
    });
  });
});
