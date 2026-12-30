import { ArcadeGameSession, ArcadeGameSessionEndReason } from "../../domain/entities/ArcadeGameSession.mjs";
import { ArcadeGameSessionState } from "../../domain/value-objects/ArcadeGameSessionState.mjs";

/**
 * Fold one observation of a device into its play session.
 *
 * This is the single convergence point for every play surface in the house. A
 * surface that reports its own lifecycle calls it through the API; a surface we
 * can only watch from outside is polled by a scheduler that calls it with the
 * same shape. Neither this use case nor the domain beneath it knows which kind
 * of surface produced the observation — only how precisely it was measured.
 *
 * Debouncing belongs to the SOURCE, not here. A momentary flicker in how a
 * device is watched is an artifact of the watching, so the adapter settles it
 * before reporting. By the time an observation arrives it is taken at face
 * value, which keeps this use case free of "is it really gone?" heuristics.
 */
export class RecordArcadeGameObservation {
  #sessions; #announcer; #newSessionId; #trustedGapMs; #startFor; #onStartFailed; #onClosed; #onSeen; #logger;

  /**
   * @param {Function} [deps.startFor] ({deviceId, surface, contentId, loadId}) -> {startedBy, player} | null:
   *   who started this game there, as the server recorded it. `startedBy` null: somebody unknown did.
   * @param {Function} [deps.onStartFailed] ({deviceId, contentId, code}) -> void|Promise: a game did not start there.
   *   `code` is one of `gameStartFailures.mjs`.
   * @param {Function} [deps.onClosed] ({deviceId, sendId, why}) -> void|Promise: a game that was sent there was
   *   closed. `why` is one of `gameCloseReasons.mjs`.
   * @param {Function} [deps.onSeen] ({deviceId, contentId, at}) -> void: that screen shows this game, at that time (ms).
   */
  constructor({ sessions, announcer = null, newSessionId, trustedGapMs, startFor = () => null, onStartFailed = () => {}, onClosed = () => {}, onSeen = () => {}, logger = console }) {
    if (!sessions) throw new Error('RecordArcadeGameObservation requires a sessions repository');
    if (typeof newSessionId !== 'function') throw new Error('RecordArcadeGameObservation requires newSessionId()');
    if (!Number.isFinite(trustedGapMs) || trustedGapMs <= 0) {
      throw new Error('RecordArcadeGameObservation requires a positive trustedGapMs');
    }
    this.#sessions = sessions;
    this.#announcer = announcer;
    this.#newSessionId = newSessionId;
    this.#trustedGapMs = trustedGapMs;
    this.#startFor = startFor;
    this.#onStartFailed = onStartFailed;
    this.#onClosed = onClosed;
    this.#onSeen = onSeen;
    this.#logger = logger;
  }

