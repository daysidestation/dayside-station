/**
 * Names the code that kept the event loop from running.
 *
 * The lag monitor says that the process stood still, not what it was doing,
 * and the work that blocks longest often logs nothing. V8 samples the stack a
 * few times a second here; after a long pause the samples of that pause are
 * summed per function. Only function names and source places are kept.
 */
import { Session } from 'node:inspector';

const SAMPLE_US = 50_000;
// Reading a profile and starting the next one stops the process too: V8 walks
// the heap, about 0.4 s on half a gigabyte. So reads are rare. A pause that
// comes too soon after a read stays in the profile for the next one.
const READ_EVERY_MS = 5 * 60_000;
// The first one comes soon: the longest pauses follow a restart, and the next
// restart takes unread evidence with it.
const FIRST_READ_MS = 60_000;
/** Samples are held in memory until read, so an uneventful profile is renewed. */
const RENEW_MS = 6 * 60 * 60_000;
const OWN_CODE = /\/(__app_modules|__backend|__capabilities|__platforms|shared)\//;
/** What every request passes through: on top of any list, and never the cause. */
const PLUMBING = /\/node_modules\/|\/middleware\/|\/__backend\/src\/(app\.mjs|0_system\/runtime\/)/;

function place({ functionName, url, lineNumber }) {
  const at = url.replace(/^file:\/\//, '').replace(/^.*?\/(?=(__app_modules|__backend|__capabilities|__platforms|shared|node_modules)\/)/, '');
  return `${functionName || '(anonymous)'} ${at}:${lineNumber + 1}`;
}

const highest = (sums, count) => [...sums].sort((a, b) => b[1] - a[1]).slice(0, count)
  .map(([name, us]) => `${Math.round(us / 1000)} ms ${name}`);

/** Which functions the time between two moments was spent in (microseconds, V8's own clock). */
export function spentBetween({ nodes, samples = [], timeDeltas = [], startTime }, from, to) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parentOf = new Map(nodes.flatMap((node) => (node.children ?? []).map((id) => [id, node.id])));
  const within = new Map(); const itself = new Map();
  let clock = startTime;
  samples.forEach((sample, i) => {
    const before = clock;
    clock += timeDeltas[i];
    const spent = Math.min(clock, to) - Math.max(before, from);
    if (spent <= 0) return;
    const leaf = byId.get(sample).callFrame;
    // The wait for the tick before the pause began.
    if (leaf.functionName === '(idle)') return;
    const leafName = leaf.url ? place(leaf) : leaf.functionName;
    itself.set(leafName, (itself.get(leafName) ?? 0) + spent);
    const seen = new Set();
    for (let id = sample; id !== undefined; id = parentOf.get(id)) {
      const { callFrame } = byId.get(id);
      if (OWN_CODE.test(callFrame.url) && !PLUMBING.test(callFrame.url)) seen.add(place(callFrame));
    }
    for (const name of seen) within.set(name, (within.get(name) ?? 0) + spent);
  });
  return { within: highest(within, 20), itself: highest(itself, 5) };
}

const TICK_MS = 50;
const monotonicUs = () => Number(process.hrtime.bigint() / 1000n);

export function createStallProfile({ createSession = () => new Session(), now = () => Date.now() } = {}) {
  let session = null; let startedAt = 0; let unread = false; let readBefore = false;
  let ticker = null; let tickedAt = 0; let longest = { from: 0, to: 0 };

  function post(method, params) {
    let answer;
    // On its own thread a session answers before `post` returns.
    session.post(method, params, (error, result) => {
      if (error) throw new Error(error.message);
      answer = result;
    });
    return answer;
  }
  // The gap between two ticks is time in which nothing else could run either.
  function tick() {
    const at = monotonicUs();
    if (at - tickedAt > longest.to - longest.from) longest = { from: tickedAt, to: at };
    tickedAt = at;
  }
  function begin() {
    post('Profiler.start');
    startedAt = now();
    unread = false;
    longest = { from: 0, to: 0 };
    tickedAt = monotonicUs();
  }

  return {
    start() {
      if (session) return;
      session = createSession();
      session.connect();
      post('Profiler.enable');
      post('Profiler.setSamplingInterval', { interval: SAMPLE_US });
      begin();
      ticker = setInterval(tick, TICK_MS);
      ticker.unref?.();
    },
    /** What the longest pause since the last read was spent in; null while there is nothing to read. */
    take({ stalled }) {
      if (!session) return null;
      unread ||= stalled;
      if (now() - startedAt < (!unread ? RENEW_MS : readBefore ? READ_EVERY_MS : FIRST_READ_MS)) return null;
      readBefore = true;
      const wanted = unread; const { from, to } = longest;
      const stoppedAt = monotonicUs();
      const { profile } = post('Profiler.stop');
      begin();
      if (!wanted || to === from) return null;
      // V8's clock may count from another moment than ours; both are read at the stop.
      const offset = profile.endTime - stoppedAt;
      return {
        ms: Math.round((to - from) / 1000),
        endedAgoMs: Math.round((stoppedAt - to) / 1000),
        ...spentBetween(profile, from + offset, to + offset),
      };
    },
    stop() { clearInterval(ticker); session?.disconnect(); session = null; },
  };
}
