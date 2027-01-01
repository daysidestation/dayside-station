/**
 * What the "Piano & speaker" panel shows, derived from readings. Pure: no clock, no
 * page tools, no React. Every word on the two cards comes from this file.
 *
 * Readings (all optional; a missing one means "not read yet" or "older tablet"):
 *   doctor    the doctor page tool: verdict, advice, fixing, lease, jamcorder, lastFix
 *   loopback  { outVerified, lastEchoAgoMs, rttMs }
 *   speaker   the tablet's speaker object: connected, proxyReady, bondState, lastError
 *   repair    the backend's speaker repair: { phase, rung, action, steps }
 */

/** An echo this recent counts as "the piano hears the tablet". */
export const ECHO_FRESH_MS = 60000;
/** Probes with no echo before the card says the link is not working. */
export const PROBES_TO_FAIL = 2;

export const WORDS = Object.freeze({
  pianoWorking: 'The piano hears the tablet',
  pianoChecking: 'Checking…',
  pianoNotWorking: 'The piano isn’t hearing the tablet',
  pianoOff: 'The piano is off',
  speakerWorking: 'Sound is playing through the piano',
  speakerNotWorking: 'No sound from the piano speaker',
  speakerUnavailable: 'This tablet can’t report the speaker yet',
  gaveUp: 'The automatic fixes didn’t work. A grown-up has been told.',
  fixDidNotWork: 'That didn’t fix it.',
  boxStep: 'If it isn’t back in 3 minutes, unplug the MIDI box’s power, wait 10 seconds, then plug it back in.',
  deepFixAsk: 'This will reconnect the speaker too. Continue?',
});

const VERDICT_WORDS = Object.freeze({
  'jamcorder-unreachable': 'The piano’s MIDI box isn’t answering',
  'piano-off-usb': 'The piano isn’t plugged into its Bluetooth box',
  'tablet-stuck': 'The tablet’s Bluetooth has frozen. Tap Fix to restart the tablet',
  'ble-down': 'The tablet isn’t connected to the piano’s Bluetooth box',
  'ble-zombie': 'Connected, but the piano can’t hear it',
  'ble-stale-cache': 'Connected, but the piano can’t hear it',
  'ble-unbonded': 'The tablet needs to pair with the piano again',
  'piano-silent': 'The piano stopped answering. Restarting the piano…',
  'page-deaf': 'The screen stopped listening to the piano',
});

/** The doctor's verdict in words; `needs-a-person` is the doctor's own advice, verbatim. */
export function verdictWords(verdict, advice = null) {
  if (!verdict || verdict === 'ok') return null;
  if (verdict === 'needs-a-person') return advice || null;
  return VERDICT_WORDS[verdict] || advice || null;
}

const STEP_WORDS = Object.freeze({
  L1: 'Reconnecting…',
  L1b: 'Refreshing the tablet’s copy of the piano’s Bluetooth details…',
  L2: 'Restarting the tablet’s Bluetooth…',
  L3: 'Pairing the tablet with the piano again…',
  L4: 'Resetting the tablet’s Bluetooth…',
  'tablet-restart': 'Restarting the tablet…',
});

const SPEAKER_STEP_WORDS = Object.freeze({
  reconnect: 'Reconnecting the speaker…',
  'bt-cycle': 'Restarting the tablet’s Bluetooth…',
  btCycle: 'Restarting the tablet’s Bluetooth…',
  'plug-cycle': 'Switching the piano off and on…',
  plugCycle: 'Switching the piano off and on…',
});

const result = (fixed) => (fixed ? '✓ fixed' : '✓ didn’t help');

/** One piano ladder step as a line. `step` is `{ rung, fixed, ms, error }`; no `fixed` yet means running. */
export function pianoStepLine(step) {
  const text = STEP_WORDS[step.rung] || `Trying ${step.rung}…`;
  if (step.error) return { key: step.rung, text: `${text} ✗ couldn’t run`, state: 'failed' };
  if (step.fixed === undefined || step.fixed === null) return { key: step.rung, text, state: 'running' };
  return { key: step.rung, text: `${text} ${result(step.fixed)}`, state: step.fixed ? 'fixed' : 'tried' };
}

/** One speaker ladder step as a line. `step` is `{ rung, action, startedAt, ok, error }`. */
export function speakerStepLine(step) {
  const text = SPEAKER_STEP_WORDS[step.action] || 'Trying another fix…';
  if (step.error) return { key: `${step.rung}`, text: `${text} ✗ couldn’t run`, state: 'failed' };
  if (step.ok === undefined || step.ok === null) return { key: `${step.rung}`, text, state: 'running' };
  return { key: `${step.rung}`, text: `${text} ${result(step.ok)}`, state: step.ok ? 'fixed' : 'tried' };
}

