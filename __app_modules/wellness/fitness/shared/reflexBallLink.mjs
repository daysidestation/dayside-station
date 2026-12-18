// What the Reflex Ball Ready screen says about the ball. Built from the garage
// bridge's ble_device_status frames (every 5 s), so a broken chain names its
// break instead of always reading "asleep" (2026-12-18). With no status frame
// ever seen (an older bridge), it falls back to the ball's own link events.
export const BRIDGE_SILENT_MS = 20_000;
const PUNCH_FRESH_MS = 10_000;

const READY = { tone: 'ready', cause: 'connected', text: 'The ball is ready.' };
const ASLEEP = { tone: 'asleep', cause: 'scanning', text: 'The ball is asleep: a punch wakes it.' };
const FAULTS = {
  'no-ball': 'No ball is set up for this screen.',
  'not-watched': 'The garage bridge isn\'t watching the ball.',
  stuck: 'The ball\'s link is stuck. It restarts by itself.',
  restarting: 'The ball\'s link is restarting.',
  'bridge-silent': 'No word from the garage bridge.',
};
const fault = (cause) => ({ tone: 'fault', cause, text: FAULTS[cause] });

/**
 * @param {object} args
 * @param {string|null} args.ballId the ball's equipment id
 * @param {{ at: number, devices?: Array<{ equipmentId: string, state: string }> }|null} args.status the last status frame, `at` = when it arrived here (ms)
 * @param {string} [args.ballEvent] the ball's last link event: 'connected', 'asleep' or 'unknown'
 * @param {number|null} [args.lastPunchAt] when the last punch arrived, ms
 * @param {number} args.now
 * @returns {{ tone: 'ready'|'asleep'|'fault', cause: string, text: string }}
 */
export function ballLinkView({ ballId, status, ballEvent = 'unknown', lastPunchAt = null, now }) {
  if (ballId == null || ballId === '') return fault('no-ball');
  if (lastPunchAt != null && now - lastPunchAt < PUNCH_FRESH_MS) return READY;
  if (!status) return ballEvent === 'connected' ? READY : ASLEEP;
  if (now - status.at > BRIDGE_SILENT_MS) return fault('bridge-silent');
  const device = (status.devices || []).find((d) => String(d?.equipmentId) === String(ballId));
  if (!device || device.state === 'not-watched') return fault('not-watched');
  if (device.state === 'stuck' || device.state === 'restarting') return fault(device.state);
  return device.state === 'connected' ? READY : ASLEEP;
}
