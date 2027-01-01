import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import TransportButton from './transport/TransportButton.jsx';
import TransportSheet from './transport/TransportSheet.jsx';
import BluetoothPanel from './BluetoothPanel.jsx';
import { createBluetoothClient } from './bluetoothClient.js';
import { markMaintenance, readDoctor, readLoopback, readSpeaker, startFix, startProbe } from './pianoBridgeClient.js';
import { readSpeakerRepair, startSpeakerRepair } from './speakerRepairClient.js';
import {
  WORDS, pianoCard, pianoIsOff, pianoSteps, rawReadings, showDeepFix, speakerCard, speakerStepLine,
} from './pianoLinkState.js';
import './SettingsSheets.scss';

const READ_MS = 2000;
const REPAIR_POLL_MS = 2000;
const FIX_GIVE_UP_MS = 5 * 60 * 1000;
const PROBE_POLL_MS = 750;
const PROBE_POLLS = 8;
const BEEP_MS = 400;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A short tone through the page's own audio output, which is the speaker's path. True when it started. */
function playBeep() {
  const Context = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
  if (!Context) return false;
  try {
    const audio = new Context();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.2;
    osc.connect(gain); gain.connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + BEEP_MS / 1000);
    osc.onended = () => { try { audio.close(); } catch { /* already closed */ } };
    return true;
  } catch { return false; }
}

function StepList({ lines, label }) {
  if (!lines.length) return null;
  return <ol className="piano-link__steps" aria-label={label}>
    {lines.map((line) => <li key={line.key} className={`piano-link__step is-${line.state}`}>{line.text}</li>)}
  </ol>;
}

/** The speaker is the device the panel is allowed to pair for audio: the tablet's own reading first, then the list. */
async function findSpeakerAddress(client, speaker) {
  if (speaker?.address) return speaker.address;
  const state = await client.state();
  const devices = state.devices || [];
  const audio = devices.find((device) => (device.profiles || []).includes('audio') || /audio|speaker|headset|headphone/i.test(device.type || ''));
  if (audio) return audio.address;
  const rest = devices.filter((device) => !(device.profiles || []).includes('midi') && !/jam|midi/i.test(device.name || ''));
  return rest.length === 1 ? rest[0].address : null;
}

/**
 * "Piano & speaker": one card per link, judged by the signal that cannot lie (the piano's echo, the
 * audio guard), one Fix and one Test each, the repair steps as they run, and the raw Bluetooth tools
 * under Advanced. Talks to the tablet through its page tools and to the backend for the speaker.
 */
