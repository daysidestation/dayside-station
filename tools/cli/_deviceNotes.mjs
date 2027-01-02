/**
 * Notes played into a device whose keyboard reaches its page over the station's event bus, as the office's does: the
 * MIDI recorder at the keyboard sends them as messages on the `midi` topic, and the page reads them there.
 *
 * Here the same messages are sent by the same door (a WebSocket client of the station), with the timing the Android
 * path has: each note is pressed at its `at` (ms from the start, 0 when left out) and let go `ms` later (450).
 * Every screen that listens to `midi` hears them. Nothing is played on a device that was not asked for by its id: only a
 * Linux terminal that takes no `notes` command gets this path (`dscli device notes`).
 *
 * __docs/reference/cli/remote-control.md
 */
const HOLD_MS = 450;
const VELOCITY = 90;

const pause = ms => new Promise(done => setTimeout(done, ms));

/** `[{ note, at?, ms?, velocity? }]` as the messages of one piano, in the order they are sent: `[{ at, event, note, velocity }]`. */
export function framesOf(notes) {
  const frames = notes.flatMap(({ note, at = 0, ms = HOLD_MS, velocity = VELOCITY }) => [
    { at, event: 'note_on', note, velocity },
    { at: at + ms, event: 'note_off', note, velocity: 0 },
  ]);
  // Lifted before pressed when both fall on the same moment, so a repeated key is heard twice.
  return frames.map((frame, order) => ({ frame, order }))
    .sort((a, b) => a.frame.at - b.frame.at || (a.frame.event === b.frame.event ? 0 : a.frame.event === 'note_off' ? -1 : 1) || a.order - b.order)
    .map(({ frame }) => frame);
}

/** The station's socket from its address: `http://host:3111` is `ws://host:3111/ws`. */
export const busUrl = base => {
  const url = new URL('/ws', base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.href;
};

/** The socket, opened with the operator's key. Used unless a test gives its own. */
export async function openBus(url, { headers }) {
  const { default: WebSocket } = await import('ws');
  const socket = new WebSocket(url, { headers });
  await new Promise((done, fail) => { socket.once('open', done); socket.once('error', fail); });
  return { send: text => socket.send(text), close: () => socket.close() };
}

/**
 * @param {object} play
 * @param {string} play.url
 * @param {object} play.headers
 * @param {Array} play.notes
 * @param {{ open: Function, wait: (ms: number) => Promise<void> }} play.bus
 */
export async function playOnBus({ url, headers, notes, bus = {}, now = () => new Date() }) {
  const open = bus.open ?? openBus, wait = bus.wait ?? pause;
  const socket = await open(url, { headers });
  const frames = framesOf(notes);
  try {
    let at = 0;
    for (const frame of frames) {
      if (frame.at > at) { await wait(frame.at - at); at = frame.at; }
      socket.send(JSON.stringify({ source: 'piano', topic: 'midi', type: 'note', timestamp: now().toISOString(),
        data: { event: frame.event, note: frame.note, velocity: frame.velocity } }));
    }
  } finally { socket.close(); }
  return { via: 'event-bus', notes: notes.length, messages: frames.length };
}
