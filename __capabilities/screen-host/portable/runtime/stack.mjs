import { createScope } from './scope.mjs';

async function check({ host, request }) {
  try {
    return await host.check(request);
  } catch {
    return 'unavailable';
  }
}

export function createStack(home) {
  const frames = [];
  let disposed = false;
  let revision = 0;
  let checking = false;
  let focused;
  let returning;

  function active() {
    const scope = focused?.scope;
    return checking || !scope || scope.signal.aborted ? null : scope;
  }

  function exit(frame, result) {
    const index = frames.indexOf(frame);
    if (index < 0) return;
    if (frame === frames.at(-1)) returning = { frame, result };
    frames.splice(index, 1);
    void recheck();
  }

  async function push(host, request, restore) {
    if (disposed) return 'unavailable';
    if (checking || (frames.length && !active())) return 'pending';
    const caller = focused;
    const version = ++revision;
    checking = true;
    const decision = await check({ host, request });
    if (version !== revision) return 'unavailable';
    checking = false;
    if (caller?.scope.signal.aborted) return 'unavailable';
    if (decision !== 'ready') return decision;

    const frame = { host, request, restore, caller };
    frame.scope = createScope(result => exit(frame, result));
    frames.push(frame);
    focused = frame;
    try {
      frame.scope.own(host.mount(request, frame.scope));
      return 'ready';
    } catch {
      frame.scope.revoke();
      await recheck();
      return 'unavailable';
    }
  }

  async function recheck() {
    if (disposed) return;
    const version = ++revision;
    checking = true;
    // A slow descendant must not delay revocation of a denied caller.
    await Promise.all([...frames].map(async frame => {
      const decision = frame.scope.signal.aborted ? 'unavailable' : await check(frame);
      if (version !== revision) return;
      frame.decision = decision;
      if (frame.scope.signal.aborted || !['ready', 'pending'].includes(decision)) {
        frames.splice(frames.indexOf(frame), 1);
        frame.scope.revoke();
      }
    }));
    if (version !== revision) return;
    const next = frames.at(-1);
    if (next?.decision === 'pending') return;
    checking = false;
    const changed = focused !== next;
    focused = next;
    if (changed) {
      if (next) next.restore();
      else home();
    }
    // Focus restoration can start a new check. Let its decision govern delivery.
    if (version !== revision) return;
    const delivery = returning;
    returning = undefined;
    if (delivery && delivery.frame.caller === next && !next?.scope.signal.aborted) {
      delivery.frame.host.onExit(delivery.result);
    }
  }

  function dispose() {
    disposed = true;
    revision++;
    focused = returning = undefined;
    for (const frame of frames.splice(0).reverse()) frame.scope.revoke();
  }

  return { push, recheck, active, dispose };
}
