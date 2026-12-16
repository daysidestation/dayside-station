import { describe, it, expect, vi } from 'vitest';
import { TriggerDispatchService } from './TriggerDispatchService.mjs';
import { PhoneFeedbackService } from './PhoneFeedbackService.mjs';
import { buildTriggerRegistry } from '../adapters/parsers/buildTriggerRegistry.mjs';
import { startPhoneDialInputs, phoneProgressPhase, phoneHubProgress } from '../composition/phoneDial.mjs';

const CUES = ['off_hook', 'submitted', 'loading', 'connecting', 'success', 'failure', 'clear'];

const registry = buildTriggerRegistry({ phone: {
  readers: { hall: {
    target: 'spk', listen: { port: 5514, prefix: '' },
    volume_presets: { low: 20, medium: 45, high: 70 },
    commands: { '0*001': { action: 'volume', preset: 'low' }, '0*003': { action: 'volume', preset: 'high' }, '0*1': { action: 'next' } },
    parameters: [{ name: 'destination', values: { 2: 'tv' } }],
    feedback: { ...Object.fromEntries(CUES.map((c) => [c, `script.phone_${c}`])), confirmation_timeout_ms: 5000, cue_duration_ms: 700 },
  } },
  codes: {
    11: { plex: 101 },
    12: { plex: 102, action: 'queue' },
    13: { plex: 103, action: 'play-next' },
  },
} });

function setup({ load = async () => ({ ok: true }), phoneControl = vi.fn(async () => ({ ok: true })) } = {}) {
  let n = 0;
  const wakeAndLoadService = { execute: vi.fn(load) };
  const service = new TriggerDispatchService({
    config: registry,
    contentIdResolver: { resolve: (id) => (id.startsWith('plex:') ? { source: 'plex' } : null) },
    wakeAndLoadService,
    actuationGateway: undefined,
    phoneTargetAvailable: async () => true,
    phoneControl,
    broadcast: () => {},
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    createDispatchId: () => `d${++n}`,
    scheduler: { after: () => () => {} },
  });
  return { service, wakeAndLoadService, phoneControl };
}

describe('phone dial dispatch — outcomes by action', () => {
  it.each([['11', 'play', { play: 'plex:101' }], ['12', 'queue', { queue: 'plex:102' }], ['13', 'play-next', { 'play-next': 'plex:103', op: 'play-next' }]])(
    'dial %s (%s) is delivered with playback confirmation requested', async (value, action, query) => {
      const { service, wakeAndLoadService } = setup();
      const result = await service.handleTrigger('hall', 'phone', value, { phoneDialId: 'h1' });
      expect(result).toMatchObject({ ok: true, action, phoneOutcome: { status: 'delivered' } });
      expect(result.phoneOutcome).not.toHaveProperty('playbackReport');
      expect(wakeAndLoadService.execute).toHaveBeenCalledWith('spk', expect.objectContaining(query),
        expect.objectContaining({ requirePlaybackConfirmation: true }));
    });

  it('a delivery that says no playback report will follow carries that into phoneOutcome', async () => {
    const { service } = setup({ load: async () => ({ ok: true, playbackReport: 'none' }) });
    const result = await service.handleTrigger('hall', 'phone', '11*2', { phoneDialId: 'h1' });
    expect(result.phoneOutcome).toEqual({ status: 'delivered', playbackReport: 'none' });
  });

  it('a delivery the target acknowledged is marked accepted; an unacknowledged one is not', async () => {
    const acked = setup({ load: async () => ({ ok: true, commandAcknowledged: true, playbackReport: 'watched' }) });
    expect((await acked.service.handleTrigger('hall', 'phone', '13*2', { phoneDialId: 'h1' })).phoneOutcome)
      .toEqual({ status: 'delivered', accepted: true });
    const unacked = setup({ load: async () => ({ ok: true, commandAcknowledged: false }) });
    expect((await unacked.service.handleTrigger('hall', 'phone', '13*2', { phoneDialId: 'h1' })).phoneOutcome)
      .toEqual({ status: 'delivered' });
  });

  it('a speaker refusing play-next is a refusal with its own reason code', async () => {
    const { service } = setup({ load: async () => ({ ok: false, failedStep: 'load', refusal: 'no-queue', error: 'no queue' }) });
    const result = await service.handleTrigger('hall', 'phone', '13', { phoneDialId: 'h1' });
    expect(result.phoneOutcome).toEqual({ status: 'refused', reason: 'no-queue' });
  });
});

describe('phone dial dispatch — controls', () => {
  it.each([['0*001', 20], ['0*003', 70]])('volume preset %s sets the configured level %i on the reader target', async (value, level) => {
    const { service, phoneControl, wakeAndLoadService } = setup();
    const result = await service.handleTrigger('hall', 'phone', value);
    expect(phoneControl).toHaveBeenCalledWith(expect.objectContaining({ target: 'spk', action: 'volume', params: { level } }));
    expect(result.phoneOutcome).toEqual({ status: 'executed' });
    expect(wakeAndLoadService.execute).not.toHaveBeenCalled();
  });

  it('a control the target refuses is refused with that reason', async () => {
    const { service } = setup({ phoneControl: async () => ({ ok: false, refused: true, reason: 'unsupported_control' }) });
    const result = await service.handleTrigger('hall', 'phone', '0*1');
    expect(result.phoneOutcome).toEqual({ status: 'refused', reason: 'unsupported_control' });
  });

  it('a selector cannot be added to a command', async () => {
    const { service, phoneControl } = setup();
    const result = await service.handleTrigger('hall', 'phone', '0*1*2');
    expect(result.ok).toBe(false);
    expect(phoneControl).not.toHaveBeenCalled();
  });
});

