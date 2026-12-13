// @vitest-environment daylight-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runPianoRepair } from './pianoConnection.js';
import { doctorSummary, markMaintenance, readDoctor, readLoopback, readSpeaker, resetPianoBridge, startFix, startProbe } from './pianoBridgeClient.js';

function doctorPiano(answers) {
  const doctor = vi.fn();
  answers.forEach((answer) => doctor.mockReturnValueOnce(answer));
  doctor.mockReturnValue(answers[answers.length - 1]);
  return { doctor, fixDoctor: vi.fn(() => true), maintenance: vi.fn(() => true) };
}

describe('the piano doctor from the page', () => {
  afterEach(() => { delete window.daylight; });

  it('asks the doctor to fix and waits for a new answer', async () => {
    window.daylight = { piano: doctorPiano([
      { verdict: 'ble-zombie', fixing: false, lastFix: { seq: 3, fixed: false } },
      { verdict: 'ble-zombie', fixing: true, lastFix: { seq: 3, fixed: false } },
      { verdict: 'ok', fixing: false, lastFix: { seq: 4, fixed: true, rung: 'L2', verdict: 'ble-zombie' } },
    ]) };
    await expect(resetPianoBridge({ pollMs: 1 })).resolves.toMatchObject({ ok: true, reason: 'fixed', recoveredAt: 'L2' });
    expect(window.daylight.piano.fixDoctor).toHaveBeenCalledTimes(1);
  });

  it('passes on what a person must do when the piano is off its USB port', async () => {
    window.daylight = { piano: doctorPiano([
      { verdict: 'piano-off-usb', fixing: false, lastFix: null },
      { verdict: 'piano-off-usb', fixing: false, lastFix: { seq: 1, fixed: false, reason: 'needs-a-person', advice: 'Turn the piano off and on again.' } },
    ]) };
    let generation = 0;
    const result = await runPianoRepair({
      bridgeAvailable: true, resetBridge: () => resetPianoBridge({ pollMs: 1 }),
      reacquireMidi: () => { generation++; return { ok: true }; },
      getSnapshot: () => ({ generation, health: 'ready' }), reassertSound: vi.fn(), reassertLevel: vi.fn(),
    });
    expect(result).toMatchObject({ ok: false, phase: 'bridge-reset', reason: 'needs-a-person',
      bridgeResult: { verdict: 'Turn the piano off and on again.' } });
  });

  it('is unavailable off the tablet and busy while a fix is queued', async () => {
    await expect(resetPianoBridge()).resolves.toMatchObject({ ok: false, reason: 'unavailable' });
    expect(doctorSummary()).toBeNull();
    expect(markMaintenance('opened')).toBe(false);
    window.daylight = { piano: { ...doctorPiano([{ verdict: 'ok', fixing: true }]), fixDoctor: () => false } };
    await expect(resetPianoBridge()).resolves.toMatchObject({ ok: false, reason: 'busy' });
  });

  it('times out when no answer comes', async () => {
    window.daylight = { piano: doctorPiano([{ verdict: 'ble-down', fixing: true, lastFix: null }]) };
    await expect(resetPianoBridge({ timeoutMs: 20, pollMs: 5 })).resolves.toMatchObject({ ok: false, reason: 'timeout' });
  });

  it('marks maintenance events through the page bridge', () => {
    window.daylight = { piano: doctorPiano([{ verdict: 'ok' }]) };
    expect(markMaintenance('action', { action: 'repair', state: 'working' })).toBe(true);
    expect(window.daylight.piano.maintenance).toHaveBeenCalledWith('action', { action: 'repair', state: 'working' });
    expect(doctorSummary()).toMatchObject({ verdict: 'ok' });
  });
});

describe('the panel page tools', () => {
  afterEach(() => { delete window.daylight; });

  it('passes the rung and the confirmation to fixDoctor and answers whether it started', async () => {
    const fixDoctor = vi.fn(() => true);
    window.daylight = { piano: { fixDoctor } };
    await expect(startFix('L4', true)).resolves.toEqual({ started: true, reason: 'started' });
    expect(fixDoctor).toHaveBeenCalledWith('L4', true);
    fixDoctor.mockReturnValue(false);
    await expect(startFix(null, false)).resolves.toEqual({ started: false, reason: 'busy' });
    expect(fixDoctor).toHaveBeenLastCalledWith(null, false);
  });

  it('reads doctor, loopback and speaker, and starts a probe', async () => {
    window.daylight = { piano: {
      doctor: () => ({ verdict: 'ok', lease: null }), loopback: async () => ({ outVerified: true, lastEchoAgoMs: 5, rttMs: 20 }),
      speaker: () => ({ connected: true }), probe: vi.fn(() => true),
    } };
    await expect(readDoctor()).resolves.toMatchObject({ lease: null });
    await expect(readLoopback()).resolves.toMatchObject({ rttMs: 20 });
    await expect(readSpeaker()).resolves.toEqual({ connected: true });
    await expect(startProbe()).resolves.toBe(true);
  });

  it('degrades on an older tablet: no tool means null, false or unavailable, never a throw', async () => {
    window.daylight = { piano: { doctor: () => ({ verdict: 'ok' }) } };
    await expect(readLoopback()).resolves.toBeNull();
    await expect(readSpeaker()).resolves.toBeNull();
    await expect(startProbe()).resolves.toBe(false);
    await expect(startFix('L4', true)).resolves.toEqual({ started: false, reason: 'unavailable' });
    delete window.daylight;
    await expect(readDoctor()).resolves.toBeNull();
  });

  it('treats a tool that throws as no reading', async () => {
    window.daylight = { piano: { loopback: () => { throw new Error('bridge gone'); } } };
    await expect(readLoopback()).resolves.toBeNull();
  });
});
