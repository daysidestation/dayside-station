/**
 * Action runner for mash bursts. Every burst runs the config's `on` list in
 * order, each action only once its `after` (Nth burst in the escalation window)
 * is reached. `log` always runs, listed or not. An unknown `do`, or a handler
 * that throws, is logged and skipped: a bad config line never takes the kiosk
 * down. Handlers are injected (the kiosk wires toast/mute/friction/home/notify).
 */
export function createMashRunner({ handlers = {}, logger = null }) {
  const warn = (event, data) => { try { logger?.warn?.(event, data); } catch { /* logging must not throw */ } };
  /**
   * Handlers are invoked in order and synchronously (an async handler is not
   * awaited before the next starts), so a burst's effects land in the same tick.
   * Resolves with the names that completed once any async handlers settle.
   */
  function run(burst, config, context = {}) {
    const actions = Array.isArray(config?.on) ? config.on : [];
    const pending = [];
    const call = (action) => {
      const handler = handlers[action.do];
      if (typeof handler !== 'function') { warn('piano.mash.action-unknown', { do: action.do, burst: burst.burst }); return; }
      const failed = (error) => warn('piano.mash.action-failed', { do: action.do, burst: burst.burst, error: error?.message ?? String(error) });
      try {
        const result = handler(action, burst, context);
        if (result && typeof result.then === 'function') pending.push(result.then(() => action.do, (e) => { failed(e); return null; }));
        else pending.push(Promise.resolve(action.do));
      } catch (error) { failed(error); }
    };
    call({ do: 'log', after: 1 });
    for (const action of actions) {
      if (action.do === 'log') continue;
      if ((action.after ?? 1) > burst.burst) continue;
      call(action);
    }
    return Promise.all(pending).then((names) => names.filter(Boolean));
  }
  return { run };
}

/**
 * Mute controller: local control off for a while, ALWAYS restored. Restores on
 * the timer, on dispose (unmount) and on `restore()` (call it when the output
 * link returns). A restore that cannot be sent stays pending until it can.
 */
export function createMuteController({ setLocalControl, setTimer = setTimeout, clearTimer = clearTimeout, logger = null }) {
  let timer = null;
  let pending = false; // local control may still be off
  function restore(reason = 'timer') {
    if (timer != null) { clearTimer(timer); timer = null; }
    if (!pending) return true;
    let ok = false;
    try { ok = setLocalControl(true) !== false; } catch { ok = false; }
    if (ok) { pending = false; logger?.info?.('piano.mash.unmuted', { reason }); }
    else logger?.warn?.('piano.mash.unmute-pending', { reason });
    return ok;
  }
  function mute(seconds) {
    if (timer != null) clearTimer(timer);
    let ok = false;
    try { ok = setLocalControl(false) !== false; } catch { ok = false; }
    if (!ok) { logger?.warn?.('piano.mash.mute-unavailable', { seconds }); return false; }
    pending = true;
    timer = setTimer(() => restore('timer'), seconds * 1000);
    return true;
  }
  /** Re-send the restore when the link comes back while one is still owed. */
  function onLinkUp() { if (pending && timer == null) restore('link-up'); }
  return { mute, restore, onLinkUp, dispose: () => restore('dispose'), isPending: () => pending };
}
