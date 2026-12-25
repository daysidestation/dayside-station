/**
 * Long recordings of the room, made by the piano tablet.
 *
 * The tablet sends pieces while it records, then says it is finished. Finishing is answered as
 * soon as every piece is here; joining them into one file happens after, and again after a
 * restart if it was cut short. Sending a piece or a finish twice changes nothing.
 */
export const ROOM_RECORDING_ID = /^\d{8}-\d{6}-[a-z0-9]{4}$/;

export class RoomRecordings {
  #store; #logger;
  #making = new Map();
  #failed = new Set();

  /** Whether `id` has the shape of a recording's name. The router asks before it looks one up. */
  isRecordingId(id) { return ROOM_RECORDING_ID.test(String(id)); }

  constructor({ store, logger = console }) {
    if (!store) throw new TypeError('RoomRecordings needs a store');
    this.#store = store;
    this.#logger = logger;
  }

  /** `stored`, or `damaged` when the bytes are not the ones the tablet meant to send. */
  async savePiece(id, number, bytes, sha256) {
    if (await this.#store.isMade(id)) return 'stored';
    return (await this.#store.savePiece(id, number, bytes, sha256)) ? 'stored' : 'damaged';
  }

  /** `{ok: true}`, or `{ok: false, missing}` naming the pieces that never came. */
  async finish(id, details) {
    if (await this.#store.isMade(id)) return { ok: true };
    const have = new Set(await this.#store.pieces(id));
    const missing = Array.from({ length: details.pieces }, (_, n) => n).filter((n) => !have.has(n));
    if (missing.length) {
      this.#logger.error?.('piano.room-recording.pieces-missing', { id, missing: missing.length, pieces: details.pieces });
      return { ok: false, missing };
    }
    this.#store.saveFinish(id, details);
    this.#logger.info?.('piano.room-recording.received', { id, pieces: details.pieces, durationMs: details.durationMs, reason: details.reason });
    this.#make(id);
    return { ok: true };
  }

  #make(id) {
    if (this.#making.has(id)) return this.#making.get(id);
    const work = this.#store.make(id).then(
      ({ durationMs }) => { this.#failed.delete(id); this.#logger.info?.('piano.room-recording.made', { id, durationMs }); },
      // The pieces are still there, and the next start tries again.
      (error) => { this.#failed.add(id); this.#logger.error?.('piano.room-recording.make-failed', { id, error: error.message }); },
    ).finally(() => this.#making.delete(id));
    this.#making.set(id, work);
    return work;
  }

  /** Join what a restart interrupted. One at a time. */
  async resume() {
    for (const id of await this.#store.incoming()) {
      if (ROOM_RECORDING_ID.test(id) && this.#store.finish(id)) await this.#make(id);
    }
  }

  /** Newest first. `state`: `receiving` from the tablet, `saving`, `failed` (kept in pieces) or `ready`. */
  async list() {
    const made = (await this.#store.made()).map((r) => ({
      id: r.id, title: r.title ?? null, startedAt: r.startedAt ?? null, durationMs: r.durationMs ?? null, reason: r.reason ?? null, state: 'ready',
    }));
    const known = new Set(made.map((r) => r.id));
    const coming = (await this.#store.incoming()).filter((id) => ROOM_RECORDING_ID.test(id) && !known.has(id)).map((id) => {
      const finish = this.#store.finish(id);
      return {
        id, title: null, startedAt: finish?.startedAt ?? null, durationMs: finish?.durationMs ?? null, reason: finish?.reason ?? null,
        state: finish ? (this.#failed.has(id) ? 'failed' : 'saving') : 'receiving',
      };
    });
    return [...coming, ...made].sort((a, b) => b.id.localeCompare(a.id));
  }

  audio(id) { return this.#store.audio(id); }

  async rename(id, title) {
    if (!await this.#store.isMade(id)) return false;
    this.#store.rename(id, title);
    return true;
  }

  async remove(id, actorId) {
    if (!await this.#store.isMade(id)) return false;
    await this.#store.remove(id);
    this.#logger.info?.('piano.room-recording.deleted', { id, actorId });
    return true;
  }
}
