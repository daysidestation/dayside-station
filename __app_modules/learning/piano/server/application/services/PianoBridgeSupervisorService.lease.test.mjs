// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { PianoBridgeSupervisorService, rungLeaseTtlMs } from './PianoBridgeSupervisorService.mjs';
import { composePianoBridgePush } from '../../domain/bridge/pianoBridgePush.mjs';
import { composePianoSpeakerPush } from '../../domain/bridge/pianoSpeakerPush.mjs';
import { LINK_LADDER } from './PianoLinkRecoveryPolicy.mjs';
import { SPEAKER_LADDER } from './PianoSpeakerRecoveryPolicy.mjs';

const INTERVAL = 30_000;
const DEVICE = 'yellow-room-tablet';
const person = { owner: 'doctor-person', rung: 'L1', startedAt: 1, expiresAt: 2 };
const auto = { owner: 'doctor-auto', rung: 'L1', startedAt: 1, expiresAt: 2 };

/** Link and speaker ladders against a scripted tablet lease. */
function rig({ link = true, speaker = true, fixLinkAt = null, plug = false } = {}) {
  let t = 1_790_000_000_000;
  const state = {
    health: { reachable: true, ble: 'CONNECTED', outVerified: link ? false : true, speaker: speaker ? false : true },
    fixed: false,
    takeAnswer: null,       // null = granted; else the answer take() gives
    readAnswer: { supported: true, lease: null },
    releaseAnswer: { ok: true, released: true },
    linkCycleResult: { ok: true, error: null },
    a2dpResult: { ok: true, error: null },
  };
  const calls = [];
  const logs = [];
  const log = (level) => (event, data) => logs.push({ level, event, data });
  const svc = new PianoBridgeSupervisorService({
    probe: { readHealth: async () => (state.fixed ? { ...state.health, outVerified: true } : state.health) },
    relaunch: async () => ({ ok: true }),
    readPianoPower: async () => 'on',
    notify: async () => {},
    compose: composePianoBridgePush,
    scheduler: { every: () => () => {} },
    clock: { now: () => t },
    logger: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') },
    deviceId: DEVICE,
    location: 'Yellow Room',
    intervalMs: INTERVAL,
    lease: {
      take: async (owner, ttlMs, rung) => {
        calls.push({ call: 'take', owner, ttlMs, rung, at: t });
        return state.takeAnswer ?? { ok: true, lease: { owner, rung } };
      },
      release: async (owner) => { calls.push({ call: 'release', owner, at: t }); return state.releaseAnswer; },
      read: async () => state.readAnswer,
    },
    link: link ? {
      actions: {
        linkCycle: async (settleMs, opts) => {
          calls.push({ call: 'linkCycle', lease: opts?.lease ?? null, at: t });
          if (state.linkCycleResult.ok && fixLinkAt === 'linkCycle') state.fixed = true;
          return state.linkCycleResult;
        },
        probeEcho: async () => ({ echoed: state.fixed, rttMs: null, error: null }),
        activity: async () => ({ busy: false, known: true, doctorFixing: false, verdict: state.verdict ?? null }),
        linkConfig: async () => ({ known: true, drift: [] }),
        restoreLinkConfig: async () => ({ ok: true }),
      },
      adapter: { describe: () => ({ kind: 'none', canReset: false }), reset: async () => ({ ok: true }) },
      plugCycle: plug ? async () => { calls.push({ call: 'instrumentPower', lease: null, at: t }); if (fixLinkAt === 'instrumentPower') state.fixed = true; return { ok: true, error: null }; } : null,
      holdScreen: async () => {},
    } : null,
    speaker: speaker ? {
      actions: {
        a2dpReconnect: async (opts) => { calls.push({ call: 'a2dpReconnect', lease: opts?.lease ?? null, at: t }); return state.a2dpResult; },
        bluetoothCycle: async (ms, opts) => { calls.push({ call: 'btCycle', lease: opts?.lease ?? null, at: t }); return { ok: true, error: null }; },
      },
      plugCycle: null,
      holdScreen: null,
      publish: () => {},
      compose: composePianoSpeakerPush,
    } : null,
  });
  const step = async (n = 1) => { for (let i = 0; i < n; i++) { await svc.tick(); t += INTERVAL; } };
  const events = (name) => logs.filter((l) => l.event === name);
  const names = () => calls.map((c) => c.call);
  return { svc, state, calls, logs, step, events, names, now: () => t };
}

