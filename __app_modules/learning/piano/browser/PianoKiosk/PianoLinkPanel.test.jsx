import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tablet = vi.hoisted(() => ({ doctor: null, loopback: null, speaker: null }));
const tools = vi.hoisted(() => ({
  readDoctor: vi.fn(async () => tablet.doctor),
  readLoopback: vi.fn(async () => tablet.loopback),
  readSpeaker: vi.fn(async () => tablet.speaker),
  startFix: vi.fn(async () => ({ started: true, reason: 'started' })),
  startProbe: vi.fn(async () => true),
  markMaintenance: vi.fn(() => true),
}));
const backend = vi.hoisted(() => ({
  status: { ok: true, phase: 'ok', rung: 0, action: null, steps: [], lastResult: null },
  startSpeakerRepair: vi.fn(async () => ({ ok: true, episode: {} })),
  readSpeakerRepair: vi.fn(async () => backend.status),
}));
const bluetooth = vi.hoisted(() => ({
  state: vi.fn(async () => ({ devices: [{ address: 'AA:00', name: 'Jam', profiles: ['midi'], bond: 'bonded' }, { address: 'BB:11', name: 'J2', profiles: [], bond: 'none', type: 'audio' }] })),
  command: vi.fn(async () => ({ ok: true, accepted: true })),
}));
const logs = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));

vi.mock('./pianoBridgeClient.js', () => tools);
vi.mock('./speakerRepairClient.js', () => ({ startSpeakerRepair: backend.startSpeakerRepair, readSpeakerRepair: backend.readSpeakerRepair }));
vi.mock('./bluetoothClient.js', () => ({ createBluetoothClient: () => bluetooth }));
vi.mock('./BluetoothPanel.jsx', () => ({ default: ({ onBack }) => <section aria-label="Bluetooth devices"><button type="button" onClick={onBack}>Back to maintenance</button></section> }));
vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => ({ child: () => logs }) }));

import PianoLinkPanel from './PianoLinkPanel.jsx';

const GOOD_SPEAKER = { connected: true, proxyReady: true, bondState: 'bonded', lastError: null };
const BAD_SPEAKER = { connected: false, proxyReady: false, bondState: 'bonded', lastError: null };
const DOWN_DOCTOR = { verdict: 'ble-zombie', advice: null, fixing: null, lease: null, lastFix: { seq: 1, fixed: true } };

const mount = (props = {}) => render(<PianoLinkPanel onBack={vi.fn()} deviceId="tablet-1" {...props} />);
const tick = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const card = (name) => screen.getByRole('region', { name });
const press = async (name, scope = screen) => { await act(async () => { fireEvent.click(scope.getByRole('button', { name })); }); };