/** The step list while a piano fix runs: the steps of this run, then the rung in progress. */
export function pianoSteps(doctor, runSeq) {
  const last = doctor?.lastFix;
  const done = last && last.seq !== runSeq && Array.isArray(last.steps) ? last.steps.map(pianoStepLine) : [];
  const live = typeof doctor?.fixing === 'string' && !done.some((line) => line.key === doctor.fixing)
    ? [pianoStepLine({ rung: doctor.fixing })] : [];
  return [...done, ...live];
}

const LEASE_WORDS = Object.freeze({
  'backend-link': 'The backend is resetting the piano’s Bluetooth box…',
  'backend-speaker': 'The backend is resetting the piano speaker…',
  'doctor-auto': 'The tablet is fixing the piano link…',
  'doctor-person': 'Someone is fixing the piano link…',
});

/**
 * Who holds the repair lease, in words, with the seconds left: "The backend is resetting … (40 s)".
 * Null when nobody holds it or it ran out.
 */
export function leaseLine(lease, nowMs) {
  if (!lease?.owner) return null;
  const left = Number.isFinite(lease.expiresAt) ? Math.ceil((lease.expiresAt - nowMs) / 1000) : null;
  if (left !== null && left <= 0) return null;
  const words = LEASE_WORDS[lease.owner] || 'Another repair is running…';
  return left === null ? words : `${words} (${left} s)`;
}

const holds = (lease, owners, nowMs) => Boolean(lease?.owner && owners.includes(lease.owner) && (!Number.isFinite(lease.expiresAt) || lease.expiresAt > nowMs));

const rttWords = (ms) => (Number.isFinite(ms) && ms >= 0 ? ` (${Math.round(ms)} ms)` : '');

/** The doctor reads the piano as off: its USB power reads off. */
export function pianoIsOff(doctor) {
  return doctor?.pianoOnUsb === false || doctor?.check?.pianoOnUsb === false || doctor?.verdict === 'piano-off-usb';
}

/** The MIDI box does not answer: hung, unpowered or off the network. */
const boxAway = (doctor) => doctor?.verdict === 'jamcorder-unreachable';

/**
 * Would a Fix do nothing? With the box away, a tablet that reports `jamcorder.box` tries its
 * Bluetooth once per incident; after that, and on an older tablet (which tries nothing), only a
 * person at the box can help.
 */
function fixIsSpent(doctor) {
  if (!boxAway(doctor)) return false;
  if (typeof doctor.jamcorder?.box !== 'string') return true;
  const last = doctor.lastFix;
  return last?.reason === 'box-unreachable' && Boolean(last.incidentId) && last.incidentId === doctor.incidentId;
}

/** What to do about a box that is away. An older tablet's advice says "wait a minute" for ever, so it is not used. */
const boxDetail = (doctor) => (typeof doctor.jamcorder?.box === 'string' && doctor.advice
  ? doctor.advice : `${VERDICT_WORDS['jamcorder-unreachable']}. ${WORDS.boxStep}`);

/**
 * The piano link card.
 * @param {object} input
 * @param {object|null} input.doctor
 * @param {object|null} input.loopback
 * @param {boolean} [input.probing] a Test probe is in flight
 * @param {number} [input.probeMisses] consecutive probes that got no echo
 * @param {boolean} [input.fixRunning] the panel started a fix and it has not ended
 * @param {number} input.nowMs
 * @returns {{state: 'working'|'checking'|'not-working'|'off'|'repairing', title: string, detail: string|null, showFix: boolean, lease: string|null}}
 */
export function pianoCard({ doctor = null, loopback = null, probing = false, probeMisses = 0, fixRunning = false, nowMs = 0 } = {}) {
  const lease = leaseLine(doctor?.lease, nowMs);
  const repairing = fixRunning || Boolean(doctor?.fixing) || holds(doctor?.lease, ['doctor-auto', 'doctor-person', 'backend-link'], nowMs);
  if (repairing) return { state: 'repairing', title: 'Fixing the piano link…', detail: null, showFix: false, lease };
  if (pianoIsOff(doctor)) return { state: 'off', title: WORDS.pianoOff, detail: null, showFix: false, lease };
  const echoAge = loopback?.lastEchoAgoMs;
  const fresh = Number.isFinite(echoAge) && echoAge >= 0 && echoAge <= ECHO_FRESH_MS;
  if (fresh) return { state: 'working', title: `${WORDS.pianoWorking}${rttWords(loopback.rttMs)}`, detail: null, showFix: false, lease };
  const verdict = doctor?.verdict;
  // `checking` is the doctor's own: a failed probe not yet confirmed, or a piano still booting.
  const failed = (verdict && verdict !== 'ok' && verdict !== 'checking') || probeMisses >= PROBES_TO_FAIL || loopback?.outVerified === false;
  if (probing || !failed) return { state: 'checking', title: WORDS.pianoChecking, detail: null, showFix: false, lease };
  // A silent piano is restarted by the backend (the tablet cannot cut the piano's power): no Fix button.
  return { state: 'not-working', title: WORDS.pianoNotWorking, detail: boxAway(doctor) ? boxDetail(doctor) : verdictWords(verdict, doctor?.advice), showFix: verdict !== 'piano-silent' && !fixIsSpent(doctor), lease };
}

