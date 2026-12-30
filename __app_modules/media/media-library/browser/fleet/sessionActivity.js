import { playbackProgress } from '../../../../../shared/contracts/device-activity/playbackProgress.mjs';

/**
 * A player's session as the one activity it is, for a device whose activities have not been read or may not be.
 * It is drawn and worded like every other one. `still`: nobody hears from it now, so nothing moves on.
 */
export function sessionActivity(session, { still = false } = {}) {
  if (!session?.currentItem) return null;
  const progress = playbackProgress(session);
  return { activities: [{ id: session.sessionId ?? 'session', schema: 'media.playback', version: 1, label: 'Playback', primary: true,
    payload: { ...session, state: still ? null : session.state },
    ...(progress && { progress: [{ ...progress, advancing: progress.advancing && !still }] }) }] };
}
