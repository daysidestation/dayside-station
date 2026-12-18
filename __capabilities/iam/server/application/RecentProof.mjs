export function needsRecentProof(action) {
  return /(?:^|[.:_-])(?:roles?|grants?|assign(?:ment)?|support|exports?|invite)(?:$|[.:_-])/i.test(action);
}

export function requireRecentProof(actor, action, now) {
  if (!['passkey', 'password-totp'].includes(actor?.authMethod)) return 'challenge';
  if (!needsRecentProof(action)) return 'allow';
  const at = actor.proofAt;
  return Number.isSafeInteger(now) && Number.isSafeInteger(at) && at >= 0 && at <= now && now - at <= 300000
    ? 'allow' : 'challenge';
}