/** The speaker is unpaired: the tablet's bond is gone, or the last deep fix said it needs pairing. */
export function speakerNeedsPairing(speaker, doctor) {
  return speaker?.bondState === 'none' || doctor?.lastFix?.speakerNeedsPairing === true;
}

/**
 * The speaker card.
 * @param {object} input
 * @param {object|null} input.speaker the tablet's speaker object
 * @param {object|null} input.repair the backend's speaker repair status
 * @param {boolean} [input.repairStarting] the panel just asked the backend to repair
 * @param {boolean} [input.pianoOff]
 * @param {object|null} [input.doctor]
 * @param {number} input.nowMs
 * @returns {{state: 'working'|'not-working'|'off'|'repairing'|'unknown', title: string, detail: string|null, showFix: boolean, pair: boolean, gaveUp: boolean, lease: string|null}}
 */
export function speakerCard({ speaker = null, repair = null, repairStarting = false, pianoOff = false, doctor = null, nowMs = 0 } = {}) {
  const lease = holds(doctor?.lease, ['backend-speaker'], nowMs) ? leaseLine(doctor.lease, nowMs) : null;
  const base = { detail: null, showFix: false, pair: false, gaveUp: false, lease };
  if (repairStarting || repair?.phase === 'recovering' || lease) return { ...base, state: 'repairing', title: 'Fixing the piano speaker…' };
  if (pianoOff) return { ...base, state: 'off', title: WORDS.pianoOff };
  if (!speaker) return { ...base, state: 'unknown', title: WORDS.pianoChecking };
  if (speaker.connected === true && speaker.proxyReady === true) return { ...base, state: 'working', title: WORDS.speakerWorking };
  const pair = speakerNeedsPairing(speaker, doctor);
  return { ...base, state: 'not-working', title: WORDS.speakerNotWorking, showFix: true, pair, gaveUp: repair?.phase === 'gave-up', detail: pair ? 'The speaker isn’t paired with the tablet.' : null };
}

/** The "Try the deep fix" button shows only after a person-run Fix ended unfixed. It resets the tablet, so never for a box that is away. */
export function showDeepFix({ outcome, doctor }) {
  return outcome === 'unfixed' && !boxAway(doctor) && doctor?.verdict !== 'tablet-stuck' && doctor?.lease !== undefined && !doctor?.fixing;
}

/** Raw readings for Advanced: [label, value] rows; a reading that is missing shows a dash. */
export function rawReadings({ doctor = null, loopback = null, speaker = null } = {}) {
  const pick = (value) => (value === undefined || value === null || value === '' ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value));
  const jam = doctor?.jamcorder || {};
  const check = doctor?.check || {};
  return [
    ['Verdict', pick(doctor?.verdict)],
    ['Bluetooth link (ble.state)', pick(doctor?.bleState ?? check.bleState ?? (check.bleConnected === undefined ? undefined : check.bleConnected ? 'connected' : 'down'))],
    ['GATT connected', pick(doctor?.gattConnected ?? check.gattConnected ?? check.bleConnected)],
    ['Piano box up', pick(jam.up)],
    ['Piano box', pick(jam.box)],
    ['Piano box clients', pick(jam.clients)],
    ['Subscribed clients', pick(jam.subscribed)],
    ['MTU', pick(jam.mtu)],
    ['Bond (piano)', pick(doctor?.bond ?? check.bond)],
    ['Bond (speaker)', pick(speaker?.bondState)],
    ['Last echo (ms ago)', pick(loopback?.lastEchoAgoMs)],
    ['Echo round trip (ms)', pick(loopback?.rttMs)],
    ['Last error', pick(speaker?.lastError ?? doctor?.lastFix?.error ?? doctor?.lastFix?.reason)],
  ];
}