test('lease ttl is the rung duration plus its check window', () => {
  assert.equal(rungLeaseTtlMs(LINK_LADDER[0]), 4_000 + 20_000 + 45_000);
  assert.equal(rungLeaseTtlMs(LINK_LADDER[2]), 10_000 + 20_000 + 90_000);
  assert.equal(rungLeaseTtlMs(SPEAKER_LADDER[0]), 20_000 + 15_000);
});

test('link: takes backend-link before the rung, passes lease= on the tablet call, releases after the check window', async () => {
  const r = rig({ speaker: false, fixLinkAt: 'linkCycle' });
  await r.step(2); // debounce, then the rung
  assert.deepEqual(r.names(), ['take', 'linkCycle']);
  assert.equal(r.calls[0].owner, 'backend-link');
  assert.equal(r.calls[0].rung, 'linkCycle');
  assert.equal(r.calls[0].ttlMs, rungLeaseTtlMs(LINK_LADDER[0]));
  assert.equal(r.calls[1].lease, 'backend-link');
  // The lease is kept while the rung is judged; the echo coming back ends the run and releases.
  await r.step(1);
  assert.equal(r.events('piano.link.recovered').length, 1);
  assert.deepEqual(r.names(), ['take', 'linkCycle', 'release']);
  assert.equal(r.calls[2].owner, 'backend-link');
});

test('link: the lease is not released inside the check window', async () => {
  const r = rig({ speaker: false });
  await r.step(2);
  assert.deepEqual(r.names(), ['take', 'linkCycle']);
  await r.step(1); // 30 s into a 45 s window: still judging
  assert.deepEqual(r.names(), ['take', 'linkCycle']);
});

test('link: a ladder that gives up releases its lease', async () => {
  const r = rig({ speaker: false });
  await r.step(12);
  assert.equal(r.events('piano.link.gave-up').length, 1);
  const last = r.calls.at(-1);
  assert.equal(last.call, 'release');
  assert.equal(r.names().filter((n) => n === 'take').length, r.names().filter((n) => n === 'release').length);
});

test('link: 409 busy defers the rung without counting an attempt, with the holder in the event', async () => {
  const r = rig({ speaker: false, fixLinkAt: 'linkCycle' });
  r.state.takeAnswer = { ok: false, busy: true, lease: auto };
  await r.step(6);
  assert.equal(r.names().includes('linkCycle'), false);
  const deferred = r.events('piano.link.deferred');
  assert.ok(deferred.length >= 3);
  assert.deepEqual([deferred[0].data.reason, deferred[0].data.holder], ['lease', 'doctor-auto']);
  assert.equal(r.events('piano.link.attempt').length, 0);
  assert.equal(r.svc.linkState().rung, 0, 'no rung was used up');
  // The doctor lets go: the first rung runs, and the ladder is still at its start.
  r.state.takeAnswer = null;
  await r.step(1);
  assert.equal(r.names().filter((n) => n === 'linkCycle').length, 1);
  assert.equal(r.events('piano.link.attempt')[0].data.rung, 1);
});

test('link: a doctor-person lease on /doctor backs the ladder off until 2 minutes after its lease ends', async () => {
  const r = rig({ speaker: false, fixLinkAt: 'linkCycle' });
  r.state.readAnswer = { supported: true, lease: person };
  await r.step(4);
  assert.equal(r.names().includes('take'), false, 'no lease taken, no rung run');
  assert.equal(r.events('piano.link.deferred')[0].data.reason, 'person');
  assert.equal(r.events('piano.link.deferred').filter((e) => e.level === 'info').length, 1, 'logged once per back-off at info');
  r.state.readAnswer = { supported: true, lease: null }; // the person is done
  await r.step(2); // 1 minute
  assert.equal(r.names().includes('linkCycle'), false);
  await r.step(4); // past 2 minutes
  assert.equal(r.names().includes('linkCycle'), true);
});

test('link: a silent piano is power-cycled during a person back-off; the Bluetooth rungs stay blocked', async () => {
  const r = rig({ speaker: false, plug: true, fixLinkAt: 'instrumentPower' });
  r.state.verdict = 'piano-silent';
  r.state.readAnswer = { supported: true, lease: null };
  // A person's run just ended: the back-off is on.
  r.state.readAnswer = { supported: true, lease: person };
  await r.step(1);
  r.state.readAnswer = { supported: true, lease: null };
  await r.step(6);
  assert.equal(r.names().includes('linkCycle'), false);
  assert.equal(r.names().includes('instrumentPower'), true);
  assert.equal(r.events('piano.link.attempt')[0].data.reason, 'piano-silent');
});

