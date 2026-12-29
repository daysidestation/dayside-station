import { describe, it, expect, beforeEach } from 'vitest';
import { IntakeContainer } from "../../../__app_modules/media/media-library/server/application/intake/IntakeContainer.mjs";
import { IntakeSessionRegistry } from "../../../__app_modules/media/media-library/server/application/intake/IntakeSessionRegistry.mjs";
import { IntakeObserver } from "../../../__app_modules/media/media-library/server/application/intake/runtime/IntakeObserver.mjs";
import { ListIntakeSessions } from "../../../__app_modules/media/media-library/server/application/intake/usecases/ListIntakeSessions.mjs";
import { GetIntakeSession } from "../../../__app_modules/media/media-library/server/application/intake/usecases/GetIntakeSession.mjs";
import { SendIntakeCommand } from "../../../__app_modules/media/media-library/server/application/intake/usecases/SendIntakeCommand.mjs";
import { OpenIntakeStream } from "../../../__app_modules/media/media-library/server/application/intake/usecases/OpenIntakeStream.mjs";
import { FakeAudioIntakeGateway } from "../../../__app_modules/media/media-library/server/application/intake/test/FakeAudioIntakeGateway.mjs";

const settle = () => new Promise((r) => setImmediate(r));

describe('IntakeContainer', () => {
  let gateway, eventPublisher, scheduler, published, deps;

  beforeEach(() => {
    gateway = new FakeAudioIntakeGateway();
    published = [];
    eventPublisher = { publish: (e) => published.push(e) };
    scheduler = { waits: [], wait(ms) { this.waits.push(ms); return new Promise((r) => setImmediate(r)); } };
    deps = { gateway, eventPublisher, scheduler, logger: { debug() {}, info() {}, warn() {} }, clock: () => 1000 };
  });

  it('validates required dependencies', () => {
    expect(() => new IntakeContainer({})).toThrow(/gateway required/);
    expect(() => new IntakeContainer({ gateway: { listSources() {} }, eventPublisher, scheduler })).toThrow(/gateway required/);
    expect(() => new IntakeContainer({ gateway })).toThrow(/eventPublisher/);
    expect(() => new IntakeContainer({ gateway, eventPublisher })).toThrow(/scheduler required/);
  });

  it('builds each getter once', () => {
    const c = new IntakeContainer(deps);
    expect(c.registry).toBeInstanceOf(IntakeSessionRegistry);
    expect(c.observer).toBeInstanceOf(IntakeObserver);
    expect(c.listIntakeSessions).toBeInstanceOf(ListIntakeSessions);
    expect(c.getIntakeSession).toBeInstanceOf(GetIntakeSession);
    expect(c.sendIntakeCommand).toBeInstanceOf(SendIntakeCommand);
    expect(c.openIntakeStream).toBeInstanceOf(OpenIntakeStream);
    for (const key of ['registry', 'observer', 'listIntakeSessions', 'getIntakeSession', 'sendIntakeCommand', 'openIntakeStream']) {
      expect(c[key]).toBe(c[key]);
    }
  });

  it('start() polls through the observer and stop() ends it', async () => {
    const c = new IntakeContainer({ ...deps, observerOptions: { intervalMs: 250 } });
    await c.start();
    await settle();
    await settle();
    await c.stop();
    const calls = gateway.listCalls;
    expect(calls).toBeGreaterThanOrEqual(1);
    expect(scheduler.waits[0]).toBe(250);
    await settle();
    expect(gateway.listCalls).toBe(calls);
  });

  it('stop() before start() is a no-op', async () => {
    await expect(new IntakeContainer(deps).stop()).resolves.toBeUndefined();
  });

  it('sendIntakeCommand triggers a refresh tick that publishes', async () => {
    gateway.setSources([{ id: 'pixel', name: 'Pixel', connected: true, observation: {
      status: 'paused', positionMs: 0, sampledAt: 1000,
      track: { title: 'Clair de Lune', artist: null, album: null, durationMs: null }
    } }]);
    const parked = { wait: () => new Promise(() => {}) };
    const c = new IntakeContainer({ ...deps, scheduler: parked });
    await c.start();
    await settle();                         // first loop tick done, loop parked
    expect(gateway.listCalls).toBe(1);
    await c.sendIntakeCommand.execute('pixel', 'pause');
    expect(gateway.sends).toEqual([{ id: 'pixel', command: 'pause' }]);
    expect(gateway.listCalls).toBe(2);
    expect(published.map((e) => e.type)).toEqual(['intake.session.started']);
    expect(c.listIntakeSessions.execute()).toHaveLength(1);
  });
});
