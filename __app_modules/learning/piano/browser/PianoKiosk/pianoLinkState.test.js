import { describe, expect, it } from 'vitest';
import {
  WORDS, leaseLine, pianoCard, pianoSteps, pianoStepLine, rawReadings, showDeepFix, speakerCard, speakerStepLine, verdictWords,
} from './pianoLinkState.js';

const NOW = 1_000_000;
const echo = (ago, rtt = 22) => ({ lastEchoAgoMs: ago, rttMs: rtt, outVerified: true });

describe('verdictWords', () => {
  it.each([
    ['jamcorder-unreachable', 'The piano’s MIDI box isn’t answering'],
    ['piano-off-usb', 'The piano isn’t plugged into its Bluetooth box'],
    ['ble-down', 'The tablet isn’t connected to the piano’s Bluetooth box'],
    ['ble-zombie', 'Connected, but the piano can’t hear it'],
    ['ble-stale-cache', 'Connected, but the piano can’t hear it'],
    ['ble-unbonded', 'The tablet needs to pair with the piano again'],
    ['piano-silent', 'The piano stopped answering. Restarting the piano…'],
    ['page-deaf', 'The screen stopped listening to the piano'],
  ])('%s', (verdict, words) => expect(verdictWords(verdict)).toBe(words));

  it('gives the doctor’s advice verbatim for needs-a-person', () => {
    expect(verdictWords('needs-a-person', 'Turn the piano off and on again.')).toBe('Turn the piano off and on again.');
  });
  it('says nothing for ok or no verdict', () => {
    expect(verdictWords('ok')).toBeNull();
    expect(verdictWords(null)).toBeNull();
  });
});

