import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createHomeAssistantBridgeModule } from './composition.mjs';

const GATE = { id: 'school.day-complete', subject: { kind: 'learner', id: 'user_4' }, name: 'Day complete' };
const GATE_UID = 'gate__school.day-complete__learner__user_4';
const EXPOSURE = {
  gates: [GATE],
  triggers: [{ location: 'livingroom', type: 'nfc', value: '04a1', name: 'Tag', outbound: true }],
};
const flush = () => new Promise(resolve => setImmediate(resolve));
const logger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function fakeBus({ pattern = true } = {}) {
  const topics = new Map();
  const patterns = new Set();
  const bus = {
    subscribe: vi.fn((topic, handler) => {
      if (!topics.has(topic)) topics.set(topic, new Set());
      topics.get(topic).add(handler);
      return () => topics.get(topic).delete(handler);
    }),
    publish(topic, payload) {
      for (const handler of topics.get(topic) ?? []) handler(payload, topic);
      for (const entry of patterns) if (entry.predicate(topic)) entry.handler(payload, topic);
    },
    listeners: () => [...topics.values()].reduce((n, set) => n + set.size, 0) + patterns.size,
  };
  if (pattern) {
    bus.subscribePattern = vi.fn((predicate, handler) => {
      const entry = { predicate, handler };
      patterns.add(entry);
      return () => patterns.delete(entry);
    });
  }
  return bus;
}

function fakeScheduler() {
  const pending = new Set();
  const run = async predicate => {
    const due = [...pending].filter(entry => predicate(entry.ms));
    for (const entry of due) { pending.delete(entry); entry.task(); }
    await flush();
  };
  return {
    after: vi.fn((ms, task) => { const entry = { ms, task }; pending.add(entry); return () => pending.delete(entry); }),
    every: vi.fn(() => () => {}),
    // As NodeApplicationScheduler: the deadline is an `after` timer, cancelled when the work settles.
    withDeadline(work, { milliseconds, errorFactory } = {}) {
      let cancel = null;
      const deadline = new Promise((_, reject) => {
        cancel = this.after(milliseconds, () => reject(errorFactory?.() ?? new Error('timed out')));
      });
      return Promise.race([Promise.resolve(work), deadline]).finally(() => cancel?.());
    },
    pending: (ms = 250) => [...pending].filter(entry => entry.ms === ms).length,
    runWindow: () => run(ms => ms === 250),
    runTimeouts: () => run(ms => ms !== 250),
    runDelay: delay => run(ms => ms === delay),
  };
}

function fakeRes() {
  const frames = [];
  return {
    frames, writeHead: vi.fn(), write: vi.fn(text => { frames.push(text); return true; }),
    on: vi.fn(), off: vi.fn(), end: vi.fn(),
    messages(type) {
      return frames.filter(f => f.includes(`event: ${type}\n`)).map(f => JSON.parse(f.split('data: ')[1]));
    },
  };
}

const evaluation = state => ({
  gateId: GATE.id, subject: { ...GATE.subject }, state, reasons: [],
  period: { kind: 'local_day', id: 'd', startsAt: 0, endsAt: 10_000 }, validUntil: null, householdRevision: 1,
});

let directory;
afterEach(() => { if (directory) fs.rmSync(directory, { recursive: true, force: true }); directory = null; });

function setup({ pattern = true, attach = true } = {}) {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-bridge-composition-'));
  let gateState = 'unsatisfied';
  const clock = { t: 5_000 };
  const stateGates = {
    getCurrentGates: vi.fn(async () => ({
      currentRevision: 1,
      definitions: [{ id: GATE.id, subjectKinds: ['learner'] }],
      items: [{ evaluation: evaluation(gateState) }],
    })),
    listSubjects: vi.fn(async () => [{ kind: 'learner', id: 'user_4' }]),
  };
  const eventBus = fakeBus({ pattern });
  const exposureLoad = vi.fn(() => EXPOSURE);
  const scheduler = fakeScheduler();
  const log = logger();
  const module = createHomeAssistantBridgeModule({
    configService: {
      reloadHouseholdAppConfig: exposureLoad,
      getHouseholdAppConfigPath: () => path.join(directory, 'home-assistant-bridge.yml'),
      getHouseholdPath: (relative, hid) => path.join(directory, hid, relative),
      getAllHouseholdIds: () => ['home'],
    },
    eventBus, householdId: 'home', stateGates,
    triggerDispatchService: { handleEvent: vi.fn(async () => ({ ok: true })) },
    getTriggerConfig: () => ({ nfc: { locations: { livingroom: {} }, tags: { '04a1': { global: { note: 'Tag' } } } } }),
    scheduler, clock: { now: () => clock.t }, logger: log,
  });
  const res = fakeRes();
  const connect = (target = res) => module.hub.attach(target, { hid: 'home', pairingId: 'p1' });
  const detach = attach ? connect() : null;
  return { module, eventBus, scheduler, stateGates, exposureLoad, res, log, connect, detach, setGate: s => { gateState = s; }, setNow: t => { clock.t = t; } };
}

