import { randomUUID } from 'node:crypto';
import { decodeBleHeartRate } from './decoders/heart_rate.mjs';

// Reads the BLE helper's output for a recording collector. A take must know
// when each value was captured and that its connection never dropped.

/** Capture time in epoch ms. A time without a UTC offset proves nothing. */
export function observationTime({ timestamp } = {}) {
  return typeof timestamp === 'string' && /(?:Z|[+-][0-9]{2}:[0-9]{2})$/.test(timestamp) ? Date.parse(timestamp) : NaN;
}

export function recordingHeartRate(message) {
  const measuredAt = observationTime(message);
  const reading = decodeBleHeartRate(message.data);
  return reading && Number.isSafeInteger(measuredAt) ? { kind: 'heart-rate', measuredAt, values: { bpm: reading.hr } } : null;
}

export function trackConnection(previous, message) {
  // Each successful subscription begins a new connection, even if the helper's
  // preceding disconnect record was lost. A heartbeat changes nothing.
  if (message.status === 'listening') return randomUUID();
  if (message.status === 'alive') return previous;
  if ('status' in message || message.error) return null;
  return previous;
}

const helperLineLimit = 4096;

function isHelperRecord(message) {
  return message && typeof message === 'object' && !Array.isArray(message)
    && (typeof message.status === 'string' && message.status.length > 0
      || typeof message.error === 'string' && message.error.length > 0
      || ['data', 'hr_data'].includes(message.type) && Array.isArray(message.data));
}

/** One JSON record per line. An unreadable or overlong line drops the connection. */
export function readHelperMessages(stream, handle, invalidate) {
  let pending = Buffer.alloc(0);
  let skipping = false;

  function read(line) {
    if (!line) return;
    let message;
    try { message = JSON.parse(line); } catch { /* reported below */ }
    if (!isHelperRecord(message)) return invalidate();
    try { handle(message); } catch { invalidate(); }
  }

  stream.on('data', data => {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    for (let start = 0; start < chunk.length;) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      if (!skipping && pending.length + end - start > helperLineLimit) {
        pending = Buffer.alloc(0);
        skipping = true;
        invalidate();
      } else if (!skipping) {
        pending = Buffer.concat([pending, chunk.subarray(start, end)]);
        if (newline !== -1) {
          const line = pending.toString('utf8').trim();
          pending = Buffer.alloc(0);
          read(line);
        }
      }
      if (newline !== -1) skipping = false;
      start = end + 1;
    }
  });
  stream.once('end', () => { if (pending.length) invalidate(); });
}
