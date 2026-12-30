/** How long after a launch the game may take to be seen playing. */
const SEEN_WITHIN_MS = 5 * 60_000;

/**
 * Who started the game on a console, for the play meter. The console cannot be asked, so the server notes each
 * launch it allowed: the latest one per device. A launch pays for one load. The first load seen within five
 * minutes takes it and keeps it for as long as it runs; the same game opened again by hand is a load of its own.
 * Kept in memory only: after a restart nobody is known to have started a game whose play was not yet seen.
 */
export class LaunchedGames {
  #launches = new Map(); // deviceId -> { contentId, startedBy, at, loadId }
  #clock;

  /** @param {{ clock?: () => number }} [deps] ms */
  constructor({ clock = Date.now } = {}) {
    this.#clock = clock;
  }

  /** @param {{ deviceId: string, contentId: string, startedBy: string|null }} launch `contentId` as the meter reports it */
  record({ deviceId, contentId, startedBy }) {
    this.#launches.set(deviceId, { contentId, startedBy, at: this.#clock(), loadId: null });
  }

  /** @returns {{ startedBy: string|null, player: null }|null} null when this load was not launched by the server */
  find({ deviceId, contentId, loadId = null }) {
    const launch = this.#launches.get(deviceId);
    if (!launch || launch.contentId !== contentId) return null;
    if (launch.loadId ? launch.loadId !== loadId : this.#clock() > launch.at + SEEN_WITHIN_MS) return null;
    launch.loadId = loadId;
    return { startedBy: launch.startedBy, player: null };
  }
}

export default LaunchedGames;
