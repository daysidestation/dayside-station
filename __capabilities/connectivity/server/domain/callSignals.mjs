/**
 * Call signals cross a relay that can delay, repeat or reorder them. Home Line's rules:
 * one call and attempt, a revision per rebuilt peer connection, a sequence within it.
 */
export const CALL_SIGNALS = Object.freeze(['offer', 'answer', 'candidate', 'mute-state', 'hangup', 'ready', 'waiting', 'heartbeat', 'media-verified']);

export function createCallSignalGuard({ callId, attemptId }) {
  const last = new Map();
  return signal => {
    if (signal?.callId !== callId || signal.attemptId !== attemptId || !CALL_SIGNALS.includes(signal.type)
      || !Number.isSafeInteger(signal.revision) || !Number.isSafeInteger(signal.sequence)) return false;
    const seen = last.get(signal.peerId);
    if (seen && (signal.revision < seen.revision || signal.revision === seen.revision && signal.sequence <= seen.sequence)) return false;
    last.set(signal.peerId, { revision: signal.revision, sequence: signal.sequence });
    return true;
  };
}