const gateEnvelope = (n, gateId = GATE.id) => ({
  schema: 'dayside.state-gates-event/v1', transitionId: `state-gates:home:${n}`, kind: 'GateStateChanged',
  payload: { gateId, subject: { ...GATE.subject } },
});
const fired = (extra = {}) => ({ topic: 'trigger:livingroom:nfc', location: 'livingroom', modality: 'nfc', value: '04a1', ok: true, receipt: 'accepted', effect: 'succeeded', type: 'trigger.fired', ...extra });

describe('home-assistant-bridge composition', () => {
  it('coalesces a burst of gate envelopes into one state read and one state message', async () => {
    const { module, eventBus, scheduler, stateGates, res } = setup();
    for (const n of [1, 2, 3]) eventBus.publish('state-gates', gateEnvelope(n));
    await flush();
    expect(scheduler.pending()).toBe(1);
    await scheduler.runWindow();
    expect(stateGates.getCurrentGates).toHaveBeenCalledTimes(1);
    const states = res.messages('state');
    expect(states).toHaveLength(1);
    expect(states[0]).toEqual({ type: 'state', entities: { [GATE_UID]: expect.objectContaining({ on: false, available: true }) } });
    module.dispose();
  });

  it('sends nothing when the state has not changed, and only the change when it has', async () => {
    const { module, eventBus, scheduler, res, setGate } = setup();
    eventBus.publish('state-gates', gateEnvelope(1));
    await flush(); await scheduler.runWindow();
    eventBus.publish('state-gates', gateEnvelope(2));
    await flush(); await scheduler.runWindow();
    expect(res.messages('state')).toHaveLength(1);
    setGate('satisfied');
    eventBus.publish('state-gates', gateEnvelope(3));
    await flush(); await scheduler.runWindow();
    const states = res.messages('state');
    expect(states).toHaveLength(2);
    expect(states[1].entities[GATE_UID]).toMatchObject({ on: true });
    module.dispose();
  });

  it('ignores gates that are not exposed and other households', async () => {
    const { module, eventBus, scheduler } = setup();
    eventBus.publish('state-gates', gateEnvelope(1, 'other.gate'));
    eventBus.publish('state-gates', { ...gateEnvelope(2), transitionId: 'state-gates:elsewhere:2' });
    await flush();
    expect(scheduler.pending()).toBe(0);
    module.dispose();
  });

  it('logs and swallows a failed refresh', async () => {
    const { module, eventBus, scheduler, stateGates, res, log } = setup();
    stateGates.getCurrentGates.mockRejectedValueOnce(Object.assign(new Error('down'), { code: 'POLICY_UNAVAILABLE' }));
    eventBus.publish('state-gates', gateEnvelope(1));
    await flush(); await scheduler.runWindow();
    expect(res.messages('state')).toHaveLength(0);
    expect(log.error).toHaveBeenCalledWith('home-assistant-bridge.refresh.failed', expect.objectContaining({ householdId: 'home', code: 'POLICY_UNAVAILABLE' }));
    module.dispose();
  });

  it('pushes an outbound trigger, and drops one that came from Home Assistant', async () => {
    const { module, eventBus, res } = setup();
    eventBus.publish('trigger:livingroom:nfc', fired());
    await flush();
    eventBus.publish('trigger:livingroom:nfc', fired({ transport: 'home-assistant' }));
    await flush();
    const triggers = res.messages('trigger');
    expect(triggers).toHaveLength(1);
    expect(triggers[0]).toMatchObject({ type: 'trigger', uniqueId: 'trigger__livingroom__nfc__04a1', data: { location: 'livingroom', type: 'nfc', value: '04a1' } });
    module.dispose();
  });

  it('runs one refresh at a time, and exactly one more for events that arrived during it', async () => {
    const { module, eventBus, scheduler, stateGates } = setup();
    let release;
    stateGates.getCurrentGates.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    for (const n of [1, 2, 3]) {
      eventBus.publish('state-gates', gateEnvelope(n));
      await flush();
      await scheduler.runWindow();
    }
    expect(stateGates.getCurrentGates).toHaveBeenCalledTimes(1);
    release({ currentRevision: 1, definitions: [], items: [] });
    await flush();
    expect(scheduler.pending()).toBe(1);
    await scheduler.runWindow();
    expect(stateGates.getCurrentGates).toHaveBeenCalledTimes(2);
    await scheduler.runWindow();
    expect(stateGates.getCurrentGates).toHaveBeenCalledTimes(2);
    module.dispose();
  });

  it('releases a refresh that does not answer within the timeout', async () => {
    const { module, eventBus, scheduler, stateGates, log } = setup();
    stateGates.getCurrentGates.mockImplementationOnce(() => new Promise(() => {}));
    eventBus.publish('state-gates', gateEnvelope(1));
    await flush(); await scheduler.runWindow();
    expect(scheduler.pending(10_000)).toBe(1);
    await scheduler.runTimeouts();
    expect(log.error).toHaveBeenCalledWith('home-assistant-bridge.refresh.failed', expect.objectContaining({ code: 'REFRESH_TIMEOUT' }));
    eventBus.publish('state-gates', gateEnvelope(2));
    await flush(); await scheduler.runWindow();
    expect(stateGates.getCurrentGates).toHaveBeenCalledTimes(2);
    module.dispose();
  });

  it('dispose cancels the timeout of a refresh still in flight', async () => {
    const { module, eventBus, scheduler, stateGates, log } = setup();
    stateGates.getCurrentGates.mockImplementationOnce(() => new Promise(() => {}));
    eventBus.publish('state-gates', gateEnvelope(1));
    await flush(); await scheduler.runWindow();
    expect(scheduler.pending(10_000)).toBe(1);
    expect(module.diagnostics.inFlightReads()).toBe(1);
    module.dispose();
    await flush();
    expect(scheduler.pending(10_000)).toBe(0);
    expect(module.diagnostics.inFlightReads()).toBe(0);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('holds nothing for a state read once it has settled', async () => {
    const { module, eventBus, scheduler } = setup();
    for (const n of [1, 2, 3, 4]) {
      eventBus.publish('state-gates', gateEnvelope(n));
      await flush(); await scheduler.runWindow();
      await flush();
    }
    expect(module.diagnostics.inFlightReads()).toBe(0);
    expect(scheduler.pending(10_000)).toBe(0);
    module.dispose();
  });

  it('does no work for a household with no Home Assistant connected', async () => {
    const { module, eventBus, scheduler, stateGates, exposureLoad } = setup({ attach: false });
    eventBus.publish('state-gates', gateEnvelope(1));
    eventBus.publish('trigger:livingroom:nfc', fired());
    await flush(); await scheduler.runWindow();
    expect(scheduler.pending()).toBe(0);
    expect(stateGates.getCurrentGates).not.toHaveBeenCalled();
    expect(exposureLoad).not.toHaveBeenCalled();
    module.dispose();
  });

  it('sends full state to the first client after a time with none', async () => {
    const { module, eventBus, scheduler, res, detach, connect } = setup();
    eventBus.publish('state-gates', gateEnvelope(1));
    await flush(); await scheduler.runWindow();
    expect(res.messages('state')).toHaveLength(1);
    detach();
    eventBus.publish('state-gates', gateEnvelope(2));
    await flush(); await scheduler.runWindow();
    const later = fakeRes();
    connect(later);
    eventBus.publish('state-gates', gateEnvelope(3));
    await flush(); await scheduler.runWindow();
    const states = later.messages('state');
    expect(states).toHaveLength(1);
    expect(Object.keys(states[0].entities)).toEqual([GATE_UID]);
    module.dispose();
  });

  it('warns and skips trigger pushes on a bus without subscribePattern', () => {
    const { module, log } = setup({ pattern: false });
    expect(log.warn).toHaveBeenCalledWith('home-assistant-bridge.triggers.unavailable', expect.any(Object));
    module.dispose();
  });

  it('dispose unsubscribes, cancels a pending refresh and closes the hub', async () => {
    const { module, eventBus, scheduler, res } = setup();
    eventBus.publish('state-gates', gateEnvelope(1));
    await flush();
    expect(scheduler.pending()).toBe(1);
    module.dispose();
    expect(eventBus.listeners()).toBe(0);
    expect(scheduler.pending()).toBe(0);
    expect(res.end).toHaveBeenCalled();
    expect(module.hub.isConnected('p1')).toBe(false);
  });

  it('mounts the HA and admin routes on one router, with the trigger and subject candidates', async () => {
    const { module } = setup();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.householdId = 'home'; if (req.get('x-test-admin')) req.user = { roles: ['admin'] }; next(); });
    app.use('/api/v1/home-assistant', module.router);
    expect((await request(app).get('/api/v1/home-assistant/manifest')).status).toBe(401);
    const r = await request(app).get('/api/v1/home-assistant/admin/candidates').set('x-test-admin', '1').expect(200);
    expect(r.body).toEqual({
      gates: [{ id: GATE.id, subjectKinds: ['learner'] }],
      subjects: [{ kind: 'learner', id: 'user_4' }],
      triggers: [{ location: 'livingroom', type: 'nfc', value: '04a1', label: 'Tag' }],
    });
    const code = await request(app).post('/api/v1/home-assistant/admin/pairings/code').set('x-test-admin', '1').expect(200);
    const paired = await request(app).post('/api/v1/home-assistant/pair').send({ code: code.body.code, label: 'HA' }).expect(200);
    expect(fs.existsSync(path.join(directory, 'home', 'home-assistant-bridge/pairings.yml'))).toBe(true);
    await request(app).get('/api/v1/home-assistant/state').set('Authorization', `Bearer ${paired.body.token}`).expect(200);
    module.dispose();
  });

  describe('boundary timer', () => {
    // The fake evaluation's period ends at 10_000 and the clock starts at 5_000.
    const refreshOnce = async ({ eventBus, scheduler }, n = 1) => {
      eventBus.publish('state-gates', gateEnvelope(n));
      await flush(); await scheduler.runWindow();
      await flush();
    };

    it('arms one timer at the next period end, replaced on each refresh', async () => {
      const ctx = setup();
      await refreshOnce(ctx, 1);
      expect(ctx.scheduler.pending(5_000)).toBe(1);
      ctx.setNow(6_000);
      await refreshOnce(ctx, 2);
      expect(ctx.scheduler.pending(5_000)).toBe(0);
      expect(ctx.scheduler.pending(4_000)).toBe(1);
      expect(ctx.module.diagnostics.boundaryTimers()).toBe(1);
      ctx.module.dispose();
    });

    it('refreshes when the period ends, with no state-gates event, and reports the gate unavailable', async () => {
      const ctx = setup();
      await refreshOnce(ctx);
      expect(ctx.res.messages('state')[0].entities[GATE_UID]).toMatchObject({ available: true });
      ctx.setNow(10_000);
      await ctx.scheduler.runDelay(5_000);
      expect(ctx.scheduler.pending()).toBe(1);
      await ctx.scheduler.runWindow();
      expect(ctx.stateGates.getCurrentGates).toHaveBeenCalledTimes(2);
      const states = ctx.res.messages('state');
      expect(states).toHaveLength(2);
      expect(states[1].entities[GATE_UID]).toMatchObject({ on: false, available: false });
      expect(ctx.module.diagnostics.boundaryTimers()).toBe(0);
      ctx.module.dispose();
    });

    it('re-arms instead of refreshing when it fires before the boundary', async () => {
      const ctx = setup();
      await refreshOnce(ctx);
      ctx.setNow(9_000);
      await ctx.scheduler.runDelay(5_000);
      expect(ctx.scheduler.pending()).toBe(0);
      expect(ctx.scheduler.pending(1_000)).toBe(1);
      ctx.module.dispose();
    });

    it('does nothing and drops the timer once the last client has gone', async () => {
      const ctx = setup();
      await refreshOnce(ctx);
      ctx.detach();
      ctx.setNow(10_000);
      await ctx.scheduler.runDelay(5_000);
      expect(ctx.scheduler.pending()).toBe(0);
      expect(ctx.stateGates.getCurrentGates).toHaveBeenCalledTimes(1);
      expect(ctx.module.diagnostics.boundaryTimers()).toBe(0);
      ctx.module.dispose();
    });

    it('is cancelled on dispose', async () => {
      const ctx = setup();
      await refreshOnce(ctx);
      expect(ctx.scheduler.pending(5_000)).toBe(1);
      ctx.module.dispose();
      expect(ctx.scheduler.pending(5_000)).toBe(0);
      expect(ctx.module.diagnostics.boundaryTimers()).toBe(0);
    });
  });
});
