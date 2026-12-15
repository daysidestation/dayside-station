/**
 * appClockOut — the Producer's notes on the Dayside Station app's clock (app 49+).
 *
 * The Producer's transport plans in the page (bars, swaps, jumps, loop, metronome,
 * count-in) and hands each note to the voice router at its due time. On the onboard
 * tier this sink queues the note to an open take in the app's sequencer
 * (seq.load {open} + seq.queue) at that due time plus APP_CLOCK_DELAY_MS, so a page
 * frame that runs late up to that margin no longer moves the note: the app writes it
 * on its own clock from one anchor.
 *
 * Every tier is either all onboard or all synth (the onboard tier supports every
 * channel or none), so the margin delays the whole mix alike; the page's visuals lead
 * the sound by that margin.
 *
 * The take starts at the first note and runs open until stop() (the router's panic).
 * When the app lacks the features, or a call fails (another mode loaded its own
 * take), `event()` returns false and the caller sends the note directly.
 */
import getLogger from '../../../../../../frontend/src/lib/logging/Logger.js';
import { hasTransportFeatures, loadTake, pianoSeq, onTransportFrame } from '../pianoTransport.js';

/** How far ahead of its due time a note is handed to the app: the jank it absorbs. */
export const APP_CLOCK_DELAY_MS = 120;
const NEEDS = ['open', 'queue'];
const nowMs = () => globalThis.performance?.now?.() ?? Date.now();

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'producer-app-clock' });
  return _logger;
}

let takeSeq = 0;

export function createAppClockOut({ delayMs = APP_CLOCK_DELAY_MS } = {}) {
  let take = null;          // { id, anchor } while an open take is playing
  let failed = false;       // gave up on the app for this take: the caller sends directly
  let pending = [];
  let flushScheduled = false;
  let queued = 0;
  let lateReported = 0;
  let unsubscribe = null;

  function available() {
    return !failed && hasTransportFeatures(NEEDS);
  }

  function start() {
    const id = `producer-${Date.now().toString(36)}-${(takeSeq += 1)}`;
    const loaded = loadTake(id, [], { open: true });
    const played = loaded?.ok ? pianoSeq('seq.play', { fromMs: 0, speed: 1 }) : null;
    if (!played?.ok) {
      failed = true;
      logger().warn('producer.playback.app-refused', { stage: loaded?.ok ? 'play' : 'load', error: (played || loaded)?.error ?? null });
      return false;
    }
    take = { id, anchor: nowMs() };
    queued = 0; lateReported = 0;
    unsubscribe?.();
    unsubscribe = onTransportFrame((frame) => {
      if (frame?.type !== 'seq.ended' || frame.id !== id) return;
      const late = frame.summary?.late || {};
      logger().info('producer.playback.app', {
        reason: frame.reason, events: frame.summary?.events ?? queued, queued, lateQueued: lateReported,
        writesFailed: frame.summary?.writesFailed ?? 0, echoesDropped: frame.summary?.echoesDropped ?? 0,
        ...Object.fromEntries(Object.entries(late).map(([k, v]) => [`late_${k}`, v])),
      });
      unsubscribe?.(); unsubscribe = null;
    });
    logger().info('producer.playback.app-start', { id, delayMs });
    return true;
  }

  function flush() {
    flushScheduled = false;
    if (!take || !pending.length) { pending = []; return; }
    const rows = pending;
    pending = [];
    const reply = pianoSeq('seq.queue', { id: take.id, rows });
    if (!reply?.ok) {
      failed = true;
      logger().warn('producer.playback.app-lost', { id: take.id, error: reply?.error ?? null });
      take = null;
      return;
    }
    queued += rows.length;
    lateReported += reply.late || 0;
  }

  /**
   * One MIDI message due at `atPerfMs` (performance.now()). True when the app took it;
   * false means send it directly now.
   */
  function event(status, d1, d2, atPerfMs) {
    if (!available()) return false;
    if (!take && !start()) return false;
    const at = Number.isFinite(atPerfMs) ? atPerfMs : nowMs();
    const t = Math.max(0, Math.round(at + delayMs - take.anchor));
    pending.push([t, status & 0xff, d1 & 0x7f, d2 & 0x7f]);
    if (!flushScheduled) {
      flushScheduled = true;
      queueMicrotask(flush);
    }
    return true;
  }

  /** Ends the take: the app releases what it holds. The next note starts a new take. */
  function stop() {
    pending = [];
    if (take) pianoSeq('seq.stop');
    take = null;
    failed = false;
  }

  return {
    available,
    event,
    stop,
    get playing() { return !!take; },
  };
}

export default createAppClockOut;
