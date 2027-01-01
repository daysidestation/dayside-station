/** The app that shows a live game. `chess-watch/<game id>` opens it (chess manifest.yaml). */
const WATCH_APP = 'chess-watch';

/**
 * The screens of the house for ChessScreens, from what the station already knows of them.
 *
 * `services()` is asked on every use, because the station composes several of these after chess:
 *   devices          listDevices()
 *   placeOf          (id) → the id its main screen reports under. A device with several screens may have changed which
 *                    that is since it was last heard; any other device is its own
 *   tracker          current(id): what the screen last said it shows; null once it has been quiet for a while.
 *                    lastSaidIdle(id): whether its last report, over a connection it still has, was that it shows nothing
 *   handlers         isFresh(id): whether its page was heard taking commands a moment ago
 *   displayPower     isDisplayOn(id): the power sensor alone, `state: 'off'` only when it says so
 *   readingSessions  current(room), or null in a house without them
 *   readingRooms     () → { known, rooms }: room → { target, device }, null when the house has none; not `known` while
 *                    the station is still starting
 *   arcadeSessions   findCurrentForDevice(id), listTrackedDeviceIds()
 *   hasActiveCall    (id)
 *   wakeAndLoad      execute(id, query, options): the way every app is opened on a screen; isLoading(id)
 *   sessions         input(id, { action, commandId })
 */
export class HouseScreens {
  #services; #newId;

  constructor({ services, newId }) {
    if (typeof services !== 'function' || typeof newId !== 'function') throw new Error('HouseScreens requires services and newId');
    this.#services = services;
    this.#newId = newId;
  }

  /** What makes a screen busy. A read that fails throws: ChessScreens counts that as busy. */
  busy = Object.freeze({
    loading: (id) => this.#services().wakeAndLoad.isLoading(id),
    playing: (id) => {
      const { tracker, handlers, placeOf } = this.#services();
      const place = placeOf(id);
      const now = tracker.current(place);
      // A paused film is not `playing`, and somebody still means to go on with it.
      if (now?.playing || now?.scene?.kind === 'media') return true;
      // A screen at home says so once and is then quiet. Anything else that went quiet may still be up.
      if (!now && !tracker.lastSaidIdle(place)) throw new Error('The screen does not say what it shows');
      if (!handlers.isFresh(id)) throw new Error('The page on the screen no longer answers');
      return false;
    },
    reading: (id) => {
      const { readingSessions, readingRooms } = this.#services();
      if (!readingSessions) return false;
      const { known, rooms } = readingRooms();
      if (!known) throw new Error('The reading rooms are not known yet');
      return Object.entries(rooms ?? {}).some(([room, place]) => {
        const session = readingSessions.current(room);
        if (!session) return false;
        const where = session.target ?? place?.target ?? place?.device;
        // A session on a screen nobody can name may be on this one.
        return !where || where === id;
      });
    },
    arcade: async (id) => {
      const { arcadeSessions } = this.#services();
      const session = await arcadeSessions.findCurrentForDevice(id);
      if (session) return !session.isEnded();
      // The store answers a damaged record with null, like no record.
      if ((await arcadeSessions.listTrackedDeviceIds()).includes(id)) throw new Error('The arcade record cannot be read');
      return false;
    },
    call: (id) => this.#services().hasActiveCall(id),
  });

  list() {
    return this.#services().devices.listDevices().filter(({ capabilities }) => capabilities?.screen)
      .map(({ id, name }) => ({ id, name: name || id.replace(/[-_]/g, ' ') }));
  }

  async isOff(id) {
    return (await this.#services().displayPower.isDisplayOn(id)).state === 'off';
  }

  showing(id) {
    const { tracker, placeOf } = this.#services();
    const scene = tracker.current(placeOf(id))?.scene;
    // A film over the board leaves the app named under it.
    return scene?.kind === 'other' && scene.app?.id === WATCH_APP ? scene.app.sessionId ?? null : null;
  }

  async load(id, gameId, { isCancelled }) {
    const { wakeAndLoad, hasActiveCall } = this.#services();
    if (hasActiveCall(id)) return false;
    const result = await wakeAndLoad.execute(id, { display: `app:${WATCH_APP}/${gameId}` }, {
      dispatchId: this.#newId(), deferredRetry: false, keepVolume: true, origin: { kind: 'routine', name: 'Chess' }, sendKind: 'person',
      isCancelled: () => isCancelled() || hasActiveCall(id),
    });
    return result?.ok === true;
  }

  goHome(id) {
    return this.#services().sessions.input(id, { action: 'home', commandId: this.#newId() });
  }
}

export default HouseScreens;
