import { describe, it, expect } from 'vitest';
import { PhoneFeedbackService } from './PhoneFeedbackService.mjs';

const HOOKS = ['off_hook', 'dial_tone', 'digit', 'on_hook', 'submitted', 'loading', 'connecting', 'success', 'failure', 'clear'];

/** A scheduler whose timers run only when the test says so. */
function manualScheduler() {
  let pending = [];
  return {
    after(ms, fn) {
      const timer = { ms, fn, live: true };
      pending.push(timer);
      return () => { timer.live = false; };
    },
    /** Run every live timer of exactly this delay. */
    fire(ms) {
      const due = pending.filter((t) => t.live && t.ms === ms);
      pending = pending.filter((t) => !due.includes(t));
      for (const t of due) { t.live = false; t.fn(); }
    },
    live: () => pending.filter((t) => t.live).map((t) => t.ms),
  };
}

function setup({ feedback = Object.fromEntries(HOOKS.map((h) => [h, `script.phone_${h}`])), gateway } = {}) {
  const calls = [];
  const scheduler = manualScheduler();
  const warnings = [];
  const service = new PhoneFeedbackService({
    triggerConfig: { phone: { locations: { hall: { target: 'spk', feedback: {
      confirmation_timeout_ms: 5000, cue_duration_ms: 700, ...feedback,
    } } } } },
    actuationGateway: gateway ?? { invokeHomeAction: (service, script, data) => { calls.push({ service, script, ...data.variables }); } },
    scheduler,
    logger: { warn: (event, data) => warnings.push({ event, ...data }) },
  });
  const cues = () => calls.map((c) => c.cue);
  /** Pickup, one key, and the completed dial. */
  const dial = (sessionId = 's1') => {
    service.handleActivity('hall', { type: 'off_hook', sessionId, digitCount: 0 });
    service.handleActivity('hall', { type: 'digit', sessionId, digitCount: 1 });
    service.handleActivity('hall', { type: 'submitted', sessionId, digitCount: 2 });
  };
  /** A dial that resolves to content `action` on `target` and is delivered. */
  const deliver = (action, { target = 'spk', dispatchId = 'd1', sessionId = 's1', accepted = false } = {}) => {
    dial(sessionId);
    service.handleResolved('hall', sessionId, { dispatchId, target, action, kind: 'content' });
    service.handleContentFound('hall', sessionId, { dispatchId });
    service.handleOutcome('hall', sessionId, { ok: true, phoneOutcome: { status: 'delivered', ...(accepted ? { accepted: true } : {}) } });
  };
  return { service, calls, cues, scheduler, warnings, dial, deliver };
}

