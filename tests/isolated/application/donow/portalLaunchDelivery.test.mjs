// A Portal launch is kept until the Portal ACKs it (2026-12-16 incident): the
// Portal can ask for it on reconnect, and an unACKed launch releases the tap
// debounce so the child's retap goes through.
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import { PendingScreenLaunches } from "../../../../__app_modules/household/donow/server/application/PendingScreenLaunches.mjs";
import { PortalSurface } from "../../../../__app_modules/household/donow/server/application/surfaces/PortalSurface.mjs";
import { createDoNowRouter } from "../../../../__app_modules/household/donow/server/api/donow.mjs";
import { makePrintAgendaHandler } from "../../../../__app_modules/learning/school/server/composition/learnerCardActions.mjs";
import { createLearnerActions } from "../../../../__capabilities/device-dispatch/server/application/learnerActions.mjs";
import { TriggerDispatchService } from "../../../../__capabilities/device-dispatch/server/application/TriggerDispatchService.mjs";

const silent = { warn() {}, info() {}, error() {}, debug() {} };
const TARGET = { kind: 'program', program: 'gratitude' };

function portalWith(registry) {
  const sent = [];
  const surface = new PortalSurface({
    schoolLauncher: { launchSchool: (msg) => sent.push(msg) },
    pendingLaunches: registry, screenId: 'portal', logger: silent,
  });
  return { surface, sent };
}

describe('PendingScreenLaunches + PortalSurface', () => {
  it('a dispatched launch carries an id and stays pending until ACKed', async () => {
    let now = 1_000;
    const registry = new PendingScreenLaunches({ clock: () => now, newId: () => 'L1' });
    const { surface, sent } = portalWith(registry);

    const out = await surface.dispatch({ action: { target: TARGET }, learnerId: 'kid' });
    expect(out).toEqual({ dispatched: true, launchId: 'L1' });
    expect(sent[0]).toMatchObject({ learnerId: 'kid', target: TARGET, launchId: 'L1' });
    expect(registry.pending('portal')).toMatchObject({ launchId: 'L1', learnerId: 'kid', target: TARGET });

    expect(registry.acknowledge({ screenId: 'portal', launchId: 'L1' })).toBe(true);
    expect(registry.pending('portal')).toBeNull();
  });

  it('an unACKed launch goes stale after the TTL', () => {
    let now = 0;
    const registry = new PendingScreenLaunches({ ttlMs: 90_000, clock: () => now });
    registry.record({ screenId: 'portal', learnerId: 'kid', target: TARGET });
    now = 89_000; expect(registry.pending('portal')).not.toBeNull();
    now = 91_000; expect(registry.pending('portal')).toBeNull();
  });

  it('awaitAcknowledgement: true on ACK, false on timeout, null when nothing went to the screen', async () => {
    const registry = new PendingScreenLaunches({ newId: () => 'L2' });
    expect(await registry.awaitAcknowledgement({ screenId: 'portal', learnerId: 'kid', since: 0, timeoutMs: 10 })).toBeNull();
    registry.record({ screenId: 'portal', learnerId: 'kid', target: TARGET });
    const waiting = registry.awaitAcknowledgement({ screenId: 'portal', learnerId: 'kid', since: 0, timeoutMs: 1_000 });
    registry.acknowledge({ screenId: 'portal', launchId: 'L2' });
    expect(await waiting).toBe(true);

    const reg2 = new PendingScreenLaunches();
    reg2.record({ screenId: 'portal', learnerId: 'kid', target: TARGET });
    expect(await reg2.awaitAcknowledgement({ screenId: 'portal', learnerId: 'kid', since: 0, timeoutMs: 20 })).toBe(false);
  });
});