describe('phone dial → indicator, end to end', () => {
  function wire(load) {
    const { service } = setup({ load });
    const cues = [];
    const timers = [];
    const feedback = new PhoneFeedbackService({
      triggerConfig: registry,
      actuationGateway: { invokeHomeAction: (_s, _script, data) => { cues.push(data.variables.cue); } },
      scheduler: { after: (ms, fn) => { const t = { ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; } },
      logger: { warn() {} },
    });
    let adapter;
    startPhoneDialInputs({ triggerConfig: registry, triggerDispatchService: service, phoneFeedback: feedback,
      createAdapter: (options) => { adapter = options; return { start() {} }; } });
    const deadline = () => timers.filter((t) => t.live && t.ms === 5000).forEach((t) => { t.live = false; t.fn(); });
    const dial = async (value) => {
      adapter.onActivity({ type: 'off_hook', sessionId: 'h1', digitCount: 0 });
      adapter.onActivity({ type: 'submitted', sessionId: 'h1', digitCount: value.length + 1 });
      return adapter.onCode(value, { sessionId: 'h1' });
    };
    return { feedback, cues, deadline, dial };
  }

  it('a queue dial on a speaker that reports it started lights success, not failure', async () => {
    const { feedback, cues, deadline, dial } = wire(async () => ({ ok: true }));
    const result = await dial('12');
    feedback.handleProgress('spk', { dispatchId: result.dispatchId, phase: 'started' });
    deadline();
    expect(cues).toEqual(['off_hook', 'submitted', 'loading', 'success']);
  });

  it('a play-next dial acknowledged by a screen lights success on acceptance', async () => {
    const { cues, deadline, dial } = wire(async () => ({ ok: true, commandAcknowledged: true, playbackReport: 'watched' }));
    await dial('13*2');
    deadline();
    expect(cues).toEqual(['off_hook', 'submitted', 'loading', 'success']);
  });

  it('a play-next the screen never acknowledged is not lit as success; it fails at the deadline', async () => {
    const { cues, deadline, dial } = wire(async () => ({ ok: true, commandAcknowledged: false, playbackReport: 'watched' }));
    await dial('13*2');
    expect(cues.at(-1)).toBe('loading');
    deadline();
    expect(cues.at(-1)).toBe('failure');
  });

  it('a play-next refused by a speaker lights failure at once', async () => {
    const { cues, dial } = wire(async () => ({ ok: false, refusal: 'no-queue' }));
    await dial('13');
    expect(cues).toEqual(['off_hook', 'submitted', 'loading', 'failure']);
  });

  it('a play dial delivered but never started still fails at the deadline', async () => {
    const { cues, deadline, dial } = wire(async () => ({ ok: true }));
    await dial('11');
    expect(cues.at(-1)).toBe('loading');
    deadline();
    expect(cues.at(-1)).toBe('failure');
  });
});

describe('screen progress → indicator phase', () => {
  it.each([
    [{ step: 'playback', status: 'confirmed' }, 'started'],
    [{ step: 'queue', status: 'confirmed' }, 'started'],
    [{ step: 'playback', status: 'timeout' }, 'timeout'],
    [{ step: 'playback', status: 'failed' }, 'failed'],
    [{ step: 'playback', status: 'cancelled' }, 'failed'],
    [{ step: 'load', status: 'done' }, null],
    [{ step: 'load', status: 'failed' }, null],
    [{ step: 'playback', status: 'running' }, null],
    [{ step: 'playback', status: 'toString' }, null],
  ])('%j → %s', (event, phase) => {
    expect(phoneProgressPhase(event)).toBe(phase);
  });
});

describe('hub status → indicator reports', () => {
  it('reports one entry per speaker slot that carries a dispatch phase, with the prefixed device ID', () => {
    expect(phoneHubProgress({ devices: [
      { color: 'blue', dispatchId: 'd1', dispatchPhase: 'started' },
      { color: 'red', dispatchId: 'd2', dispatchPhase: 'failed' },
      { color: 'grey', dispatchId: 'd3' },
      { color: 'green', dispatchPhase: 'started' },
      { dispatchId: 'd4', dispatchPhase: 'started' },
      null,
    ] }, 'speaker-')).toEqual([
      { target: 'speaker-blue', dispatchId: 'd1', phase: 'started' },
      { target: 'speaker-red', dispatchId: 'd2', phase: 'failed' },
    ]);
  });

  it('a payload with no devices reports nothing', () => {
    expect(phoneHubProgress(undefined, 'speaker-')).toEqual([]);
    expect(phoneHubProgress({ devices: 'x' }, 'speaker-')).toEqual([]);
  });
});