  /**
   * @param {Object} input
   * @param {string} input.deviceId
   * @param {string} input.surface        Kind of play surface, never a vendor name.
   * @param {string|null} [input.userId]  Who the surface says is playing. They pay only when no start is on record.
   * @param {string|null} [input.grantRef] The authorisation this play is charged against.
   * @param {Object} input.observation    { state, observedAt, confidenceMs, content }, and `failure: { code }`
   *   beside `loaded: false` when a game did not start: it opens no session and bills nothing. `closed: { sendId, why }`
   *   beside `loaded: false` when a game that was sent there was closed, and not merely reloaded.
   */
  async execute({ deviceId, surface, userId = null, grantRef = null, observation }) {
    const {
      state, observedAt, confidenceMs = 0, content = null,
      loadId = null, loadedAt = null, controllers = null, failure = null, closed = null,
    } = observation || {};
    // Compatibility for the original observation shape. New producers must say
    // whether a game is loaded; an identified game was necessarily loaded.
    const loaded = observation && Object.prototype.hasOwnProperty.call(observation, 'loaded')
      ? observation.loaded
      : (content?.contentId ? true : null);
    let session = await this.#sessions.findOpenForDevice(deviceId);
    const result = { session: null, started: false, ended: null, accruedMs: 0, switched: false };

    const nowPlayingId = content?.contentId ?? null;
    const openContentId = session?.content?.contentId ?? null;
    const loadChanged = Boolean(session && (
      (loadId && session.loadId && loadId !== session.loadId)
      || (!loadId && !session.loadId && nowPlayingId && openContentId && nowPlayingId !== openContentId)
    ));

    // Word of an earlier load that is gone, late because the server could not be reached then: it says nothing of
    // the load that is there now.
    if (loaded === false && session?.loadedAt && loadedAt && Date.parse(session.loadedAt) !== Date.parse(loadedAt)) {
      if (closed) await this.#closed({ deviceId, sendId: closed.sendId, why: closed.why });
      return { ...result, session };
    }
    if (loaded === true && nowPlayingId) this.#seen({ deviceId, contentId: nowPlayingId, at: Date.parse(observedAt) });

    // Nothing is loaded any more, or a different game is: the old session is
    // over. Content identity changing is a real end plus a real start, so time
    // is never silently carried from one title to the next.
    if (session && (loaded === false || loadChanged)) {
      session.end({
        endedAt: observedAt,
        reason: loadChanged ? ArcadeGameSessionEndReason.SWITCHED : ArcadeGameSessionEndReason.QUIT,
      });
      await this.#sessions.save(session);
      this.#logger.info?.('arcade.session.ended', {
        sessionId: session.id, deviceId, surface, userId: session.userId,
        grantRef: session.grantRef, contentId: openContentId,
        playedMs: session.playedMs, confidenceMs: session.confidenceMs,
        reason: session.endReason, switched: loadChanged,
      });
      await this.#announce('ended', session);
      result.ended = session;
      result.switched = loadChanged;
      session = null;
    }

    if (loaded === false && closed) await this.#closed({ deviceId, sendId: closed.sendId, why: closed.why });

    if (loaded === false && failure) {
      await this.#startFailed({ deviceId, contentId: nowPlayingId, code: failure.code });
      return result;
    }

    // An unknown play state can neither open nor bill a session. It remains
    // inert while load state is also unknown, but a definitive unload or load
    // switch above still closes the old session.
    if (state === ArcadeGameSessionState.UNKNOWN) {
      if (!session) return result;
      session.observe({ state, observedAt, confidenceMs, controllers });
      await this.#sessions.save(session);
      await this.#announce('progress', session, observation);
      result.session = session;
      return result;
    }

    if (!session) {
      // Only a confirmed PLAYING observation may open a session (FR-1): a game
      // that is merely loaded, or paused at a menu, has not started.
      if (state !== ArcadeGameSessionState.PLAYING || loaded !== true) return result;
      const id = this.#newSessionId();
      session = ArcadeGameSession.open({
        id, deviceId, surface, content, loadId, loadedAt, grantRef, trustedGapMs: this.#trustedGapMs,
        ...await this.#paidBefore({ deviceId, loadId, loadedAt })
          ?? this.#whoPays({ sessionId: id, deviceId, surface, contentId: nowPlayingId, loadId, userId }),
      });
    } else {
      const contentAttribution = session.attributeContent(content);
      // Asked again while nobody pays: once the title is known, or when the surface names a player.
      const { userId: payer, participants } = !session.userId && (contentAttribution.attributed || userId)
        ? this.#whoPays({
          sessionId: contentAttribution.attributed ? session.id : null, deviceId, surface,
          contentId: session.content?.contentId ?? null, loadId: session.loadId ?? loadId, userId,
        })
        : { userId: null, participants: [] };
      const userAttribution = session.attributeUser(payer);
      participants.forEach((person) => session.addParticipant(person));
      const loadAttribution = session.attributeLoad({ loadId, loadedAt });
      if (contentAttribution.attributed || userAttribution.attributed || loadAttribution.attributed) {
        this.#logger.info?.('arcade.session.attributed', {
          sessionId: session.id, deviceId, userId: session.userId,
          contentId: session.content?.contentId ?? null, loadId: session.loadId,
        });
      }
    }

    const folded = session.observe({ state, observedAt, confidenceMs, controllers });
    await this.#sessions.save(session);

    result.session = session;
    result.started = folded.started;
    result.accruedMs = folded.accruedMs;

    if (folded.started) {
      this.#logger.info?.('arcade.session.started', {
        sessionId: session.id, deviceId, surface, userId: session.userId,
        contentId: nowPlayingId, grantRef, startedAt: session.startedAt,
        confidenceMs: session.confidenceMs,
      });
      await this.#announce('started', session);
    } else if (!folded.stale) {
      await this.#announce('progress', session, observation);
    }

    if (folded.truncatedMs > 0) {
      // The observer went quiet mid-session. The unbillable remainder is a blind
      // spot for reconciliation, and is loud on purpose — silent gaps are how a
      // meter drifts without anyone noticing.
      this.#logger.warn?.('arcade.session.gap_truncated', {
        sessionId: session.id, deviceId,
        accruedMs: folded.accruedMs, truncatedMs: folded.truncatedMs,
      });
    }

    return result;
  }

  /** Whoever listens must not cost the page its answer. */
  async #startFailed(failed) {
    this.#logger.warn?.('arcade.game.start_failed', failed);
    try { await this.#onStartFailed(failed); }
    catch (error) { this.#logger.warn?.('arcade.game.start_failed_unheard', { ...failed, error: error.message }); }
  }

  #seen(shown) {
    try { this.#onSeen(shown); }
    catch (error) { this.#logger.warn?.('arcade.game.seen_unheard', { ...shown, error: error.message }); }
  }

  async #closed(closed) {
    this.#logger.info?.('arcade.game.closed', closed);
    try { await this.#onClosed(closed); }
    catch (error) { this.#logger.warn?.('arcade.game.close_unheard', { ...closed, error: error.message }); }
  }

  /**
   * A session closed while its game ran on (a restart, a long blind spot) goes on under the same payer. It is the
   * same load when id and time both match: a page counts its launches from one again after a reload.
   */
  async #paidBefore({ deviceId, loadId, loadedAt }) {
    if (!loadId || !loadedAt) return null;
    const last = await this.#sessions.findCurrentForDevice(deviceId);
    if (!last?.userId || last.loadId !== loadId || Date.parse(last.loadedAt) !== Date.parse(loadedAt)) return null;
    return { userId: last.userId, participants: last.participants };
  }

  /**
   * Whoever started the game pays, by the server's own record; the surface's word counts only without one.
   * A start by somebody unknown is charged to nobody, and logged when `sessionId` is given. So is a game not yet
   * known, whoever the surface names: a payer never changes, and the record may name another once it is.
   */
  #whoPays({ sessionId, deviceId, surface, contentId, loadId, userId }) {
    if (!contentId) return { userId: null, participants: [] };
    const start = this.#startFor({ deviceId, surface, contentId, loadId });
    if (!start) return { userId, participants: [] };
    if (!start.startedBy && sessionId) {
      this.#logger.info?.('arcade.session.payer_unknown', { sessionId, deviceId, contentId });
    }
    return { userId: start.startedBy, participants: start.player ? [start.player] : [] };
  }

  async #announce(kind, session, observation) {
    if (!this.#announcer) return;
    try {
      await this.#announcer[kind](session, observation);
    } catch (error) {
      // Losing a broadcast is a visibility problem; losing the session would be
      // a money problem. Never let the former become the latter.
      this.#logger.warn?.('arcade.session.announce_failed', {
        kind, sessionId: session?.id, error: error.message,
      });
    }
  }
}

export default RecordArcadeGameObservation;