describe('DoNow router — pending launch and ACK', () => {
  async function serve(registry) {
    const app = express();
    app.use('/donow', createDoNowRouter({
      service: { dispatch: vi.fn(), listSurfaces: () => [] }, approvals: {},
      authenticateApproval: () => ({ ok: true }), logger: silent,
      portalLaunches: registry, portalScreenId: 'portal',
    }));
    const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    const base = `http://127.0.0.1:${server.address().port}/donow`;
    return { base, close: () => new Promise((r) => server.close(r)) };
  }

  it('answers only the Portal, and an ACK clears it', async () => {
    const registry = new PendingScreenLaunches({ newId: () => 'L3' });
    registry.record({ screenId: 'portal', learnerId: 'kid', target: TARGET });
    const { base, close } = await serve(registry);
    try {
      const other = await (await fetch(`${base}/portal/pending-launch`, { headers: { 'X-Dayside-Device': 'fleet:office' } })).json();
      expect(other.launch).toBeNull();
      const anon = await (await fetch(`${base}/portal/pending-launch`)).json();
      expect(anon.launch).toBeNull();

      const mine = await (await fetch(`${base}/portal/pending-launch`, { headers: { 'X-Dayside-Device': 'fleet:portal' } })).json();
      expect(mine.launch).toMatchObject({ launchId: 'L3', learnerId: 'kid', target: TARGET });

      const ack = await (await fetch(`${base}/portal/launch-ack`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dayside-Device': 'fleet:portal' },
        body: JSON.stringify({ launchId: 'L3', via: 'replay' }),
      })).json();
      expect(ack).toEqual({ ok: true, current: true });
      expect(registry.pending('portal')).toBeNull();
    } finally { await close(); }
  });
});

// The REAL handler through the REAL trigger debounce: the incident's retap.
describe('print-agenda — an undelivered program launch does not hold the debounce', () => {
  const registryCfg = {
    nfc: {
      locations: { study: { target: 'portal', action: 'play-next', learner_action: 'print-agenda', auth_token: null, notify_unknown: null, defaults: {} } },
      tags: { '04f00000000006': { global: { school_learner: 'kid' }, overrides: {} } },
    },
  };
  function service(learnerActions) {
    return new TriggerDispatchService({
      createDispatchId: () => 'd', scheduler: { after: () => () => {} },
      config: registryCfg,
      contentIdResolver: { resolve: () => null },
      wakeAndLoadService: { execute: vi.fn() }, haGateway: { callService: vi.fn() }, deviceService: { get: vi.fn() },
      tagWriter: { recordObserved: vi.fn().mockResolvedValue({}) }, learnerActions, broadcast: vi.fn(), logger: silent,
    });
  }
  function wire({ portalAcks }) {
    const registry = new PendingScreenLaunches();
    const { surface } = portalWith(registry);
    const opened = [];
    const resolvePersonalCard = {
      execute: async ({ learnerId }) => {
        const { launchId } = await surface.dispatch({ action: { target: TARGET }, learnerId });
        opened.push(launchId);
        if (portalAcks) registry.acknowledge({ screenId: 'portal', launchId });
        return { status: 'program_opened', learnerId, programId: 'gratitude', label: 'Gratitude' };
      },
    };
    const learnerActions = createLearnerActions({ logger: silent });
    learnerActions.register('print-agenda', makePrintAgendaHandler({
      resolvePersonalCard, eventBus: { broadcast() {} }, logger: silent, launchAckTimeoutMs: 30,
      launchDelivery: { awaitAcknowledgement: (a) => registry.awaitAcknowledgement({ screenId: 'portal', ...a }) },
    }));
    return { svc: service(learnerActions), opened, registry };
  }

  it('Portal never ACKs (dead socket): the retap goes through, and the launch stays replayable', async () => {
    const { svc, opened, registry } = wire({ portalAcks: false });
    const first = await svc.handleTrigger('study', 'nfc', '04f00000000006');
    expect(first.dispatch).toMatchObject({ status: 'program_opened', delivered: false, retryable: true });
    expect(registry.pending('portal')).not.toBeNull();
    const second = await svc.handleTrigger('study', 'nfc', '04f00000000006');
    expect(second.debounced).toBeUndefined();
    expect(opened).toHaveLength(2);
  });

  it('Portal ACKs: still debounced — a delivered launch keeps the lockout', async () => {
    const { svc, opened } = wire({ portalAcks: true });
    await svc.handleTrigger('study', 'nfc', '04f00000000006');
    const second = await svc.handleTrigger('study', 'nfc', '04f00000000006');
    expect(second.debounced).toBe(true);
    expect(opened).toHaveLength(1);
  });
});