describe('pianoCard', () => {
  it('works with an echo inside 60 s and shows the round trip', () => {
    const card = pianoCard({ doctor: { verdict: 'ok' }, loopback: echo(59999), nowMs: NOW });
    expect(card).toMatchObject({ state: 'working', title: 'The piano hears the tablet (22 ms)', showFix: false });
  });
  it('trusts a fresh echo over a stale verdict', () => {
    expect(pianoCard({ doctor: { verdict: 'ble-zombie' }, loopback: echo(1000), nowMs: NOW }).state).toBe('working');
  });
  it('is checking with no reading yet, and while a probe is in flight', () => {
    expect(pianoCard({ nowMs: NOW })).toMatchObject({ state: 'checking', title: 'Checking…', showFix: false });
    expect(pianoCard({ doctor: { verdict: 'ble-zombie' }, loopback: echo(90000), probing: true, nowMs: NOW }).state).toBe('checking');
  });
  it('is checking on a stale echo until a failure is established', () => {
    expect(pianoCard({ doctor: { verdict: 'ok' }, loopback: echo(90000), nowMs: NOW }).state).toBe('checking');
  });
  it("reads the doctor's own checking verdict as checking, never as broken", () => {
    expect(pianoCard({ doctor: { verdict: 'checking' }, nowMs: NOW })).toMatchObject({ state: 'checking', title: 'Checking…', showFix: false });
    expect(pianoCard({ doctor: { verdict: 'checking' }, loopback: echo(120000), nowMs: NOW }).state).toBe('checking');
  });
  it('is not working on the doctor’s failing verdict, with the verdict in words and a Fix', () => {
    const card = pianoCard({ doctor: { verdict: 'ble-stale-cache' }, loopback: echo(120000), nowMs: NOW });
    expect(card).toMatchObject({ state: 'not-working', title: 'The piano isn’t hearing the tablet', detail: 'Connected, but the piano can’t hear it', showFix: true });
  });
  it('says the piano stopped answering, with no Fix: the backend restarts it', () => {
    const card = pianoCard({ doctor: { verdict: 'piano-silent', advice: 'The piano stopped answering. Restarting the piano.' }, loopback: echo(120000), nowMs: NOW });
    expect(card).toMatchObject({ state: 'not-working', detail: 'The piano stopped answering. Restarting the piano…', showFix: false });
  });
  it('is not working after two probes with no echo', () => {
    expect(pianoCard({ doctor: { verdict: 'ok' }, loopback: echo(120000), probeMisses: 1, nowMs: NOW }).state).toBe('checking');
    expect(pianoCard({ doctor: { verdict: 'ok' }, loopback: echo(120000), probeMisses: 2, nowMs: NOW }).state).toBe('not-working');
  });
  it('shows the doctor’s advice verbatim for needs-a-person', () => {
    const card = pianoCard({ doctor: { verdict: 'needs-a-person', advice: 'Tap Fix to pair the tablet with the piano again.' }, loopback: null, nowMs: NOW });
    expect(card.detail).toBe('Tap Fix to pair the tablet with the piano again.');
  });
  it('offers Fix, and no deep fix, for a frozen tablet', () => {
    const doctor = { verdict: 'tablet-stuck', lease: null, fixing: null };
    expect(pianoCard({ doctor })).toMatchObject({ showFix: true, detail: 'The tablet’s Bluetooth has frozen. Tap Fix to restart the tablet' });
    expect(showDeepFix({ outcome: 'unfixed', doctor })).toBe(false);
  });

  describe('with the MIDI box away', () => {
    const away = { verdict: 'jamcorder-unreachable', incidentId: 'i1', advice: 'Unplug it.', jamcorder: { up: false, box: 'hung' }, lastFix: null, lease: null };
    it('offers Fix once, and shows the tablet’s advice', () => {
      expect(pianoCard({ doctor: away, nowMs: NOW })).toMatchObject({ state: 'not-working', detail: 'Unplug it.', showFix: true });
    });
    it('drops Fix and the deep fix once this incident’s Fix has failed', () => {
      const tried = { ...away, lastFix: { seq: 2, fixed: false, reason: 'box-unreachable', incidentId: 'i1' } };
      expect(pianoCard({ doctor: tried, nowMs: NOW }).showFix).toBe(false);
      expect(showDeepFix({ outcome: 'unfixed', doctor: tried })).toBe(false);
      expect(pianoCard({ doctor: { ...tried, incidentId: 'i2' }, nowMs: NOW }).showFix).toBe(true);
    });
    it('on an older tablet, whose Fix does nothing, shows the manual step instead of its advice', () => {
      const card = pianoCard({ doctor: { ...away, advice: 'Wait a minute.', jamcorder: { up: false } }, nowMs: NOW });
      expect(card.showFix).toBe(false);
      expect(card.detail).toMatch(/unplug the MIDI box’s power, wait 10 seconds/);
    });
  });
  it('says the piano is off, with no Fix', () => {
    const card = pianoCard({ doctor: { verdict: 'piano-off-usb' }, loopback: echo(500000), nowMs: NOW });
    expect(card).toMatchObject({ state: 'off', title: 'The piano is off', showFix: false });
    expect(pianoCard({ doctor: { pianoOnUsb: false, verdict: 'ble-down' }, nowMs: NOW }).state).toBe('off');
  });
  it('is repairing while the doctor fixes, while the panel’s fix runs, and while a link lease is held', () => {
    expect(pianoCard({ doctor: { fixing: 'L1b' }, loopback: echo(1), nowMs: NOW }).state).toBe('repairing');
    expect(pianoCard({ fixRunning: true, nowMs: NOW }).state).toBe('repairing');
    const lease = { owner: 'backend-link', expiresAt: NOW + 40000 };
    const card = pianoCard({ doctor: { lease }, nowMs: NOW });
    expect(card.state).toBe('repairing');
    expect(card.lease).toBe('The backend is resetting the piano’s Bluetooth box… (40 s)');
  });
  it('ignores a lease that has run out', () => {
    expect(pianoCard({ doctor: { lease: { owner: 'backend-link', expiresAt: NOW - 1 } }, loopback: echo(1), nowMs: NOW }).state).toBe('working');
  });
});