test('link: a silent piano is not power-cycled while the person is still holding the lease', async () => {
  const r = rig({ speaker: false, plug: true });
  r.state.verdict = 'piano-silent';
  r.state.readAnswer = { supported: true, lease: person };
  await r.step(6);
  assert.equal(r.names().includes('instrumentPower'), false);
  assert.equal(r.names().includes('take'), false);
});

test('link: a person back-off still blocks every rung when the piano is not silent', async () => {
  const r = rig({ speaker: false, plug: true });
  r.state.readAnswer = { supported: true, lease: person };
  await r.step(1);
  r.state.readAnswer = { supported: true, lease: null };
  await r.step(2);
  assert.equal(r.names().includes('take'), false);
});

test('link: a take refused because a person holds the lease starts the 2-minute back-off', async () => {
  const r = rig({ speaker: false });
  r.state.takeAnswer = { ok: false, busy: true, lease: person };
  await r.step(3);
  assert.equal(r.events('piano.link.deferred')[0].data.reason, 'person');
  assert.equal(r.events('piano.link.deferred')[0].data.holder, 'doctor-person');
  r.state.takeAnswer = null;
  await r.step(2); // 1 minute: the person's lease is gone, the back-off is not
  assert.equal(r.names().includes('linkCycle'), false);
});

test('link: a person pre-empting mid-rung (409 on the tablet call) is not an attempt and backs the ladder off', async () => {
  const r = rig({ speaker: false });
  r.state.linkCycleResult = { ok: false, error: 'radio on: busy', busy: true, lease: person };
  await r.step(2);
  assert.equal(r.names().filter((n) => n === 'linkCycle').length, 1);
  assert.equal(r.svc.linkState().rung, 0);
  assert.equal(r.events('piano.link.attempt-result').length, 0);
  assert.equal(r.events('piano.link.deferred')[0].data.reason, 'person');
  r.state.linkCycleResult = { ok: true, error: null };
  await r.step(2);
  assert.equal(r.names().filter((n) => n === 'linkCycle').length, 1, 'still backed off');
});

test('link: a tablet without the lease endpoint (404) is acted on as before', async () => {
  const r = rig({ speaker: false, fixLinkAt: 'linkCycle' });
  r.state.takeAnswer = { ok: false, unsupported: true };
  r.state.readAnswer = { supported: false, lease: null };
  await r.step(3);
  const cycle = r.calls.find((c) => c.call === 'linkCycle');
  assert.ok(cycle);
  assert.equal(cycle.lease, null, 'no lease= when there is no lease');
  assert.equal(r.events('piano.link.deferred').length, 0);
  assert.equal(r.events('piano.link.recovered').length, 1);
  assert.equal(r.names().includes('release'), false);
});

test('speaker: takes backend-speaker before each rung, passes lease=, and releases at the end', async () => {
  const r = rig({ link: false });
  await r.step(2);
  assert.deepEqual(r.names(), ['take', 'a2dpReconnect']);
  assert.equal(r.calls[0].owner, 'backend-speaker');
  assert.equal(r.calls[0].ttlMs, rungLeaseTtlMs(SPEAKER_LADDER[0]));
  assert.equal(r.calls[1].lease, 'backend-speaker');
  r.state.health = { ...r.state.health, speaker: true };
  await r.step(1);
  assert.equal(r.events('piano.speaker.recovered').length, 1);
  assert.equal(r.calls.at(-1).call, 'release');
  assert.equal(r.calls.at(-1).owner, 'backend-speaker');
});

test('speaker: 409 busy defers without counting, then the ladder starts at rung 1', async () => {
  const r = rig({ link: false });
  r.state.takeAnswer = { ok: false, busy: true, lease: auto };
  await r.step(5);
  assert.equal(r.names().includes('a2dpReconnect'), false);
  const d = r.events('piano.speaker.deferred')[0].data;
  assert.deepEqual([d.reason, d.holder, d.rung], ['lease', 'doctor-auto', 1]);
  r.state.takeAnswer = null;
  await r.step(1);
  assert.equal(r.events('piano.speaker.attempt')[0].data.rung, 1);
});

test('speaker: backs off while a doctor-person lease is visible and for 2 minutes after its lease ends', async () => {
  const r = rig({ link: false });
  r.state.readAnswer = { supported: true, lease: person };
  await r.step(4);
  assert.equal(r.names().includes('take'), false);
  assert.equal(r.events('piano.speaker.deferred')[0].data.reason, 'person');
  r.state.readAnswer = { supported: true, lease: null };
  await r.step(2);
  assert.equal(r.names().includes('a2dpReconnect'), false);
  await r.step(4);
  assert.equal(r.names().includes('a2dpReconnect'), true);
});