describe('PhoneFeedbackService — queued dials confirm by what they do', () => {
  // The reported bug: a dial bound to `queue` plays, but the indicator never
  // counted it as started and showed failure at the deadline.
  it('a queue dial that the target reports started ends in success, not failure', () => {
    const { service, cues, scheduler, deliver } = setup();
    deliver('queue');
    service.handleProgress('spk', { dispatchId: 'd1', phase: 'started' });
    scheduler.fire(5000);
    expect(cues()).toEqual(['off_hook', 'digit', 'submitted', 'loading', 'connecting', 'success']);
  });

  it('a queue dial shows loading and connecting like a play dial', () => {
    const { service, cues, dial } = setup();
    dial();
    service.handleResolved('hall', 's1', { dispatchId: 'd1', target: 'spk', action: 'queue', kind: 'content' });
    service.handleContentFound('hall', 's1', { dispatchId: 'd1' });
    expect(cues().slice(-2)).toEqual(['loading', 'connecting']);
  });

  it('a queue dial that the target reports failed ends in failure', () => {
    const { service, cues, deliver } = setup();
    deliver('queue');
    service.handleProgress('spk', { dispatchId: 'd1', phase: 'failed' });
    expect(cues().at(-1)).toBe('failure');
  });

  it('a queue dial with no report by the deadline still fails (it is a play, and plays report)', () => {
    const { cues, scheduler, deliver } = setup();
    deliver('queue');
    scheduler.fire(5000);
    expect(cues().at(-1)).toBe('failure');
  });

  it('a play-next dial succeeds once the target has acknowledged it (queued behind what is playing)', () => {
    const { service, cues, dial } = setup();
    dial();
    service.handleResolved('hall', 's1', { dispatchId: 'd1', target: 'tv', action: 'play-next', kind: 'content' });
    service.handleContentFound('hall', 's1', { dispatchId: 'd1' });
    expect(cues().at(-1)).toBe('connecting');
    service.handleOutcome('hall', 's1', { ok: true, phoneOutcome: { status: 'delivered', accepted: true } });
    expect(cues().at(-1)).toBe('success');
  });

  it('a play-next delivered without an acknowledgement is not success: it waits for a report like play', () => {
    const { service, cues, scheduler, deliver } = setup();
    deliver('play-next', { target: 'tv' });
    expect(cues().at(-1)).toBe('connecting');
    service.handleProgress('tv', { dispatchId: 'd1', phase: 'timeout' });
    scheduler.fire(5000);
    expect(cues().filter((c) => c === 'success' || c === 'failure')).toEqual(['failure']);
  });

  it('an unacknowledged play-next that the target reports started still succeeds', () => {
    const { service, cues, deliver } = setup();
    deliver('play-next', { target: 'tv' });
    service.handleProgress('tv', { dispatchId: 'd1', phase: 'started' });
    expect(cues().at(-1)).toBe('success');
  });

  it('a play-next that is accepted is not turned into failure by a later playback timeout', () => {
    const { service, cues, scheduler, deliver } = setup();
    deliver('play-next', { target: 'tv', accepted: true });
    service.handleProgress('tv', { dispatchId: 'd1', phase: 'timeout' });
    scheduler.fire(5000);
    expect(cues().filter((c) => c === 'success' || c === 'failure')).toEqual(['success']);
  });

  it('a play-next the target refuses (a speaker has no queue) fails at once, with no wait for the deadline', () => {
    const { service, cues, scheduler, dial } = setup();
    dial();
    service.handleResolved('hall', 's1', { dispatchId: 'd1', target: 'spk', action: 'play-next', kind: 'content' });
    service.handleOutcome('hall', 's1', { ok: true, phoneOutcome: { status: 'refused', reason: 'no-queue' } });
    expect(cues().at(-1)).toBe('failure');
    expect(scheduler.live()).toEqual([700]);
  });

  it('a play-next whose playback is reported failed before acceptance fails', () => {
    const { service, cues, dial } = setup();
    dial();
    service.handleResolved('hall', 's1', { dispatchId: 'd1', target: 'tv', action: 'play-next', kind: 'content' });
    service.handleProgress('tv', { dispatchId: 'd1', phase: 'failed' });
    expect(cues().at(-1)).toBe('failure');
  });

  it('a play-next on a screen whose delivery failed fails', () => {
    const { service, cues, dial } = setup();
    dial();
    service.handleResolved('hall', 's1', { dispatchId: 'd1', target: 'tv', action: 'play-next', kind: 'content' });
    service.handleOutcome('hall', 's1', { ok: true, phoneOutcome: { status: 'refused', reason: 'delivery_failed' } });
    expect(cues().at(-1)).toBe('failure');
  });

  it('a play dial still waits for real playback: delivery alone is not success', () => {
    const { cues, scheduler, deliver } = setup();
    deliver('play');
    expect(cues().at(-1)).toBe('connecting');
    scheduler.fire(5000);
    expect(cues().at(-1)).toBe('failure');
  });

  it('a delivery whose target cannot report playback succeeds on acknowledgement instead of failing at the deadline', () => {
    const { service, cues, scheduler, dial } = setup();
    dial();
    service.handleResolved('hall', 's1', { dispatchId: 'd1', target: 'tv', action: 'play', kind: 'content' });
    service.handleOutcome('hall', 's1', { ok: true, phoneOutcome: { status: 'delivered', accepted: true, playbackReport: 'none' } });
    expect(cues().at(-1)).toBe('success');
    scheduler.fire(5000);
    expect(cues().filter((c) => c === 'failure')).toEqual([]);
  });

  it('an unacknowledged delivery that cannot report is not claimed as success', () => {
    const { service, cues, scheduler, dial } = setup();
    dial();
    service.handleResolved('hall', 's1', { dispatchId: 'd1', target: 'tv', action: 'play', kind: 'content' });
    service.handleOutcome('hall', 's1', { ok: true, phoneOutcome: { status: 'delivered', playbackReport: 'none' } });
    expect(cues().at(-1)).toBe('loading');
    scheduler.fire(5000);
    expect(cues().at(-1)).toBe('failure');
  });

  it('an acknowledged delivery for a session that never resolved to content is not success', () => {
    const { service, cues, scheduler, dial } = setup();
    dial();
    service.handleOutcome('hall', 's1', { ok: true, phoneOutcome: { status: 'delivered', accepted: true, playbackReport: 'none' } });
    expect(cues().at(-1)).toBe('submitted');
    scheduler.fire(5000);
    expect(cues().at(-1)).toBe('failure');
  });
});

