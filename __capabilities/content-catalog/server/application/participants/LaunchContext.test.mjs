import { describe, it, expect } from 'vitest';
import { LaunchContext } from './LaunchContext.mjs';
import { ItemTypeRegistry } from './ItemTypeRegistry.mjs';
import { MemoryLaunchRepository } from './launch/MemoryLaunchRepository.mjs';
import { RESERVATION_TTL_MS } from '../../domain/launch/launchPolicy.mjs';

const ITEM_TYPE = { id: 'item-type-a', version: 1 };
const participant = { key: 'user:parent-1', participant_id: 'parent-1', identity: { kind: 'user', id: 'parent-1' }, display: { name: 'Parent 1', avatar: null } };
const target = { kind: 'app', appId: ITEM_TYPE.id, participantConsumer: { ...ITEM_TYPE } };
const ref = { schema: 'participant-launch-ref/v1', provider: 'source-a', ref: 'opaque' };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A launch context over a memory repository, a clock the test moves, and an item type that counts its begins. */
function setup({ lifetime = null, resumeAcross = false } = {}) {
  const state = { failNext: false, begins: [], resumable: [], settings: {} };
  let now = new Date('2030-01-06T18:00:00Z');
  const launcher = {
    ...ITEM_TYPE,
    targets: [{ action: 'open', kind: 'app', appId: ITEM_TYPE.id }],
    describe: () => ({ participantRequirement: 'required', minParticipants: 1, maxParticipants: 9, selectorSupport: ['all'] }),
    prepareSetup: async ({ settings }) => ({
      schema: 'participant-prepared-setup/v1', consumer: { ...ITEM_TYPE }, setup: { schema: 'a/v1', data: { settings } },
      preview: { schema: 'p/v1', data: {} }, artifacts: [], confirmation: 'none',
    }),
    begin: async ({ snapshot, executionKey }) => {
      state.begins.push({ launchId: snapshot.launch_id, executionKey });
      if (state.gate) await state.gate;
      if (state.failNext) {
        state.failNext = false;
        throw Object.assign(new Error('item type unavailable'), { code: 'consumer_unavailable' });
      }
      return {
        schema: 'participant-launch-result/v1', kind: 'ready', launch_id: snapshot.launch_id, consumer: snapshot.consumer,
        snapshot_hash: snapshot.snapshot_hash, participant_context: snapshot.participant_context,
        output: { schema: 'a-result/v1', data: {} }, runtime_ref: { provider: 'runtime-a', id: `game-of-${executionKey.slice(0, 8)}` },
      };
    },
    findResumable: async ({ receipts }) => receipts.filter((r) => state.resumable.includes(r.launch_id)).map((r) => ({ launch_id: r.launch_id, runtime_ref: r.runtime_ref, label: 'Resume' })),
    resume: async ({ snapshot, receipt }) => receipt.result,
  };
  const registry = new ItemTypeRegistry();
  registry.register({ consumer: launcher });
  const launched = [];
  const provider = {
    id: 'source-a',
    authorizeAccess: async () => { if (state.accessGate) await state.accessGate(); return { scope_key: 'scope-a', occurrence_key: 'occurrence-a', resume_key: 'item-a', resume_across: resumeAcross }; },
    resolve: async () => ({
      scope: { provider: 'source-a', id: 'occurrence-a', revision: 1 }, roster: [participant], selector: { schema: 'participant-selector/v1', mode: 'all' },
      action: 'open', target, consumer: { ...ITEM_TYPE }, settings: state.settings, returnTo: { kind: 'content', content_id: 'list:a', item_uid: 'item-a' },
    }),
    itemLaunched: async (value) => { launched.push(value); },
    launchLifetime: async () => lifetime,
  };
  const lines = [];
  const logger = { info: (event, data) => lines.push(['info', event, data]), warn: (event, data) => lines.push(['warn', event, data]), error() {} };
  const repository = new MemoryLaunchRepository();
  let keys = 0;
  const context = new LaunchContext({
    registry, providers: [provider], resolveDirectTarget: async (input) => input.target, logger, repository,
    clock: () => now, retentionMinimumMs: 24 * 60 * 60 * 1000, newExecutionKey: () => `key-${String(++keys).padStart(8, '0')}`,
  });
  return {
    context, repository, state, launched, lines,
    advance: (ms) => { now = new Date(now.getTime() + ms); },
    begin: (requestId, intent = 'open') => context.begin({ ref, action: 'open', requestId, intent, viewer: {} }),
    states: async () => (await repository.all()).sort((a, b) => a.attempt - b.attempt).map((launch) => launch.state),
    /** The id of a scope's attempt `n`. */
    idOf: async (n) => (await repository.all()).find((launch) => launch.attempt === n)?.id,
  };
}

