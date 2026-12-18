import { ReflexBallScanWindows } from '../application/ReflexBallScanWindows.mjs';

/**
 * Reflex Ball's pick windows, registered on the identity relay (once per
 * process), the way the reward scan intents are.
 */
export function composeReflexBallScanWindows({ identityRelay = null, clock = { now: () => Date.now() }, logger = null } = {}) {
  const windows = new ReflexBallScanWindows({ clock, logger });
  const offMatched = typeof identityRelay?.onMatched === 'function'
    ? identityRelay.onMatched((match) => windows.onMatched(match))
    : null;
  const offPick = typeof identityRelay?.onPickWindow === 'function'
    ? identityRelay.onPickWindow(() => windows.isOpen())
    : null;
  const unsubscribe = offMatched ? () => { offMatched(); offPick?.(); } : null;
  if (!unsubscribe) logger?.warn?.('fitness.reflex_ball.scan_windows.no_relay', {});
  return { windows, unsubscribe };
}