describe('PianoLinkPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(tablet, { doctor: { ...DOWN_DOCTOR }, loopback: { outVerified: false, lastEchoAgoMs: 900000, rttMs: null }, speaker: { ...GOOD_SPEAKER } });
    backend.status = { ok: true, phase: 'ok', rung: 0, action: null, steps: [], lastResult: null };
    Object.values(tools).forEach((fn) => fn.mockClear());
    tools.startFix.mockResolvedValue({ started: true, reason: 'started' });
    tools.startProbe.mockResolvedValue(true);
    backend.startSpeakerRepair.mockClear(); backend.readSpeakerRepair.mockClear(); bluetooth.command.mockClear();
    Object.values(logs).forEach((fn) => fn.mockClear());
  });
  afterEach(() => { vi.useRealTimers(); delete window.AudioContext; });

  it('shows both cards in the spec’s words', async () => {
    mount(); await tick();
    expect(within(card('Piano link')).getByText('The piano isn’t hearing the tablet')).toBeTruthy();
    expect(within(card('Piano link')).getByText('Connected, but the piano can’t hear it')).toBeTruthy();
    expect(within(card('Speaker')).getByText('Sound is playing through the piano')).toBeTruthy();
    expect(within(card('Speaker')).queryByRole('button', { name: 'Fix' })).toBeNull();
  });

  it('shows a working piano link with its round trip and no Fix', async () => {
    tablet.loopback = { outVerified: true, lastEchoAgoMs: 4000, rttMs: 22 };
    tablet.doctor = { ...DOWN_DOCTOR, verdict: 'ok' };
    mount(); await tick();
    expect(within(card('Piano link')).getByText('The piano hears the tablet (22 ms)')).toBeTruthy();
    expect(within(card('Piano link')).queryByRole('button', { name: 'Fix' })).toBeNull();
  });

  it('shows a silent piano as restarting, with no Fix button', async () => {
    tablet.doctor = { ...DOWN_DOCTOR, verdict: 'piano-silent', advice: 'The piano stopped answering. Restarting the piano.' };
    mount(); await tick();
    expect(within(card('Piano link')).getByText('The piano stopped answering. Restarting the piano…')).toBeTruthy();
    expect(within(card('Piano link')).queryByRole('button', { name: 'Fix' })).toBeNull();
  });

  it('shows the piano off with no Fix on either card', async () => {
    tablet.doctor = { ...DOWN_DOCTOR, verdict: 'piano-off-usb' };
    tablet.speaker = { ...BAD_SPEAKER };
    mount(); await tick();
    expect(screen.getAllByText('The piano is off')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Fix' })).toBeNull();
  });

  describe('piano Fix', () => {
    it('calls fixDoctor(null, false), lists the steps as they run, and offers no deep fix when it worked', async () => {
      mount(); await tick();
      await press('Fix', within(card('Piano link')));
      expect(tools.startFix).toHaveBeenCalledWith(null, false);
      expect(logs.info).toHaveBeenCalledWith('piano.link.panel.fix', expect.objectContaining({ phase: 'start', from: null }));
      await tick(2000);
      expect(within(card('Piano link')).getByText('Fixing the piano link…')).toBeTruthy();

      tablet.doctor = { ...DOWN_DOCTOR, fixing: 'L1b', lease: { owner: 'doctor-person', expiresAt: Date.now() + 90000 }, lastFix: { seq: 1, fixed: true } };
      await tick(2000);
      expect(screen.getByText('Refreshing the tablet’s copy of the piano’s Bluetooth details…')).toBeTruthy();
      expect(logs.info).toHaveBeenCalledWith('piano.link.panel.fix', { phase: 'step', rung: 'L1b' });

      tablet.doctor = { ...DOWN_DOCTOR, verdict: 'ok', fixing: null, lease: null, lastFix: { seq: 2, fixed: true, rung: 'L1b', steps: [{ rung: 'L1', fixed: false, ms: 900 }, { rung: 'L1b', fixed: true, ms: 4000 }] } };
      tablet.loopback = { outVerified: true, lastEchoAgoMs: 500, rttMs: 20 };
      await tick(2000);
      expect(screen.getByText('Reconnecting… ✓ didn’t help')).toBeTruthy();
      expect(screen.getByText('Refreshing the tablet’s copy of the piano’s Bluetooth details… ✓ fixed')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Try the deep fix' })).toBeNull();
      expect(logs.info).toHaveBeenCalledWith('piano.link.panel.fix', expect.objectContaining({ phase: 'result', fixed: true, rung: 'L1b' }));
    });

    it('offers the deep fix only after a Fix ends unfixed, asks first, then calls fixDoctor("L4", true)', async () => {
      mount(); await tick();
      expect(screen.queryByRole('button', { name: 'Try the deep fix' })).toBeNull();
      await press('Fix', within(card('Piano link')));
      tablet.doctor = { ...DOWN_DOCTOR, fixing: 'L2', lastFix: { seq: 1, fixed: true } };
      await tick(2000);
      tablet.doctor = { ...DOWN_DOCTOR, fixing: null, lastFix: { seq: 2, fixed: false, reason: 'not-fixed', steps: [{ rung: 'L1', fixed: false }, { rung: 'L2', fixed: false }] } };
      await tick(2000);
      expect(within(card('Piano link')).getByText('That didn’t fix it.')).toBeTruthy();
      await press('Try the deep fix');
      expect(tools.startFix).toHaveBeenCalledTimes(1);
      const dialog = screen.getByRole('dialog', { name: 'Try the deep fix' });
      expect(within(dialog).getByText('This will reconnect the speaker too. Continue?')).toBeTruthy();
      await press('Cancel', within(dialog));
      expect(tools.startFix).toHaveBeenCalledTimes(1);

      await press('Try the deep fix');
      await press('Continue', within(screen.getByRole('dialog', { name: 'Try the deep fix' })));
      expect(tools.startFix).toHaveBeenLastCalledWith('L4', true);
    });

    it('shows the doctor’s advice when the run ends needing a person', async () => {
      mount(); await tick();
      await press('Fix', within(card('Piano link')));
      tablet.doctor = { ...DOWN_DOCTOR, verdict: 'needs-a-person', advice: 'Turn the piano off and on again.', lastFix: { seq: 2, fixed: false, advice: 'Turn the piano off and on again.' } };
      await tick(2000);
      expect(screen.getAllByText('Turn the piano off and on again.').length).toBeGreaterThan(0);
    });

    it('hides the deep fix on a tablet whose doctor has no lease field', async () => {
      tablet.doctor = { verdict: 'ble-zombie', fixing: null, lastFix: { seq: 1, fixed: true } };
      mount(); await tick();
      await press('Fix', within(card('Piano link')));
      tablet.doctor = { verdict: 'ble-zombie', fixing: null, lastFix: { seq: 2, fixed: false } };
      await tick(2000);
      expect(screen.queryByRole('button', { name: 'Try the deep fix' })).toBeNull();
    });

    it('says so when the tablet refuses the fix', async () => {
      tools.startFix.mockResolvedValue({ started: false, reason: 'busy' });
      mount(); await tick();
      await press('Fix', within(card('Piano link')));
      expect(screen.getByText('The piano link is busy with another fix. Try again in a minute.')).toBeTruthy();
      expect(within(card('Piano link')).getByRole('button', { name: 'Fix' })).toBeTruthy();
    });

    it('says so when the tablet has no fix tool', async () => {
      tools.startFix.mockResolvedValue({ started: false, reason: 'unavailable' });
      mount(); await tick();
      await press('Fix', within(card('Piano link')));
      expect(screen.getByText('This tablet can’t run a fix from here yet.')).toBeTruthy();
    });

    it('shows who holds the lease while someone else repairs', async () => {
      tablet.doctor = { ...DOWN_DOCTOR, lease: { owner: 'backend-link', rung: 'linkCycle', expiresAt: Date.now() + 40000 } };
      mount(); await tick();
      expect(screen.getByText(/The backend is resetting the piano’s Bluetooth box… \(\d+ s\)/)).toBeTruthy();
      expect(within(card('Piano link')).queryByRole('button', { name: 'Fix' })).toBeNull();
    });
  });

  describe('Test', () => {
    it('probes the piano and reads the echo', async () => {
      tablet.doctor = { ...DOWN_DOCTOR, verdict: 'ok' };
      mount(); await tick();
      tablet.loopback = { outVerified: true, lastEchoAgoMs: 100, rttMs: 31 };
      await press('Test', within(card('Piano link')));
      await tick(2000);
      expect(tools.startProbe).toHaveBeenCalledTimes(1);
      expect(screen.getByText('The piano heard the tablet (31 ms).')).toBeTruthy();
      expect(logs.info).toHaveBeenCalledWith('piano.link.panel.test', expect.objectContaining({ target: 'piano', started: true, heard: true }));
    });

    it('says the piano did not answer, and turns not working after two silent probes', async () => {
      tablet.doctor = { ...DOWN_DOCTOR, verdict: 'ok' };
      tablet.loopback = { outVerified: true, lastEchoAgoMs: 300000, rttMs: 20 };
      mount(); await tick();
      expect(within(card('Piano link')).getByText('Checking…')).toBeTruthy();
      for (let i = 0; i < 2; i += 1) {
        await press('Test', within(card('Piano link')));
        await tick(8000);
      }
      expect(screen.getByText('No answer from the piano.')).toBeTruthy();
      expect(within(card('Piano link')).getByText('The piano isn’t hearing the tablet')).toBeTruthy();
      expect(within(card('Piano link')).getByRole('button', { name: 'Fix' })).toBeTruthy();
    });

    it('does not count "no echo yet" (-1) as the piano hearing the probe', async () => {
      tablet.doctor = { ...DOWN_DOCTOR, verdict: 'ok' };
      tablet.loopback = { outVerified: false, lastEchoAgoMs: -1, rttMs: -1 };
      mount(); await tick();
      await press('Test', within(card('Piano link')));
      await tick(8000);
      expect(screen.getByText('No answer from the piano.')).toBeTruthy();
      expect(logs.info).toHaveBeenCalledWith('piano.link.panel.test', expect.objectContaining({ target: 'piano', heard: false }));
    });

    it('degrades when the tablet has no probe tool', async () => {
      tools.startProbe.mockResolvedValue(false);
      mount(); await tick();
      await press('Test', within(card('Piano link')));
      await tick(100);
      expect(screen.getByText('This tablet can’t test the piano link yet.')).toBeTruthy();
    });

    it('plays a beep through WebAudio and asks if it was heard', async () => {
      const osc = { frequency: {}, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      const context = vi.fn(function Context() {
        this.createOscillator = () => osc; this.createGain = () => ({ gain: {}, connect: vi.fn() });
        this.destination = {}; this.currentTime = 0; this.close = vi.fn();
      });
      window.AudioContext = context;
      mount(); await tick();
      await press('Test', within(card('Speaker')));
      expect(context).toHaveBeenCalledTimes(1);
      expect(osc.start).toHaveBeenCalled();
      expect(osc.stop).toHaveBeenCalled();
      const ask = screen.getByRole('group', { name: 'Did you hear a beep?' });
      await press('Yes', within(ask));
      expect(screen.getByText('The speaker works.')).toBeTruthy();
      expect(logs.info).toHaveBeenCalledWith('piano.link.panel.test', { target: 'speaker', phase: 'answer', heard: true });
    });

    it('offers Fix when the beep was not heard', async () => {
      window.AudioContext = vi.fn(function Context() {
        this.createOscillator = () => ({ frequency: {}, connect: vi.fn(), start: vi.fn(), stop: vi.fn() });
        this.createGain = () => ({ gain: {}, connect: vi.fn() }); this.destination = {}; this.currentTime = 0; this.close = vi.fn();
      });
      mount(); await tick();
      await press('Test', within(card('Speaker')));
      await press('No', within(screen.getByRole('group', { name: 'Did you hear a beep?' })));
      expect(screen.getByText(/No beep\./)).toBeTruthy();
    });

    it('says when the screen cannot play a sound', async () => {
      mount(); await tick();
      await press('Test', within(card('Speaker')));
      expect(screen.getByText('This screen can’t play a test sound.')).toBeTruthy();
    });
  });

  describe('speaker Fix', () => {
    beforeEach(() => { tablet.speaker = { ...BAD_SPEAKER }; });

    it('posts the repair, then polls every 2 s while recovering and lists the steps', async () => {
      mount(); await tick();
      backend.readSpeakerRepair.mockClear();
      backend.status = { ok: true, phase: 'recovering', rung: 1, action: 'reconnect', steps: [{ rung: 1, action: 'reconnect', startedAt: 1, ok: null, error: null }], lastResult: null };
      await press('Fix', within(card('Speaker')));
      expect(backend.startSpeakerRepair).toHaveBeenCalledWith('tablet-1');
      expect(within(card('Speaker')).getByText('Fixing the piano speaker…')).toBeTruthy();
      expect(screen.getByText('Reconnecting the speaker…')).toBeTruthy();
      const reads = backend.readSpeakerRepair.mock.calls.length;
      backend.status = { ...backend.status, rung: 2, action: 'bt-cycle', steps: [{ rung: 1, action: 'reconnect', ok: false }, { rung: 2, action: 'bt-cycle', ok: null }] };
      await tick(2000);
      expect(backend.readSpeakerRepair.mock.calls.length).toBeGreaterThan(reads);
      expect(screen.getByText('Reconnecting the speaker… ✓ didn’t help')).toBeTruthy();
      expect(screen.getByText('Restarting the tablet’s Bluetooth…')).toBeTruthy();

      backend.status = { ...backend.status, phase: 'ok', steps: [{ rung: 1, action: 'reconnect', ok: false }, { rung: 2, action: 'bt-cycle', ok: true }] };
      tablet.speaker = { ...GOOD_SPEAKER };
      await tick(2000);
      const stopped = backend.readSpeakerRepair.mock.calls.length;
      await tick(6000);
      expect(backend.readSpeakerRepair.mock.calls.length).toBe(stopped);
      expect(within(card('Speaker')).getByText('Sound is playing through the piano')).toBeTruthy();
    });

    it('answers a running episode’s state when the backend says busy', async () => {
      backend.startSpeakerRepair.mockResolvedValueOnce({ ok: false, code: 'busy' });
      mount(); await tick();
      backend.status = { ok: true, phase: 'recovering', rung: 2, action: 'bt-cycle', steps: [], lastResult: null };
      await press('Fix', within(card('Speaker')));
      expect(within(card('Speaker')).getByText('Fixing the piano speaker…')).toBeTruthy();
    });

    it('tells a person when the backend has given up', async () => {
      backend.status = { ok: true, phase: 'gave-up', rung: 5, action: null, steps: [], lastResult: null };
      mount(); await tick();
      expect(within(card('Speaker')).getByText('The automatic fixes didn’t work. A grown-up has been told.')).toBeTruthy();
    });

    it('hides the speaker Fix when the backend has no repair route', async () => {
      backend.readSpeakerRepair.mockResolvedValue({ ok: false, code: 'unavailable' });
      mount(); await tick();
      expect(within(card('Speaker')).queryByRole('button', { name: 'Fix' })).toBeNull();
      expect(within(card('Speaker')).getByText('No sound from the piano speaker')).toBeTruthy();
      backend.readSpeakerRepair.mockImplementation(async () => backend.status);
    });

    it('shows Pair the speaker when the tablet reports it unpaired, and pairs the audio device', async () => {
      tablet.speaker = { connected: false, proxyReady: false, bondState: 'none' };
      mount(); await tick();
      await press('Pair the speaker', within(card('Speaker')));
      expect(bluetooth.command).toHaveBeenCalledWith('pair', { address: 'BB:11' });
      expect(screen.getByText(/Pairing…/)).toBeTruthy();
    });

    it('offers Pair the speaker after a deep fix lost the bond', async () => {
      tablet.doctor = { ...DOWN_DOCTOR, verdict: 'ok', lastFix: { seq: 3, fixed: true, speakerNeedsPairing: true } };
      mount(); await tick();
      expect(within(card('Speaker')).getByRole('button', { name: 'Pair the speaker' })).toBeTruthy();
    });
  });

  describe('Advanced', () => {
    it('stays collapsed, then shows the raw readings and the Bluetooth panel, and collapses again', async () => {
      tablet.doctor = { ...DOWN_DOCTOR, jamcorder: { up: true, clients: 1, subscribed: 0, mtu: 23 } };
      mount(); await tick();
      expect(screen.queryByRole('region', { name: 'Bluetooth devices' })).toBeNull();
      await press('Advanced');
      expect(screen.getByRole('region', { name: 'Bluetooth devices' })).toBeTruthy();
      const readings = screen.getByLabelText('Raw readings');
      expect(readings).toHaveTextContent('MTU23');
      expect(readings).toHaveTextContent('Subscribed clients0');
      await press('Back to maintenance');
      expect(screen.queryByRole('region', { name: 'Bluetooth devices' })).toBeNull();
      expect(screen.getByRole('region', { name: 'Piano link' })).toBeTruthy();
    });
  });

  it('works off the tablet, with no readings at all', async () => {
    Object.assign(tablet, { doctor: null, loopback: null, speaker: null });
    mount(); await tick();
    expect(within(card('Piano link')).getByText('Checking…')).toBeTruthy();
    expect(within(card('Speaker')).getByText('Checking…')).toBeTruthy();
  });
});