describe('speakerCard', () => {
  const up = { connected: true, proxyReady: true, bondState: 'bonded' };
  it('works when the sink is connected and routed', () => {
    expect(speakerCard({ speaker: up, nowMs: NOW })).toMatchObject({ state: 'working', title: 'Sound is playing through the piano', showFix: false });
  });
  it('is not working when the sink is down with the piano on, with a Fix', () => {
    expect(speakerCard({ speaker: { ...up, connected: false }, nowMs: NOW })).toMatchObject({ state: 'not-working', title: 'No sound from the piano speaker', showFix: true, pair: false });
    expect(speakerCard({ speaker: { ...up, proxyReady: false }, nowMs: NOW }).state).toBe('not-working');
  });
  it('says the piano is off, with no Fix', () => {
    expect(speakerCard({ speaker: { ...up, connected: false }, pianoOff: true, nowMs: NOW })).toMatchObject({ state: 'off', title: 'The piano is off', showFix: false });
  });
  it('is repairing while the backend recovers, when a repair was just asked for, and under a speaker lease', () => {
    expect(speakerCard({ speaker: up, repair: { phase: 'recovering' }, nowMs: NOW }).state).toBe('repairing');
    expect(speakerCard({ speaker: up, repairStarting: true, nowMs: NOW }).state).toBe('repairing');
    const card = speakerCard({ speaker: up, doctor: { lease: { owner: 'backend-speaker', expiresAt: NOW + 12000 } }, nowMs: NOW });
    expect(card).toMatchObject({ state: 'repairing', lease: 'The backend is resetting the piano speaker… (12 s)' });
  });
  it('offers Pair the speaker when the tablet reports it unpaired, or a deep fix lost the bond', () => {
    expect(speakerCard({ speaker: { connected: false, bondState: 'none' }, nowMs: NOW }).pair).toBe(true);
    expect(speakerCard({ speaker: { connected: false, bondState: 'bonded' }, doctor: { lastFix: { speakerNeedsPairing: true } }, nowMs: NOW }).pair).toBe(true);
  });
  it('says the backend has given up once the ladder ends', () => {
    expect(speakerCard({ speaker: { ...up, connected: false }, repair: { phase: 'gave-up' }, nowMs: NOW }).gaveUp).toBe(true);
    expect(WORDS.gaveUp).toBe('The automatic fixes didn’t work. A grown-up has been told.');
  });
  it('shows no verdict before the first reading', () => {
    expect(speakerCard({ nowMs: NOW })).toMatchObject({ state: 'unknown', showFix: false });
  });
});

describe('steps, lease and deep fix', () => {
  it('writes each rung in plain words with its result', () => {
    expect(pianoStepLine({ rung: 'L1', fixed: false }).text).toBe('Reconnecting… ✓ didn’t help');
    expect(pianoStepLine({ rung: 'L1b', fixed: true }).text).toBe('Refreshing the tablet’s copy of the piano’s Bluetooth details… ✓ fixed');
    expect(pianoStepLine({ rung: 'L2' })).toMatchObject({ state: 'running', text: 'Restarting the tablet’s Bluetooth…' });
    expect(pianoStepLine({ rung: 'L3', error: 'consent timed out' })).toMatchObject({ state: 'failed' });
  });
  it('lists this run’s steps then the rung in progress, and ignores an older run', () => {
    const doctor = { fixing: 'L2', lastFix: { seq: 5, steps: [{ rung: 'L1', fixed: false, ms: 900 }] } };
    expect(pianoSteps(doctor, 4).map((line) => line.text)).toEqual(['Reconnecting… ✓ didn’t help', 'Restarting the tablet’s Bluetooth…']);
    expect(pianoSteps(doctor, 5).map((line) => line.text)).toEqual(['Restarting the tablet’s Bluetooth…']);
  });
  it('writes speaker steps', () => {
    expect(speakerStepLine({ rung: 1, action: 'reconnect', ok: false }).text).toBe('Reconnecting the speaker… ✓ didn’t help');
    expect(speakerStepLine({ rung: 2, action: 'bt-cycle' }).state).toBe('running');
  });
  it('rounds the lease up to whole seconds and names each holder', () => {
    expect(leaseLine({ owner: 'backend-link', expiresAt: NOW + 39100 }, NOW)).toBe('The backend is resetting the piano’s Bluetooth box… (40 s)');
    expect(leaseLine({ owner: 'doctor-auto', expiresAt: NOW + 5000 }, NOW)).toMatch(/^The tablet is fixing the piano link… \(5 s\)$/);
    expect(leaseLine(null, NOW)).toBeNull();
  });
  it('offers the deep fix only after an unfixed run, on a tablet that knows leases', () => {
    expect(showDeepFix({ outcome: 'unfixed', doctor: { lease: null } })).toBe(true);
    expect(showDeepFix({ outcome: 'fixed', doctor: { lease: null } })).toBe(false);
    expect(showDeepFix({ outcome: null, doctor: { lease: null } })).toBe(false);
    expect(showDeepFix({ outcome: 'unfixed', doctor: {} })).toBe(false);
    expect(showDeepFix({ outcome: 'unfixed', doctor: { lease: null, fixing: 'L1' } })).toBe(false);
  });
  it('lists raw readings with a dash for what is missing', () => {
    const rows = Object.fromEntries(rawReadings({ doctor: { verdict: 'ble-zombie', jamcorder: { up: true, clients: 1, subscribed: 0, mtu: 23 } }, speaker: { bondState: 'bonded', lastError: 'x' } }));
    expect(rows).toMatchObject({ 'Verdict': 'ble-zombie', 'Piano box clients': '1', 'Subscribed clients': '0', 'MTU': '23', 'Bond (speaker)': 'bonded', 'Last error': 'x', 'Last echo (ms ago)': '—' });
  });
});
