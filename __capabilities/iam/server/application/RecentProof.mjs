export function needsRecentProof(action) {
  return /(?:^|[.:_-])(?:roles?|grants?|support|exports?|invite)(?:$|[.:_-])/i.test(action);
}

/** The session's owner unlocked it on their own phone, with a finger or the phone's lock. */
export const DEVICE_UNLOCK = 'device-unlock';
const UNLOCK_MS = 15 * 60_000;
const RECENT_MS = 5 * 60_000;

export function requireRecentProof(actor, action, now) {
  const unlocked = actor?.authMethod === DEVICE_UNLOCK;
  if (!unlocked && !['passkey', 'password-totp'].includes(actor?.authMethod)) return 'challenge';
  const recent = needsRecentProof(action);
  if (!recent && !unlocked) return 'allow';
  const at = actor.proofAt;
  return Number.isSafeInteger(now) && Number.isSafeInteger(at) && at >= 0 && at <= now
    && now - at <= (recent ? RECENT_MS : UNLOCK_MS) ? 'allow' : 'challenge';
}