test('speaker: 404 on the lease endpoint acts as today', async () => {
  const r = rig({ link: false });
  r.state.takeAnswer = { ok: false, unsupported: true };
  await r.step(2);
  assert.equal(r.calls.find((c) => c.call === 'a2dpReconnect').lease, null);
  assert.equal(r.events('piano.speaker.deferred').length, 0);
});

// ── a person's speaker repair ───────────────────────────────────────────────

test('speaker repair: opens an episode now, skipping the debounce, and runs rung 1', async () => {
  const r = rig({ link: false });
  r.state.health = { ...r.state.health, speaker: true };
  const out = await r.svc.startSpeakerRepair(DEVICE);
  assert.equal(out.ok, true);
  assert.equal(out.episode.phase, 'recovering');
  assert.equal(out.episode.rung, 1);
  assert.equal(out.episode.action, 'a2dpReconnect');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(r.names(), ['take', 'a2dpReconnect']);
  assert.equal(r.calls[1].lease, 'backend-speaker');
  const state = r.svc.speakerRepairState();
  assert.equal(state.steps.length, 1);
  assert.deepEqual({ rung: state.steps[0].rung, action: state.steps[0].action, ok: state.steps[0].ok, error: state.steps[0].error },
    { rung: 1, action: 'a2dpReconnect', ok: true, error: null });
  assert.equal(typeof state.steps[0].startedAt, 'number');
});

test('speaker repair: a second request while an episode runs is busy and answers its state', async () => {
  const r = rig({ link: false });
  await r.svc.startSpeakerRepair(DEVICE);
  const again = await r.svc.startSpeakerRepair(DEVICE);
  assert.equal(again.ok, false);
  assert.equal(again.code, 'busy');
  assert.equal(again.episode.phase, 'recovering');
});

test('speaker repair: refused while another owner holds the tablet lease, with no episode left behind', async () => {
  const r = rig({ link: false });
  r.state.takeAnswer = { ok: false, busy: true, lease: auto };
  const out = await r.svc.startSpeakerRepair(DEVICE);
  assert.equal(out.code, 'busy');
  assert.equal(out.reason, 'lease');
  assert.equal(r.svc.speakerRepairState().phase, 'ok');
  assert.equal(r.svc.speakerRepairState().steps.length, 0);
});

test('speaker repair: unknown device and a supervisor without speaker recovery', async () => {
  const r = rig({ link: false });
  assert.deepEqual(await r.svc.startSpeakerRepair('other-tablet'), { ok: false, code: 'unknown_device' });
  const bare = rig({ speaker: false });
  assert.deepEqual(await bare.svc.startSpeakerRepair(DEVICE), { ok: false, code: 'unavailable' });
});

test('speaker repair: the state reports the climb, a recovery, and a give-up', async () => {
  const r = rig({ link: false });
  r.state.a2dpResult = { ok: false, error: 'endpoint-missing' };
  await r.svc.startSpeakerRepair(DEVICE);
  await new Promise((resolve) => setImmediate(resolve));
  let s = r.svc.speakerRepairState();
  assert.deepEqual([s.ok, s.phase, s.rung, s.action], [true, 'recovering', 1, 'a2dpReconnect']);
  assert.deepEqual([s.steps[0].ok, s.steps[0].error], [false, 'endpoint-missing']);
  assert.equal(s.lastResult, null);
  r.state.health = { ...r.state.health, speaker: true };
  await r.step(1);
  s = r.svc.speakerRepairState();
  assert.equal(s.phase, 'ok');
  assert.equal(s.action, null);
  assert.equal(s.lastResult.outcome, 'recovered');
  assert.equal(s.lastResult.ok, true);
});

test('speaker repair: with no plug the ladder gives up after the Bluetooth rungs and says so', async () => {
  const r = rig({ link: false });
  await r.svc.startSpeakerRepair(DEVICE);
  await r.step(12);
  const s = r.svc.speakerRepairState();
  assert.equal(s.phase, 'gave-up');
  assert.deepEqual(s.steps.map((x) => x.action), ['a2dpReconnect', 'btCycle', 'btCycle']);
  assert.equal(s.lastResult.outcome, 'gave-up');
  assert.equal(s.lastResult.ok, false);
});
