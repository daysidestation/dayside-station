// @vitest-environment dayside-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppClockOut, APP_CLOCK_DELAY_MS } from './appClockOut.js';
import { createOnboardGmTier } from './tiers/onboardGmTier.js';
import { createVoiceRouter } from './voiceRouter.js';

let calls;
function installApp({ features = ['keep', 'open', 'queue', 'trim'], refuse = [] } = {}) {
  calls = [];
  window.dayside = { piano: { seq: (method, arg) => {
    calls.push({ method, arg: JSON.parse(JSON.stringify(arg || {})) });
    if (refuse.includes(method)) return { ok: false, error: 'refused' };
    if (method === 'seq.status') return features ? { ok: true, features } : { ok: true };
    if (method === 'seq.load') return { ok: true, loaded: true };
    if (method === 'seq.queue') return { ok: true, late: 0 };
    return { ok: true };
  } } };
}
const of = (method) => calls.filter((c) => c.method === method);
const flush = () => new Promise((resolve) => queueMicrotask(resolve));
const sendMidi = () => ({ isConnected: () => true, sendNote: vi.fn(), sendNoteOff: vi.fn(), sendProgramChange: vi.fn(), sendControlChange: vi.fn() });

beforeEach(() => { vi.spyOn(performance, 'now').mockReturnValue(1000); });
afterEach(() => { delete window.dayside; vi.restoreAllMocks(); });

describe('appClockOut', () => {
  it('opens a take at the first note and queues each frame\'s notes in one call, at due time plus the margin', async () => {
    installApp();
    const out = createAppClockOut();
    expect(out.event(0x90, 60, 90, 1010)).toBe(true);
    expect(out.event(0x80, 60, 0, 1250)).toBe(true);
    await flush();
    expect(of('seq.load')[0].arg).toMatchObject({ open: true, rows: [] });
    expect(of('seq.play')[0].arg).toEqual({ fromMs: 0, speed: 1 });
    expect(of('seq.queue')).toHaveLength(1);
    expect(of('seq.queue')[0].arg.rows).toEqual([[10 + APP_CLOCK_DELAY_MS, 0x90, 60, 90], [250 + APP_CLOCK_DELAY_MS, 0x80, 60, 0]]);
  });

  it('an app without open/queue: the caller sends the note itself', () => {
    installApp({ features: null });
    expect(createAppClockOut().event(0x90, 60, 90, 1000)).toBe(false);
    expect(of('seq.load')).toHaveLength(0);
  });

  it('a refused queue (another take was loaded) gives up on the app until stop', async () => {
    installApp({ refuse: ['seq.queue'] });
    const out = createAppClockOut();
    out.event(0x90, 60, 90, 1000);
    await flush();
    expect(out.event(0x90, 62, 90, 1100)).toBe(false);
    out.stop();
    expect(out.available()).toBe(true);
  });
});

describe('onboard tier on the app clock', () => {
  it('timed notes go to the app; a pad hit with no due time sounds now; stop ends the take then sends CC123', async () => {
    installApp();
    const midi = sendMidi();
    const router = createVoiceRouter({ tiers: [createOnboardGmTier({ sendMidi: midi, enabled: true })] });
    router.noteOnAt(0, 60, 100, 1000);
    router.noteOffAt(0, 60, 1400);
    router.noteOn(9, 36, 110);                       // a pad: played by a hand
    await flush();
    expect(midi.sendNote).toHaveBeenCalledTimes(1);
    expect(midi.sendNote).toHaveBeenCalledWith(36, 110, 9);
    expect(midi.sendNoteOff).not.toHaveBeenCalled();
    expect(of('seq.queue')[0].arg.rows.map((r) => r[1])).toEqual([0x90, 0x80]);
    router.panic();
    expect(of('seq.stop')).toHaveLength(1);
    expect(midi.sendControlChange).toHaveBeenCalledWith(123, 0, 0);
  });

  it('with no app every note goes straight to the piano', () => {
    const midi = sendMidi();
    const router = createVoiceRouter({ tiers: [createOnboardGmTier({ sendMidi: midi, enabled: true })] });
    router.noteOnAt(0, 60, 100, 1000);
    router.noteOffAt(0, 60, 1400);
    expect(midi.sendNote).toHaveBeenCalledWith(60, 100, 0);
    expect(midi.sendNoteOff).toHaveBeenCalledWith(60, 0);
  });
});