describe('PhoneFeedbackService — each outcome maps to its cue', () => {
  it('handset activity before the dial cues off_hook, dial_tone and each digit with its count', () => {
    const { service, calls } = setup();
    service.handleActivity('hall', { type: 'off_hook', sessionId: 's1', digitCount: 0 });
    service.handleActivity('hall', { type: 'dial_tone', sessionId: 's1', digitCount: 0 });
    service.handleActivity('hall', { type: 'digit', sessionId: 's1', digitCount: 1 });
    service.handleActivity('hall', { type: 'digit', sessionId: 's1', digitCount: 2 });
    expect(calls.map((c) => [c.cue, c.digit_count, c.script])).toEqual([
      ['off_hook', 0, 'script.phone_off_hook'],
      ['dial_tone', 0, 'script.phone_dial_tone'],
      ['digit', 1, 'script.phone_digit'],
      ['digit', 2, 'script.phone_digit'],
    ]);
    expect(calls.every((c) => c.service === 'script.turn_on')).toBe(true);
    expect(calls.map((c) => c.cue_id)).toEqual(['s1:1', 's1:2', 's1:3', 's1:4']);
  });

  it('hangup before the dial completes cues on_hook, or clear when on_hook is not set', () => {
    const a = setup();
    a.service.handleActivity('hall', { type: 'off_hook', sessionId: 's1', digitCount: 0 });
    a.service.handleActivity('hall', { type: 'on_hook', sessionId: 's1', digitCount: 0 });
    expect(a.cues()).toEqual(['off_hook', 'on_hook']);

    const b = setup({ feedback: { off_hook: 'script.a', clear: 'script.b' } });
    b.service.handleActivity('hall', { type: 'off_hook', sessionId: 's1', digitCount: 0 });
    b.service.handleActivity('hall', { type: 'on_hook', sessionId: 's1', digitCount: 0 });
    expect(b.cues()).toEqual(['off_hook', 'clear']);
  });

  it('loading and connecting carry the confirmation timeout; success and failure carry the cue duration', () => {
    const { service, calls, deliver } = setup();
    deliver('play');
    service.handleProgress('spk', { dispatchId: 'd1', phase: 'started' });
    const expiry = Object.fromEntries(calls.map((c) => [c.cue, c.expires_after_ms]));
    expect(expiry).toMatchObject({ loading: 5000, connecting: 5000, success: 700 });
    expect(expiry.submitted).toBeUndefined();
    expect(calls.find((c) => c.cue === 'digit')).not.toHaveProperty('expires_after_ms');
  });

  it('playback started on the selected target cues success, then clear after the cue duration', () => {
    const { service, cues, scheduler, deliver } = setup();
    deliver('play');
    service.handleProgress('spk', { dispatchId: 'd1', phase: 'started' });
    expect(cues().at(-1)).toBe('success');
    scheduler.fire(700);
    expect(cues().at(-1)).toBe('clear');
  });

  it('a report for another target or another dispatch does not count', () => {
    const { service, cues, deliver } = setup();
    deliver('play');
    service.handleProgress('other', { dispatchId: 'd1', phase: 'started' });
    service.handleProgress('spk', { dispatchId: 'd2', phase: 'started' });
    expect(cues().at(-1)).toBe('connecting');
  });

  it.each([
    ['failed playback', (s) => s.handleProgress('spk', { dispatchId: 'd1', phase: 'failed' })],
    ['timed-out playback', (s) => s.handleProgress('spk', { dispatchId: 'd1', phase: 'timeout' })],
  ])('%s cues failure', (_name, act) => {
    const { service, cues, deliver } = setup();
    deliver('play');
    act(service);
    expect(cues().at(-1)).toBe('failure');
  });

  it.each([
    ['a dial that does not resolve', { ok: false, code: 'TRIGGER_NOT_REGISTERED' }],
    ['a binding outside its window', { ok: false, code: 'CONDITION_NOT_MET' }],
    ['a dispatch that threw', { ok: false, code: 'DISPATCH_FAILED' }],
    ['a debounced dial', { ok: true, debounced: true }],
    ['a refusal', { ok: true, phoneOutcome: { status: 'refused', reason: 'not_allowed' } }],
  ])('%s cues failure straight after submitted', (_name, result) => {
    const { service, cues, dial } = setup();
    dial();
    service.handleOutcome('hall', 's1', result);
    expect(cues()).toEqual(['off_hook', 'digit', 'submitted', 'failure']);
  });

  it('an executed command cues success', () => {
    const { service, cues, dial } = setup();
    dial();
    service.handleResolved('hall', 's1', { dispatchId: 'd1', target: 'spk', action: 'next', kind: 'phone-control' });
    service.handleOutcome('hall', 's1', { ok: true, phoneOutcome: { status: 'executed' } });
    expect(cues()).toEqual(['off_hook', 'digit', 'submitted', 'success']);
  });

  it('the deadline after submission cues failure when nothing confirmed', () => {
    const { cues, scheduler, dial } = setup();
    dial();
    scheduler.fire(5000);
    expect(cues().at(-1)).toBe('failure');
  });

  it('a cancelled dispatch clears without a terminal cue', () => {
    const { service, cues, dial } = setup();
    dial();
    service.handleOutcome('hall', 's1', { ok: true, phoneOutcome: { status: 'refused', reason: 'cancelled' } });
    expect(cues()).toEqual(['off_hook', 'digit', 'submitted', 'clear']);
  });

  it('the first terminal signal wins and a late report cannot overwrite it', () => {
    const { service, cues, scheduler, deliver } = setup();
    deliver('play');
    service.handleProgress('spk', { dispatchId: 'd1', phase: 'failed' });
    service.handleProgress('spk', { dispatchId: 'd1', phase: 'started' });
    scheduler.fire(5000);
    expect(cues().filter((c) => c === 'success' || c === 'failure')).toEqual(['failure']);
  });

  it('hanging up after submission does not clear the indicator', () => {
    const { service, cues, deliver } = setup();
    deliver('play');
    service.handleActivity('hall', { type: 'on_hook', sessionId: 's1', digitCount: 2 });
    service.handleProgress('spk', { dispatchId: 'd1', phase: 'started' });
    expect(cues().slice(-2)).toEqual(['connecting', 'success']);
  });

  it('a new pickup starts a new session and later cues from the old attempt are ignored', () => {
    const { service, cues, deliver } = setup();
    deliver('play');
    service.handleActivity('hall', { type: 'off_hook', sessionId: 's2', digitCount: 0 });
    service.handleProgress('spk', { dispatchId: 'd1', phase: 'started' });
    service.handleOutcome('hall', 's1', { ok: false, code: 'DISPATCH_FAILED' });
    expect(cues().at(-1)).toBe('off_hook');
  });

  it('a reader without feedback hooks, or an unknown location, sends nothing', () => {
    const { service, calls } = setup({ feedback: { confirmation_timeout_ms: 10 } });
    service.handleActivity('hall', { type: 'off_hook', sessionId: 's1', digitCount: 0 });
    service.handleActivity('nowhere', { type: 'off_hook', sessionId: 's1', digitCount: 0 });
    expect(calls).toEqual([]);
  });

  it('a failing script call is logged and never stops the next cue', async () => {
    let n = 0;
    const calls = [];
    const { service, warnings } = setup({ gateway: { invokeHomeAction: (_s, script, data) => {
      calls.push(data.variables.cue);
      if (n++ === 0) throw new Error('ha down');
      return Promise.resolve({ ok: false, error: 'bad' });
    } } });
    service.handleActivity('hall', { type: 'off_hook', sessionId: 's1', digitCount: 0 });
    service.handleActivity('hall', { type: 'digit', sessionId: 's1', digitCount: 1 });
    await Promise.resolve(); await Promise.resolve();
    expect(calls).toEqual(['off_hook', 'digit']);
    expect(warnings.map((w) => [w.event, w.hook, w.error])).toEqual([
      ['phone.feedback.script_failed', 'off_hook', 'ha down'],
      ['phone.feedback.script_failed', 'digit', 'bad'],
    ]);
  });
});
