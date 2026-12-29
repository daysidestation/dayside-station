/**
 * `intake:<id>` content source — a phone streaming to the playback hub, as a
 * playable live audio item.
 *
 *   intake:kc-s24  → what the phone is playing, streamed from the hub
 *   intake:        → every phone with a session (for menus and pickers)
 *
 * Reads sessions through the intake application's use cases, never the hub
 * gateway: an item exists only while the observer holds a session for it.
 *
 * The phone owns the timeline (`metadata.timeline: 'remote'`): position,
 * duration and play state come from the session, so there is nothing to
 * resume or seek locally. It is not marked `live`: it has a real timeline,
 * and `live` would make remotes treat it as live TV (no duration, "go to
 * live"). Title and artist follow
 * the AudioPlayer's fields (`title`, `metadata.artist`, `metadata.album`).
 * No resolveSiblings: the content-source contract keeps optional methods
 * absent when unsupported, and a missing method answers "no siblings".
 */

import { PlayableItem } from '../../../../../../__capabilities/content-catalog/server/items.mjs';
import { EntityNotFoundError } from '#domains/core/errors/index.mjs';

const ID_PATTERN = /^[a-z0-9-]+$/;

export class IntakeContentSource {
  #getIntakeSession;
  #listIntakeSessions;
  #streamPathPrefix;
  #logger;

  /**
   * @param {Object} deps
   * @param {{ execute: (id: string) => object }} deps.getIntakeSession
   * @param {{ execute: () => object[] }} deps.listIntakeSessions
   * @param {string} [deps.streamPathPrefix] - Public mount of the intake router
   * @param {Object} [deps.logger]
   */
  constructor({ getIntakeSession, listIntakeSessions, streamPathPrefix = '/api/v1/intake', logger = console } = {}) {
    if (typeof getIntakeSession?.execute !== 'function') throw new Error('IntakeContentSource: getIntakeSession required');
    if (typeof listIntakeSessions?.execute !== 'function') throw new Error('IntakeContentSource: listIntakeSessions required');
    this.#getIntakeSession = getIntakeSession;
    this.#listIntakeSessions = listIntakeSessions;
    this.#streamPathPrefix = streamPathPrefix.replace(/\/$/, '');
    this.#logger = logger;
  }

  get source() { return 'intake'; }
  get progressIdentity() { return 'intake'; }
  get prefixes() { return [{ prefix: 'intake' }]; }
  getCapabilities() { return ['playable']; }

  async getItem(id) {
    const sourceId = localId(id);
    if (!sourceId) return null;
    let session;
    try {
      session = this.#getIntakeSession.execute(sourceId);
    } catch (err) {
      if (err instanceof EntityNotFoundError) {
        this.#logger.debug?.('intake.content.no-session', { sourceId });
        return null;
      }
      throw err;
    }
    return this.#toItem(session);
  }

  async resolvePlayables(id) {
    const item = await this.getItem(id);
    return item ? [item] : [];
  }

  /** `intake:` (no id) lists every session; one session is not a container. */
  async getList(id) {
    if (localId(id)) return [];
    return this.#listIntakeSessions.execute().map((session) => this.#toItem(session));
  }

  #toItem(session) {
    const track = session.track || {};
    const durationMs = track.durationMs ?? null;
    return new PlayableItem({
      id: `intake:${session.sourceId}`,
      title: track.title || session.sourceName || session.sourceId,
      subtitle: track.artist ?? null,
      type: 'intake',
      mediaType: 'audio',
      mediaUrl: `${this.#streamPathPrefix}/${session.sourceId}/stream`,
      duration: durationMs ? durationMs / 1000 : null,
      resumable: false,
      thumbnail: null,
      metadata: {
        contentFormat: 'audio',
        timeline: 'remote',
        transport: 'remote',
        intakeId: session.sourceId,
        artist: track.artist ?? null,
        album: track.album ?? null,
        sourceName: session.sourceName ?? null,
        positionMs: session.positionMs ?? null,
        durationMs,
        playbackState: session.transport ?? null,
      },
    });
  }
}

/** The source id from `intake:<id>` or a bare `<id>`; '' when unusable. */
function localId(id) {
  const value = String(id ?? '').replace(/^intake:/, '').trim();
  return ID_PATTERN.test(value) ? value : '';
}

export default IntakeContentSource;