export default function PianoLinkPanel({ onBack, deviceId = null }) {
  const logger = useMemo(() => getLogger().child({ component: 'piano-link-panel' }), []);
  const btClient = useMemo(() => createBluetoothClient(), []);
  const [doctor, setDoctor] = useState(null);
  const [loopback, setLoopback] = useState(null);
  const [speaker, setSpeaker] = useState(null);
  const [repair, setRepair] = useState(null);
  const [repairUnavailable, setRepairUnavailable] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [fix, setFix] = useState({ running: false, outcome: null, seq: 0, startedAt: 0, deep: false });
  const [pianoNote, setPianoNote] = useState(null);
  const [speakerNote, setSpeakerNote] = useState(null);
  const [probe, setProbe] = useState({ probing: false, misses: 0 });
  const [beep, setBeep] = useState('idle'); // idle | asking | heard | silent
  const [repairStarting, setRepairStarting] = useState(false);
  const [confirmDeep, setConfirmDeep] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [pairing, setPairing] = useState(false);
  const fixRef = useRef(fix);
  fixRef.current = fix;
  const mounted = useRef(true);
  const speakerRef = useRef(null);
  speakerRef.current = speaker;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { logger.info('piano.link.panel.open', {}); return () => logger.info('piano.link.panel.close', {}); }, [logger]);

  // Read the tablet's three page tools every couple of seconds.
  useEffect(() => {
    let stopped = false;
    let timer;
    const read = async () => {
      const [nextDoctor, nextLoopback, nextSpeaker] = await Promise.all([readDoctor(), readLoopback(), readSpeaker()]);
      if (stopped) return;
      setDoctor(nextDoctor); setLoopback(nextLoopback); setSpeaker(nextSpeaker); setNow(Date.now());
      timer = setTimeout(read, READ_MS);
    };
    read();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);

  // A fix the panel started ends when the doctor stops fixing and reports a newer fix.
  useEffect(() => {
    if (!fix.running || !doctor) return;
    const last = doctor.lastFix;
    const finished = !doctor.fixing && last && last.seq !== fix.seq;
    const expired = Date.now() - fix.startedAt > FIX_GIVE_UP_MS;
    if (!finished && !expired) return;
    const fixed = Boolean(finished && last.fixed === true);
    const outcome = fixed ? 'fixed' : 'unfixed';
    setFix((was) => ({ ...was, running: false, outcome }));
    // With the box away the card itself says what to do, and that changes with time: do not keep a copy.
    setPianoNote(fixed ? null : doctor.verdict === 'jamcorder-unreachable' ? WORDS.fixDidNotWork : (last?.advice || WORDS.fixDidNotWork));
    logger.info('piano.link.panel.fix', { phase: 'result', fixed, rung: last?.rung ?? null, reason: last?.reason ?? (expired ? 'timeout' : null), deep: fix.deep, steps: Array.isArray(last?.steps) ? last.steps.length : 0 });
  }, [doctor, fix, logger]);

  // One log line per rung the doctor reports while a person's fix runs.
  const loggedRungs = useRef('');
  useEffect(() => {
    if (!fix.running || typeof doctor?.fixing !== 'string') return;
    const key = `${fix.seq}:${doctor.fixing}`;
    if (loggedRungs.current === key) return;
    loggedRungs.current = key;
    logger.info('piano.link.panel.fix', { phase: 'step', rung: doctor.fixing });
  }, [doctor, fix, logger]);

  // The backend's speaker repair: read once on open, then every 2 s while it recovers.
  const loadRepair = useCallback(async () => {
    if (!deviceId) return null;
    const next = await readSpeakerRepair(deviceId);
    if (!mounted.current) return null;
    if (next.code === 'unavailable') { setRepairUnavailable(true); return null; }
    if (next.ok) { setRepair(next); return next; }
    return null;
  }, [deviceId]);
  useEffect(() => { loadRepair(); }, [loadRepair]);
  const recovering = repair?.phase === 'recovering';
  useEffect(() => {
    if (!recovering) return undefined;
    const timer = setInterval(loadRepair, REPAIR_POLL_MS);
    return () => clearInterval(timer);
  }, [recovering, loadRepair]);
  const lastPhase = useRef(null);
  useEffect(() => {
    const phase = repair?.phase ?? null;
    if (phase && lastPhase.current && phase !== lastPhase.current && phase !== 'recovering') {
      logger.info('piano.link.panel.fix', { target: 'speaker', phase: 'result', fixed: phase === 'ok', result: phase });
    }
    lastPhase.current = phase;
  }, [repair?.phase, logger]);

  const runFix = useCallback(async (from, confirm) => {
    const deep = from === 'L4';
    markMaintenance('action', { action: deep ? 'deep-fix' : 'fix', target: 'piano', state: 'pressed' });
    logger.info('piano.link.panel.fix', { phase: 'start', target: 'piano', from, deep });
    setPianoNote(null);
    const seq = doctor?.lastFix?.seq ?? 0;
    const started = await startFix(from, confirm);
    if (!mounted.current) return;
    if (!started.started) {
      const text = started.reason === 'unavailable' ? 'This tablet can’t run a fix from here yet.' : 'The piano link is busy with another fix. Try again in a minute.';
      setPianoNote(text);
      logger.warn('piano.link.panel.fix', { phase: 'result', target: 'piano', fixed: false, reason: started.reason, deep });
      return;
    }
    setFix({ running: true, outcome: null, seq, startedAt: Date.now(), deep });
  }, [doctor, logger]);

  const fixSpeaker = useCallback(async () => {
    markMaintenance('action', { action: 'fix', target: 'speaker', state: 'pressed' });
    logger.info('piano.link.panel.fix', { phase: 'start', target: 'speaker' });
    setSpeakerNote(null); setRepairStarting(true);
    const answer = await startSpeakerRepair(deviceId);
    if (!mounted.current) return;
    setRepairStarting(false);
    if (answer.ok || answer.code === 'busy') { await loadRepair(); return; }
    if (answer.code === 'unavailable') setRepairUnavailable(true);
    setSpeakerNote(answer.code === 'unavailable' ? 'The backend can’t repair the speaker yet.' : 'Couldn’t start the repair. Try again.');
    logger.warn('piano.link.panel.fix', { phase: 'result', target: 'speaker', fixed: false, reason: answer.code });
  }, [deviceId, loadRepair, logger]);

  const pairSpeaker = useCallback(async () => {
    markMaintenance('action', { action: 'pair-speaker', state: 'pressed' });
    setPairing(true); setSpeakerNote(null);
    try {
      const address = await findSpeakerAddress(btClient, speakerRef.current);
      if (!address) { setSpeakerNote('Couldn’t find the speaker. Open Advanced to pair it.'); return; }
      await btClient.command('pair', { address });
      logger.info('piano.link.panel.pair-speaker', { accepted: true });
      setSpeakerNote('Pairing… Put the piano’s speaker in pairing mode and approve the request if the tablet asks.');
    } catch (error) {
      logger.warn('piano.link.panel.pair-speaker', { accepted: false, code: error?.code || 'request_failed' });
      setSpeakerNote(`Couldn’t pair the speaker: ${error?.message || 'request failed'}`);
    } finally { if (mounted.current) setPairing(false); }
  }, [btClient, logger]);

  const testPiano = useCallback(async () => {
    markMaintenance('action', { action: 'test', target: 'piano', state: 'pressed' });
    setPianoNote(null);
    setProbe((was) => ({ ...was, probing: true }));
    const sentAt = Date.now();
    const started = await startProbe();
    let heard = false; let rttMs = null;
    if (started) {
      for (let i = 0; i < PROBE_POLLS && !heard && mounted.current; i += 1) {
        await wait(PROBE_POLL_MS);
        const reading = await readLoopback();
        if (reading) setLoopback(reading);
        // An echo newer than the probe is its answer; an older one is not.
        // -1 means no echo yet this link; only an echo newer than the probe counts.
        if (Number.isFinite(reading?.lastEchoAgoMs) && reading.lastEchoAgoMs >= 0 && reading.lastEchoAgoMs <= Date.now() - sentAt) { heard = true; rttMs = reading.rttMs ?? null; }
      }
    }
    if (!mounted.current) return;
    setProbe((was) => ({ probing: false, misses: heard ? 0 : was.misses + 1 }));
    setNow(Date.now());
    setPianoNote(!started ? 'This tablet can’t test the piano link yet.' : heard ? `The piano heard the tablet${Number.isFinite(rttMs) ? ` (${Math.round(rttMs)} ms)` : ''}.` : 'No answer from the piano.');
    logger.info('piano.link.panel.test', { target: 'piano', started, heard, rttMs });
  }, [logger]);

  const testSpeaker = useCallback(() => {
    markMaintenance('action', { action: 'test', target: 'speaker', state: 'pressed' });
    setSpeakerNote(null);
    const played = playBeep();
    logger.info('piano.link.panel.test', { target: 'speaker', phase: 'played', played });
    if (!played) { setSpeakerNote('This screen can’t play a test sound.'); return; }
    setBeep('asking');
  }, [logger]);
  const answerBeep = useCallback((heard) => {
    setBeep(heard ? 'heard' : 'silent');
    logger.info('piano.link.panel.test', { target: 'speaker', phase: 'answer', heard });
  }, [logger]);

  const off = pianoIsOff(doctor);
  const piano = pianoCard({ doctor, loopback, probing: probe.probing, probeMisses: probe.misses, fixRunning: fix.running, nowMs: now });
  const sound = speakerCard({ speaker, repair, repairStarting, pianoOff: off, doctor, nowMs: now });
  const deepFix = showDeepFix({ outcome: fix.outcome, doctor }) && piano.state !== 'repairing';
  const pianoLines = piano.state === 'repairing' ? pianoSteps(doctor, fix.seq) : fix.outcome ? pianoSteps(doctor, fix.seq) : [];
  const speakerLines = (repair?.steps || []).map(speakerStepLine);
  const readings = rawReadings({ doctor, loopback, speaker });

  return <section className="piano-link" aria-label="Piano and speaker">
    {/* Advanced brings its own toolbar and Back (it returns here), so ours steps aside. */}
    {!advanced && <div className="piano-link__toolbar">
      <TransportButton icon="back" label="Back to maintenance" onPress={onBack} data-autofocus />
      <strong>Piano &amp; speaker</strong>
    </div>}

    {advanced ? <div className="piano-link__advanced">
      <dl className="piano-link__readings" aria-label="Raw readings">
        {readings.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <BluetoothPanel onBack={() => setAdvanced(false)} />
    </div> : <div className="piano-link__cards">
      <section className={`piano-link__card is-${piano.state}`} aria-label="Piano link">
        <p className="piano-link__kind">Piano link</p>
        <strong className="piano-link__headline" role="status">{piano.title}</strong>
        {piano.detail && <p className="piano-link__detail">{piano.detail}</p>}
        {piano.lease && <p className="piano-link__lease">{piano.lease}</p>}
        <StepList lines={pianoLines} label="Piano repair steps" />
        {pianoNote && <p className="piano-link__note" role="status">{pianoNote}</p>}
        <div className="piano-link__actions">
          {piano.showFix && <TransportButton emphasis="primary" label="Fix" onPress={() => runFix(null, false)} />}
          {deepFix && <TransportButton emphasis="danger" label="Try the deep fix" onPress={() => setConfirmDeep(true)} />}
          {piano.state !== 'off' && <TransportButton label="Test" disabled={probe.probing || piano.state === 'repairing'} onPress={testPiano} />}
        </div>
      </section>

      <section className={`piano-link__card is-${sound.state}`} aria-label="Speaker">
        <p className="piano-link__kind">Speaker</p>
        <strong className="piano-link__headline" role="status">{sound.title}</strong>
        {sound.detail && <p className="piano-link__detail">{sound.detail}</p>}
        {sound.gaveUp && <p className="piano-link__note">{WORDS.gaveUp}</p>}
        {sound.lease && <p className="piano-link__lease">{sound.lease}</p>}
        <StepList lines={speakerLines} label="Speaker repair steps" />
        {beep === 'asking' && <div className="piano-link__ask" role="group" aria-label="Did you hear a beep?">
          <p>Did you hear a beep?</p>
          <TransportButton label="Yes" onPress={() => answerBeep(true)} />
          <TransportButton label="No" onPress={() => answerBeep(false)} />
        </div>}
        {beep === 'heard' && <p className="piano-link__note" role="status">The speaker works.</p>}
        {beep === 'silent' && <p className="piano-link__note" role="status">No beep. {sound.state === 'off' ? 'Switch the piano on first.' : 'Try Fix.'}</p>}
        {speakerNote && <p className="piano-link__note" role="status">{speakerNote}</p>}
        <div className="piano-link__actions">
          {sound.showFix && !repairUnavailable && <TransportButton emphasis={sound.pair ? 'default' : 'primary'} label="Fix" onPress={fixSpeaker} />}
          {sound.pair && <TransportButton emphasis="primary" label="Pair the speaker" disabled={pairing} onPress={pairSpeaker} />}
          {sound.state !== 'off' && sound.state !== 'repairing' && <TransportButton label="Test" disabled={beep === 'asking'} onPress={testSpeaker} />}
        </div>
      </section>
    </div>}

    <div className="piano-link__foot">
      <TransportButton layout="inline" emphasis="quiet" label={advanced ? 'Hide advanced' : 'Advanced'} onPress={() => { setAdvanced((value) => !value); logger.info('piano.link.panel.advanced', { open: !advanced }); }} />
    </div>

    <TransportSheet open={confirmDeep} title="Try the deep fix" onClose={() => setConfirmDeep(false)} className="piano-link__confirm">
      <div className="piano-link__confirmbody">
        <p>{WORDS.deepFixAsk}</p>
        <div className="piano-link__actions">
          <TransportButton emphasis="danger" label="Continue" data-autofocus onPress={() => { setConfirmDeep(false); runFix('L4', true); }} />
          <TransportButton label="Cancel" onPress={() => setConfirmDeep(false)} />
        </div>
      </div>
    </TransportSheet>
  </section>;
}
