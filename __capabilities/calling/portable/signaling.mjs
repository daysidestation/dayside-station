export const CALL_MESSAGE_MAX = 32 * 1024;
const SIGNAL_BY_ROLE = {
  phone: new Set(['ready', 'offer', 'candidate', 'mute-state', 'media-retry', 'hangup', 'heartbeat', 'media-verified']),
  tv: new Set(['waiting', 'answer', 'candidate', 'mute-state', 'media-retry', 'hangup', 'heartbeat', 'media-verified']),
};

/** One independent offer/answer exchange, for either a call or a share. */
export const signalingState = () => ({
  sequence: new Map(), revision: new Map(), phase: 'setup', wasActive: false,
  signals: { phoneReady: false, tvWaiting: false, offerRevision: null,
    answerRevision: null, mediaVerified: new Set() },
});

function validatePhase(connection, message, revision) {
  const { type, role } = message;
  if (['heartbeat', 'hangup', 'mute-state', 'media-retry', 'ready', 'waiting'].includes(type)) return null;
  if (type === 'offer') {
    return role === 'phone' && connection.signals.tvWaiting ? null : 'UNEXPECTED_PHASE';
  }
  if (type === 'answer') {
    return role === 'tv' && connection.signals.offerRevision === revision ? null : 'UNEXPECTED_PHASE';
  }
  if (type === 'candidate') {
    return ['negotiating', 'verifying_media', 'reconnecting', 'active'].includes(connection.phase)
      ? null : 'UNEXPECTED_PHASE';
  }
  if (type === 'media-verified') {
    return ['verifying_media', 'reconnecting', 'active'].includes(connection.phase)
      && connection.signals.answerRevision === revision ? null : 'UNEXPECTED_PHASE';
  }
  return 'UNEXPECTED_PHASE';
}

/** Validate before advancing this connection. Returns a rejection code or null. */
export function acceptSignal(connection, message) {
  if (!SIGNAL_BY_ROLE[message.role]?.has(message.type)) return 'UNEXPECTED_SIGNAL';
  const revision = Number(message.revision);
  const sequence = Number(message.sequence);
  if (!Number.isInteger(revision) || revision < 0 || !Number.isInteger(sequence) || sequence < 0) {
    return 'INVALID_SIGNAL';
  }
  const key = `${message.role}:${revision}`;
  const last = connection.sequence.get(key) ?? -1;
  if (sequence <= last) return 'STALE_SIGNAL';
  const currentRevision = connection.revision.get(message.role) ?? revision;
  if (revision < currentRevision) return 'STALE_REVISION';
  const phaseError = validatePhase(connection, message, revision);
  if (phaseError) return phaseError;
  connection.revision.set(message.role, revision);
  connection.sequence.set(key, sequence);
  if (message.type === 'ready') connection.signals.phoneReady = true;
  if (message.type === 'waiting') connection.signals.tvWaiting = true;
  if (message.type === 'offer') {
    connection.phase = connection.wasActive ? 'reconnecting' : 'negotiating';
    connection.state = connection.phase;
    connection.signals.offerRevision = revision;
    connection.signals.answerRevision = null;
    connection.signals.mediaVerified = new Set();
  }
  if (message.type === 'answer') {
    connection.phase = 'verifying_media';
    connection.state = 'verifying_media';
    connection.signals.answerRevision = revision;
  }
  if (message.type === 'media-verified') {
    connection.signals.mediaVerified.add(message.role);
    if (connection.signals.mediaVerified.size === 2) {
      connection.phase = 'active'; connection.state = 'active'; connection.wasActive = true;
    }
  }
  return null;
}
