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

/** The longest stretch with no idle sample, and which functions it was spent in. */
export function longestStall({ nodes, samples = [], timeDeltas = [], startTime }) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parentOf = new Map(nodes.flatMap((node) => (node.children ?? []).map((id) => [id, node.id])));
  let best = null; let run = null; let clock = startTime;
  samples.forEach((id, i) => {
    clock += timeDeltas[i];
    if (byId.get(id).callFrame.functionName === '(idle)') { run = null; return; }
    run ??= { from: i, us: 0 };
    // A delta is the time since the sample before, so the first one of a run is idle time.
    if (i > run.from) run.us += timeDeltas[i];
    if (!best || run.us > best.us) best = { from: run.from, to: i, us: run.us, endedAt: clock };
  });
  if (!best) return null;

  const within = new Map(); const itself = new Map();
  for (let i = best.from + 1; i <= best.to; i += 1) {
    const spent = timeDeltas[i];
    const leaf = byId.get(samples[i]).callFrame;
    const leafName = leaf.url ? place(leaf) : leaf.functionName;
    itself.set(leafName, (itself.get(leafName) ?? 0) + spent);
    const seen = new Set();
    for (let id = samples[i]; id !== undefined; id = parentOf.get(id)) {
      const { callFrame } = byId.get(id);
      if (OWN_CODE.test(callFrame.url) && !PLUMBING.test(callFrame.url)) seen.add(place(callFrame));
    }
    for (const name of seen) within.set(name, (within.get(name) ?? 0) + spent);
  }
  return { ms: Math.round(best.us / 1000), endedAtUs: best.endedAt, within: highest(within, 15), itself: highest(itself, 5) };
}

export function createStallProfile({ createSession = () => new Session(), now = () => Date.now() } = {}) {
  let session = null; let startedAt = 0; let unread = false;

  function post(method, params) {
    let answer;
    // On its own thread a session answers before `post` returns.
    session.post(method, params, (error, result) => {
      if (error) throw new Error(error.message);
      answer = result;
    });
    return answer;
  }
  function begin() { post('Profiler.start'); startedAt = now(); unread = false; }

  return {
    start() {
      if (session) return;
      session = createSession();
      session.connect();
      post('Profiler.enable');
      post('Profiler.setSamplingInterval', { interval: SAMPLE_US });
      begin();
    },
    /** What the longest pause since the last read was spent in; null while there is nothing to read. */
    take({ stalled }) {
      if (!session) return null;
      unread ||= stalled;
      if (now() - startedAt < (unread ? READ_EVERY_MS : RENEW_MS)) return null;
      const wanted = unread;
      const { profile } = post('Profiler.stop');
      begin();
      if (!wanted) return null;
      const stall = longestStall(profile);
      if (!stall) return null;
      const { endedAtUs, ...rest } = stall;
      return { ...rest, endedAgoMs: Math.round((profile.endTime - endedAtUs) / 1000) };
    },
    stop() { session?.disconnect(); session = null; },
  };
}
