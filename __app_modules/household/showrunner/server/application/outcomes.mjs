/** What a command to a screen came to, and the sentence a parent reads when it failed. */
export const on = () => ({ ok: true, status: 'on' });
export const sent = () => ({ ok: true, status: 'sent' });
export const failed = (code, reason) => ({ ok: false, status: 'failed', code, reason });
export const cancelled = () => failed('SUPERSEDED', 'A newer tap took its place.');

export function screenName(room) {
  const label = room.label.toLowerCase();
  const kind = room.kind === 'piano' ? 'tablet' : 'TV';
  return new RegExp(`\\b${kind}$`, 'i').test(label) ? `The ${room.label}` : `The ${label} ${kind}`;
}

// The piano page words these itself, for the parent holding the phone.
const STAGE_CODES = new Set(['KARAOKE_CLOSED', 'SPEAKER_OFF', 'UNKNOWN_USER', 'UNSUPPORTED_CONTENT', 'SCORE_NOT_LOADED', 'STAGE_NOT_APPLIED']);

/** The command went out and nothing came back: the screen may have done it all the same. */
export const unanswered = (result) => result?.code === 'DEVICE_REFUSED' && /timeout/i.test(result.error ?? '');

/** A refusal or a missing answer from the device services, in words. */
export function commandFailure(room, result) {
  const name = screenName(room);
  const code = result?.code ?? 'NOT_APPLIED';
  if (STAGE_CODES.has(code) && result.error) return failed(code, result.error);
  if (code === 'DEVICE_OFFLINE' || unanswered(result)) {
    return failed(code, `${name} is not answering. Is it on?`);
  }
  if (code === 'NO_RECEIVER') return failed(code, `${name} is on, but it is not taking commands yet. Wait a few seconds, then tap again.`);
  if (code === 'UNSUPPORTED' || code === 'INVALID_ENVELOPE') return failed(code, `${name} does not know how to do that. Its page may need a reload.`);
  if (code === 'PLAYBACK_OWNER_UNAVAILABLE') return failed(code, `Nothing is playing on ${name.charAt(0).toLowerCase()}${name.slice(1)}.`);
  return failed(code, `${name} did not do that. Tap to try again.`);
}
