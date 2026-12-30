import { ArcadeGameSessionEndReason } from "../../domain/entities/ArcadeGameSession.mjs";

/** A page that was reloaded, by a deploy or a watchdog, is back well within this. */
export const SAME_PLAY_MS = 5 * 60 * 1000;

/**
 * Was this game being played on that screen a moment ago? A page that is reloaded says nothing as it goes, so its
 * session is still open, or was given up as lost. One that somebody ended, or whose time ran out, is over.
 *
 * @param {{ sessions: { findCurrentForDevice: Function }, now?: () => number }} deps
 * @returns {(play: { deviceId: string, contentId: string }) => Promise<boolean>}
 */
export const createWasPlaying = ({ sessions, now = () => Date.now() }) => async ({ deviceId, contentId }) => {
  const last = await sessions.findCurrentForDevice(deviceId);
  if (!last || last.content?.contentId !== contentId) return false;
  if (last.isEnded() && last.endReason !== ArcadeGameSessionEndReason.LOST) return false;
  return now() - Date.parse(last.lastObservedAt) <= SAME_PLAY_MS;
};