describe('the launch context (Phase 9)', () => {
  it('an error after reserve writes failed and the next tap begins a new attempt', async () => {
    const rig = setup();
    rig.state.failNext = true;
    await expect(rig.begin('tap-1')).rejects.toMatchObject({ code: 'consumer_unavailable' });
    expect(await rig.states()).toEqual(['failed']);
    // The same request again, and a new tap: each begins a new attempt; the failed one is never reused.
    const retried = await rig.begin('tap-1');
    expect(retried.kind).toBe('ready');
    expect(retried.launch_id).toBe(await rig.idOf(2));
    expect(await rig.states()).toEqual(['failed', 'started']);
    expect(rig.state.begins.map((b) => b.launchId)).toEqual([await rig.idOf(1), await rig.idOf(2)]);
  });

  it('reuse only a started launch with an equal payload digest', async () => {
    const rig = setup();
    const first = await rig.begin('phone');
    const second = await rig.begin('tv');
    expect(second.launch_id).toBe(first.launch_id);
    expect(rig.state.begins).toHaveLength(1);
    // Other parameters: another payload digest, so a new attempt.
    rig.state.settings = { rounds: 3 };
    const changed = await rig.begin('tablet');
    expect(changed.launch_id).not.toBe(first.launch_id);
    // A tap after the start is not a second device: it begins anew (nothing is resumable).
    rig.advance(1000);
    const later = await rig.begin('later');
    expect(later.launch_id).not.toBe(changed.launch_id);
    // `new` never reuses.
    const fresh = await rig.begin('fresh', 'new');
    expect(fresh.launch_id).not.toBe(later.launch_id);
    expect(rig.state.begins).toHaveLength(4);
  });

  it('two concurrent opens admit one launch', async () => {
    const rig = setup();
    const [phone, tv] = await Promise.all([rig.begin('phone'), rig.begin('tv')]);
    expect(tv.launch_id).toBe(phone.launch_id);
    expect(rig.state.begins).toHaveLength(1);
  });

  it('a second device that tapped while the launch was being begun shares it, even when the begin takes a while', async () => {
    const rig = setup();
    let release;
    rig.state.gate = new Promise((resolve) => { release = resolve; });
    const phone = rig.begin('phone');
    await settle();
    rig.advance(5000);
    const tv = rig.begin('tv');
    await settle();
    rig.advance(5000);
    release();
    expect((await tv).launch_id).toBe((await phone).launch_id);
    expect(rig.state.begins).toHaveLength(1);
  });

  it('a tap that arrived during the begin shares it even when its own access check is slow (a loaded host)', async () => {
    const rig = setup();
    let release;
    rig.state.gate = new Promise((resolve) => { release = resolve; });
    const phone = rig.begin('phone');
    await settle();
    // The tv taps while the phone's game is being begun, but its access check finishes only after the start.
    let accessDone;
    const slowAccess = new Promise((resolve) => { accessDone = resolve; });
    rig.state.accessGate = () => slowAccess;
    rig.advance(1000);
    const tv = rig.begin('tv');
    rig.state.accessGate = null;
    rig.advance(1000);
    release();
    await phone;
    rig.advance(5000);
    accessDone();
    expect((await tv).launch_id).toBe((await phone).launch_id);
    expect(rig.state.begins).toHaveLength(1);
  });

  it('a re-tap after the start goes through the item type: resume when it says the game is live, else a new attempt', async () => {
    const rig = setup();
    const first = await rig.begin('tap-1');
    rig.advance(1000);
    // The item type says the game is still live: the re-tap is offered it back, not silently re-entered.
    rig.state.resumable = [first.launch_id];
    const live = await rig.begin('tap-2');
    expect(live.kind).toBe('resume_available');
    expect(live.choices.map((c) => c.launch_id)).toEqual([first.launch_id]);
    // The child backed out before anyone played: nothing resumable, so the re-tap is a new game.
    rig.state.resumable = [];
    const again = await rig.begin('tap-3');
    expect(again.launch_id).not.toBe(first.launch_id);
    expect(rig.state.begins).toHaveLength(2);
  });

  it('launch ids are unique across a wiped store: a stale tab cannot complete the new game', async () => {
    const before = setup();
    const old = await before.begin('tap-1');
    // A redeploy wipes the store; the same scope's first attempt is begun again.
    const after = setup();
    after.context.beginLaunch.newExecutionKey = () => 'key-after-redeploy';
    const fresh = await after.begin('tap-1');
    expect((await after.repository.all())[0].attempt).toBe(1);
    expect(fresh.launch_id).not.toBe(old.launch_id);
    expect(await after.context.complete({ launchId: old.launch_id, result: null })).toEqual({ completed: false, reason: 'launch_not_found' });
    expect(await after.states()).toEqual(['started']);
  });

  it('a stale reserved launch expires and is never reused', async () => {
    const rig = setup();
    // A process that died mid-begin leaves its launch reserved.
    const hang = rig.context.beginLaunch.run.bind(rig.context.beginLaunch);
    rig.context.beginLaunch.run = async () => { throw Object.assign(new Error('process died'), { code: 'crash' }); };
    const failed = rig.context.beginLaunch.failed.bind(rig.context.beginLaunch);
    rig.context.beginLaunch.failed = async () => {};
    await expect(rig.begin('tap-1')).rejects.toMatchObject({ code: 'crash' });
    rig.context.beginLaunch.run = hang;
    rig.context.beginLaunch.failed = failed;
    expect(await rig.states()).toEqual(['reserved']);
    expect(await rig.context.activity.isBeingLaunched({ occurrenceKey: 'occurrence-a' })).toBe(true);
    rig.advance(RESERVATION_TTL_MS + 1000);
    expect(await rig.context.activity.isBeingLaunched({ occurrenceKey: 'occurrence-a' })).toBe(false);
    const next = await rig.begin('tap-1');
    expect(next.launch_id).toBe(await rig.idOf(2));
    expect(await rig.states()).toEqual(['expired', 'started']);
    expect(rig.lines).toContainEqual(['info', 'participant.launch.expired', expect.objectContaining({ launchId: await rig.idOf(1), reason: 'stale_reservation' })]);
  });

  it('ExpireLaunches expires a stale reservation without a tap', async () => {
    const rig = setup();
    rig.context.beginLaunch.run = async () => { throw Object.assign(new Error('process died'), { code: 'crash' }); };
    rig.context.beginLaunch.failed = async () => {};
    await expect(rig.begin('tap-1')).rejects.toThrow();
    rig.advance(RESERVATION_TTL_MS + 1000);
    expect((await rig.context.expire()).expired).toEqual([await rig.idOf(1)]);
    expect(await rig.states()).toEqual(['expired']);
  });

  it('begin is idempotent per request id and ItemLauncher.begin per launch id', async () => {
    const rig = setup();
    const first = await rig.begin('tap-1');
    const again = await rig.begin('tap-1');
    expect(again).toEqual(first);
    expect(rig.state.begins).toHaveLength(1);
    // A request whose begin was interrupted while reserved (the process restarted) is begun
    // again on the same launch id, with the same execution key, so the item type creates the same runtime.
    const repository = rig.repository;
    const [launch] = await repository.all();
    const record = launch.toRecord();
    await repository.save((await import('../../domain/launch/Launch.mjs')).Launch.fromRecord({ ...record, state: 'reserved', result: null, runtimeRef: null, startedAt: null }));
    const resumed = await rig.begin('tap-1');
    expect(resumed.launch_id).toBe(first.launch_id);
    expect(rig.state.begins).toHaveLength(2);
    expect(rig.state.begins[1]).toEqual(rig.state.begins[0]);
    expect(resumed.runtime_ref).toEqual(first.runtime_ref);
    await expect(rig.context.begin({ ref, action: 'open', requestId: 'tap-1', intent: 'new', viewer: {} })).rejects.toMatchObject({ code: 'idempotency_conflict' });
  });

  it('ItemLaunched is published when a launch starts, once', async () => {
    const rig = setup();
    await rig.begin('tap-1');
    await rig.begin('tap-1');
    await rig.begin('tap-2');
    await settle();
    expect(rig.launched).toEqual(['opaque']);
  });

  it('CompleteLaunch completes once', async () => {
    const rig = setup();
    const started = await rig.begin('tap-1');
    expect(await rig.context.complete({ launchId: started.launch_id, result: { score: 1 } })).toEqual({ completed: true });
    expect(await rig.context.complete({ launchId: started.launch_id, result: { score: 2 } })).toEqual({ completed: false, reason: 'already_completed' });
    const [launch] = await rig.repository.all();
    expect(launch.state).toBe('completed');
    expect(launch.completion).toEqual({ score: 1 });
    // A completed launch is not reused: the next tap begins anew.
    const next = await rig.begin('tap-2');
    expect(next.launch_id).not.toBe(started.launch_id);
  });

  it('a completion for a launch the context never saw (begun before a redeploy) is answered, not refused', async () => {
    const rig = setup();
    expect(await rig.context.complete({ launchId: 'al_0123', result: null })).toEqual({ completed: false, reason: 'launch_not_found' });
  });

  it('offers a resumable started launch on inspect and resumes it by launch id', async () => {
    const rig = setup();
    const started = await rig.begin('tap-1');
    rig.state.resumable = [started.launch_id];
    rig.advance(1000);
    const options = await rig.context.inspect({ ref, action: 'open', viewer: {} });
    expect(options.choices.map((c) => c.launch_id)).toEqual([started.launch_id]);
    expect((await rig.begin('tap-2')).kind).toBe('resume_available');
    const resumed = await rig.context.resume({ ref, action: 'open', launchId: started.launch_id, viewer: {} });
    expect(resumed.launch_id).toBe(started.launch_id);
    expect(resumed.return_to).toEqual({ kind: 'content', content_id: 'list:a', item_uid: 'item-a' });
    await expect(rig.context.resume({ ref, action: 'open', launchId: 'la_unknown', viewer: {} })).rejects.toMatchObject({ code: 'launch_not_found' });
  });

  it('removes a launch past its retention, as its source tells it', async () => {
    const rig = setup({ lifetime: { closedAt: new Date('2030-01-07T03:00:00Z'), nextRolloverAt: null, resumeAcrossOccurrences: false } });
    const started = await rig.begin('tap-1');
    expect((await rig.context.expire()).removed).toEqual([]);
    rig.advance(2 * 24 * 60 * 60 * 1000);
    expect((await rig.context.expire()).removed).toEqual([started.launch_id]);
    expect(await rig.repository.all()).toEqual([]);
  });

  it('a source that resumes across occurrences is warned once: launch records do not survive a redeploy', async () => {
    const rig = setup({ resumeAcross: true });
    await rig.begin('tap-1');
    await rig.context.inspect({ ref, action: 'open', viewer: {} });
    expect(rig.lines.filter(([, event]) => event === 'participant.launch.resume_not_durable')).toHaveLength(1);
  });
});
