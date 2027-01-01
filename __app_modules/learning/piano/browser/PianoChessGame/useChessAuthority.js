import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { chessRuleModule } from "../../../../../__capabilities/gaming/portable/rulesets/chess/ruleModule.mjs";
import { createCheckpointedLocalAuthority, isResumableSession } from "../../../../../__capabilities/gaming/browser/platform/authority/createCheckpointedLocalAuthority.js";
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { gameIdsOf, playedMoves, stepsOf } from '../../../../games/chess/portable/resumeSlot.mjs';
import { archiveGame, fetchResumableGame, saveGameRecord } from './chessApi.js';
import { createClosedGames } from './closedGames.js';
import { replayArchivedGame } from './chessResume.js';
import {
  askResumeServer, chooseResumeSource, RESUME_MAX_IDLE_MS, SERVER_ASK_TIMEOUT_MS,
} from '../game-platform/runtime/resumeChoice.js';
import { createSessionStanding } from '../game-platform/runtime/sessionStanding.js';
import { addHelpCounts, helpFromTally, laterHelp, NO_HELP, tallyOf } from './chessHelpTally.js';

const ACTOR = 'piano-player';
const NO_LINEAGE = Object.freeze({ gameIds: Object.freeze([]), base: 0 });
// The server keeps no more of a player's games than this (`MAX_SLOT_GAMES`).
const MAX_GAME_IDS = 12;
// How long a launch waits for the endings it sends again before it asks for the open game.
const RESEND_TIMEOUT_MS = 1000;
const joinIds = (...lists) => [...new Set(lists.flat())].slice(-MAX_GAME_IDS);

/**
 * THE SERVER IS THE SOURCE OF TRUTH FOR AN UNFINISHED GAME; this checkpoint is
 * a fast path. On 2026-10-09 the six-hour rule (`RESUME_MAX_IDLE_MS`, shared in
 * `resumeChoice.js`) discarded the only copy of a won position
 * (`chess.resume.stale-discarded {idleMs:45776902}`). The rule now decides only
 * whether the LOCAL checkpoint is used, and only gives way to a server copy
 * that is confirmed to exist — see `chooseResumeSource`.
 */
export { RESUME_MAX_IDLE_MS };

const askServer = (fetchResumable, userId) => askResumeServer(fetchResumable, userId, SERVER_ASK_TIMEOUT_MS);

let cachedLogger;
function logger() {
  if (!cachedLogger) cachedLogger = getLogger().child({ component: 'chess-authority' });
  return cachedLogger;
}

/** Ms since the last move landed, or null for a board nobody has moved on. */
export function sessionIdleMs(session, now = Date.now()) {
  const last = Number(session?.state?.history?.at?.(-1)?.logical_time);
  return Number.isFinite(last) ? Math.max(0, now - last) : null;
}

export function useChessAuthority({
  userId = 'household', initialFen, seed, playerColor = 'w', fetchResumable = fetchResumableGame,
  sendArchive = archiveGame,
  sendResult = saveGameRecord,
  // Off for a live game: the server holds that board (useLiveChessBoard),
  // and this screen's resume slot is never read, written or cleared by one.
  enabled = true,
} = {}) {
  const authorityRef = useRef(null);
  const sessionRef = useRef(null);
  const startPromiseRef = useRef(null);
  const generationRef = useRef(0);
  const [session, setSession] = useState(null);
  const [resumeInfo, setResumeInfo] = useState(null);
  const definition = { id: 'chess-standard', variant: 'standard', initial_fen: initialFen };
  const definitionKey = String(initialFen);
  const indexKey = `gaming:piano-chess:active:${userId}`;
  // Whether this game is still ranked, and the help it took. Saved with the
  // checkpoint and in the server's copy, so that a reload cannot clear either.
  const standing = useMemo(
    () => createSessionStanding({ namespace: 'gaming:piano-chess', userId, logger: logger() }), [userId],
  );
  const rankedRef = useRef(true);
  const [helpUsed, setHelpUsed] = useState(NO_HELP);
  const helpUsedRef = useRef(NO_HELP);
  // Help taken on this mount. A board takes hints before its saved game has
  // been found, and those belong to the game that is then resumed.
  const helpHereRef = useRef(NO_HELP);
  // The ids this game was saved under, and its steps (`stepsOf`) from before this
  // copy of it: a copy rebuilt from the server has no moves taken back before that.
  const lineageRef = useRef(NO_LINEAGE);
  const adoptStanding = useCallback((sessionId, { ranked, help }) => {
    rankedRef.current = ranked;
    helpUsedRef.current = help;
    setHelpUsed(help);
    const { gameIds, base } = lineageRef.current;
    standing.write(sessionId, { ranked, help: tallyOf(help), game_ids: gameIds, base_steps: base });
  }, [standing]);
  const persistent = Boolean(userId) && userId !== 'household';
  const closedGames = useMemo(
    () => (persistent ? createClosedGames({ userId, logger: logger() }) : null), [persistent, userId],
  );
  const sendArchiveRef = useRef(sendArchive);
  sendArchiveRef.current = sendArchive;
  const sendResultRef = useRef(sendResult);
  sendResultRef.current = sendResult;
  const resendingRef = useRef(null); // the closed games whose results are on their way, if any
  /**
   * Tell the server of every game it has not heard the end of, so that it does
   * not offer one of them. The wait is short and apart from the ask that follows:
   * one that is slow or lost is known by `covers`, and must not hide the open game.
   */
  const sendUnsent = useCallback(async (who) => {
    const again = async (event, gameId, send, received) => {
      const answer = await Promise.resolve().then(send).catch(() => null);
      const has = received(answer);
      logger().info(event, { userId: who, gameId, received: has });
      return has;
    };
    const archives = [];
    const results = [];
    for (const { archive, result } of closedGames?.unsent() ?? []) {
      if (archive) {
        archives.push(again('chess.archive.sent-again', archive.game_id, () => sendArchiveRef.current(archive), (answer) => Boolean(answer?.archived))
          .then((has) => { if (has) closedGames.received(archive.game_id); }));
      }
      if (result) results.push(result);
    }
    // A promotion depends on the order of the results: oldest first, each once the one
    // before it is on file. One that fails ends it until the next launch.
    const sendResults = async () => {
      if (!results.length || resendingRef.current === closedGames) return;
      resendingRef.current = closedGames;
      for (const result of results) {
        const has = await again('chess.result.sent-again', result.game_id, () => sendResultRef.current(who, result), (answer) => Boolean(answer?.ladder));
        if (!has) break;
        closedGames.resultReceived(result.game_id);
      }
      if (resendingRef.current === closedGames) resendingRef.current = null;
    };
    sendResults(); // nothing below depends on the ladder, so nothing waits for it
    if (!archives.length) return;
    let timer;
    const limit = new Promise((resolve) => { timer = setTimeout(resolve, RESEND_TIMEOUT_MS); });
    await Promise.race([Promise.all(archives), limit]);
    clearTimeout(timer);
  }, [closedGames]);

  const start = useCallback(async ({ fresh = false, nextSeed = seed } = {}) => {
    const authority = createCheckpointedLocalAuthority({
      ruleset: chessRuleModule,
      definition,
      namespace: 'gaming:piano-chess',
    });
    const generation = ++generationRef.current;
    authorityRef.current = authority;
    let resumed = null;
    let ranked = true;
    let help = NO_HELP;
    let lineage = NO_LINEAGE;
    let info = null;
    let decision = null;
    const prior = fresh ? null : localStorage.getItem(indexKey);
    if (!fresh) {
      const serverAsk = persistent ? sendUnsent(userId).then(() => askServer(fetchResumable, userId)) : Promise.resolve({ outcome: 'not-asked' });
      // A FINISHED GAME IS NOT A GAME IN PROGRESS — see `isResumableSession` and
      // the identical guard in the other two board games.
      let local = { present: false };
      let priorSession = null;
      if (prior) {
        try {
          priorSession = await authority.resume(prior, { participant_id: ACTOR });
          local = {
            present: true,
            unreadable: false,
            finished: !isResumableSession(priorSession),
            idleMs: sessionIdleMs(priorSession),
            maxIdleMs: RESUME_MAX_IDLE_MS,
          };
        } catch { local = { present: true, unreadable: true }; }
      }
      const asked = await serverAsk;
      let server = asked.outcome === 'answered' ? asked.body : null;
      let serverKind = asked.outcome === 'answered' ? (server?.game ? 'game' : 'none') : asked.outcome;
      if (serverKind === 'timeout') logger().warn('chess.resume.server-timeout', { userId, timeoutMs: SERVER_ASK_TIMEOUT_MS });
      if (serverKind === 'error') logger().warn('chess.resume.server-error', { userId });
      if (server?.game && closedGames?.covers(server.game.record, { pinned: Boolean(server.game.pinned) })) {
        logger().info('chess.resume.server-copy-closed-here', { userId, gameId: server.game.game_id });
        server = { ...server, game: null };
        serverKind = 'closed-here';
      }
      let replay = null;
      if (server?.game) {
        const record = server.game.record;
        replay = replayArchivedGame(record);
        const unusable = !replay.ok ? `replay-${replay.reason}`
          : replay.gameOver ? 'game-over'
            : (record.player_color && record.player_color !== playerColor) ? 'player-color-mismatch'
              : null;
        if (unusable) {
          logger().warn('chess.resume.server-copy-unusable', { userId, gameId: server.game.game_id, reason: unusable, ply: replay.ply ?? null });
          server = null;
          serverKind = 'none';
          replay = null;
        } else if (replay.fenMatches === false) {
          logger().warn('chess.resume.server-copy-fen-mismatch', { userId, gameId: server.game.game_id });
        }
      }
      const saved = prior ? standing.read(prior) : null;
      const here = {
        gameIds: (Array.isArray(saved?.game_ids) ? saved.game_ids : []).filter((id) => typeof id === 'string'),
        base: Number.isInteger(saved?.base_steps) && saved.base_steps > 0 ? saved.base_steps : 0,
      };
      if (local.present && !local.unreadable && server?.game && replay?.ok) {
        const localMoves = priorSession?.state?.history || [];
        const shared = Math.min(replay.moves.length, localMoves.length);
        const serverIds = gameIdsOf(server.game.record);
        // Both copies say which game they are: then the moves say nothing, for two
        // games may open alike. Only a copy with no ids is known by its moves.
        const named = here.gameIds.length > 0 && serverIds.length > 0;
        const sameLine = !named && replay.moves.slice(0, shared)
          .every((m, i) => m.from === localMoves[i].from && m.to === localMoves[i].to);
        local.continuesServer = sameLine && replay.moves.length <= localMoves.length;
        // One game saved in two places, whichever of them is further along.
        local.sameGame = sameLine && shared > 0;
        // KNOWN BY ITS ID, IT IS THE SAME GAME WHATEVER THE LINES SAY: a takeback
        // makes them differ. The newer copy is the one with more steps, counted
        // in the game itself; two devices' clocks are never compared.
        if (serverIds.some((id) => here.gameIds.includes(id))) {
          const steps = here.base + localMoves.length + 2 * (priorSession?.state?.undone_history?.length || 0);
          const serverSteps = stepsOf(server.game.record);
          local.sameGame = true;
          local.continuesServer = steps >= serverSteps;
          local.aheadOfServer = steps > serverSteps;
        }
      }
      const choice = chooseResumeSource({ local, server });
      const plies = priorSession?.state?.history?.length ?? null;
      if (choice.discardLocal) {
        logger().info('chess.resume.local-discarded', {
          userId, reason: choice.discardLocal, idleMs: local.idleMs ?? null, plies,
          serverGameId: server?.game?.game_id ?? null,
        });
      }
      if (choice.keptStale) {
        logger().info('chess.resume.stale-kept', { userId, reason: choice.keptStale, idleMs: local.idleMs ?? null, plies });
      }
      if (choice.source === 'server') {
        const record = server.game.record;
        try {
          // ONE PASS, not 74 dispatches: each dispatch replays the whole journal
          // (O(n^3) overall — ~18s for this game), see createWithHistory.
          const rebuilt = await authority.createWithHistory({
            ruleset: { id: 'chess', version: 1 },
            definitionId: 'chess-standard',
            participants: [{ id: ACTOR }],
            viewer: { participant_id: ACTOR },
            seed: Number.isFinite(Number(record.seed)) ? Number(record.seed) >>> 0 : Number(nextSeed) >>> 0,
          }, replay.moves.map((step) => ({
            actor_id: ACTOR,
            logical_time: Date.now(),
            command: { type: 'chess.move', from: step.from, to: step.to, promotion: step.promotion },
          })));
          resumed = rebuilt;
          info = {
            source: 'server', gameId: server.game.game_id, plies: replay.moves.length,
            ageMs: server.game.age_ms ?? null, pinned: Boolean(server.game.pinned),
          };
          logger().info('chess.resume.from-server', {
            userId, gameId: info.gameId, plies: info.plies, ageMs: info.ageMs, pinned: info.pinned,
            seedKnown: Number.isFinite(Number(record.seed)),
          });
        } catch (error) {
          logger().error('chess.resume.server-replay-failed', { userId, gameId: server.game.game_id, error: error.message });
          // Nothing is lost by failing here: the server copy is untouched, and a
          // usable local checkpoint is still taken below.
          if (local.present && !local.unreadable && !local.finished) resumed = priorSession;
        }
      } else if (choice.source === 'local') {
        resumed = priorSession;
      }
      if (resumed) {
        // What the resumed copy says, and the other copy too when it is the
        // same game: each may have been saved without the last thing the other saw.
        const fromLocal = resumed === priorSession;
        const kept = [
          fromLocal || local.sameGame ? standing.read(prior) : null,
          !fromLocal || local.sameGame ? server?.game?.record : null,
        ].filter(Boolean);
        ranked = kept.every((copy) => copy.ranked !== false);
        help = kept.map((copy) => helpFromTally(copy.help)).reduce(laterHelp, NO_HELP);
        const record = server?.game?.record;
        lineage = {
          gameIds: joinIds(!fromLocal || local.sameGame ? gameIdsOf(record).reverse() : [], fromLocal || local.sameGame ? here.gameIds : []),
          base: fromLocal ? here.base : stepsOf(record) - playedMoves(record).length,
        };
      }
      if (!resumed && prior) localStorage.removeItem(indexKey);
      decision = {
        userId, persistent, localPresent: local.present, localAgeMs: local.idleMs ?? null,
        server: serverKind,
        notAskedReason: persistent ? null : (userId === 'household' ? 'household-identity' : 'no-user'),
        chosen: !resumed ? 'new' : (resumed === priorSession ? 'local'
          : (server?.game?.pinned ? 'pinned' : 'server')),
        gameId: resumed === priorSession ? (priorSession?.header?.session_id ?? null) : (info?.gameId ?? null),
        plies: resumed?.state?.history?.length ?? 0,
      };
    }
    // A newer start() (identity arrived) owns the board; this one stands down.
    if (generation !== generationRef.current) {
      logger().info('chess.resume.superseded', { userId });
      return null;
    }
    if (!decision) {
      decision = { userId, persistent: Boolean(userId) && userId !== 'household', localPresent: false, localAgeMs: null,
        server: 'not-asked', notAskedReason: 'fresh-start', chosen: 'new', gameId: null, plies: 0 };
    }
    logger().info('chess.resume.decision', decision);
    setResumeInfo(info);
    if (!resumed) {
      resumed = await authority.create({
        ruleset: { id: 'chess', version: 1 },
        definitionId: 'chess-standard',
        participants: [{ id: ACTOR }],
        viewer: { participant_id: ACTOR },
        seed: Number(nextSeed) >>> 0,
      });
    }
    // EVERY live session is indexed, not only a new one. A server resume rebuilds
    // into a new local session; left unindexed it was never resumed locally, and
    // since 2026-10-23 the checkpoint sweep would delete it out from under the
    // board the moment any game started on the same screen.
    localStorage.setItem(indexKey, resumed.header.session_id);
    if (fresh) helpHereRef.current = NO_HELP;
    lineageRef.current = lineage;
    adoptStanding(resumed.header.session_id, { ranked, help: addHelpCounts(help, helpHereRef.current) });
    sessionRef.current = resumed;
    setSession(resumed);
    return resumed;
  // definitionKey captures the authored initial position without depending on
  // a freshly allocated definition object. The seed is run setup, not definition.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adoptStanding, closedGames, definitionKey, indexKey, persistent, sendUnsent, standing]);

  const firstUserRef = useRef(userId);
  useEffect(() => {
    if (!enabled) return;
    // A board with moves on it is never replaced by a late identity.
    if (firstUserRef.current !== userId && sessionRef.current?.state?.history?.length > 0) {
      logger().warn('chess.resume.late-identity-ignored', { from: firstUserRef.current, to: userId });
      return;
    }
    firstUserRef.current = userId;
    startPromiseRef.current = start();
  }, [enabled, start, userId]);

  const dispatch = useCallback(async (command) => {
    const current = sessionRef.current || await startPromiseRef.current;
    if (!current) throw new Error('Chess authority is unavailable');
    const result = await authorityRef.current.dispatch(current.header.session_id, {
      command_id: `piano:${crypto.randomUUID()}`,
      actor_id: ACTOR,
      expected_revision: current.header.revision,
      logical_time: Date.now(),
      command,
    }, { participant_id: ACTOR });
    sessionRef.current = result;
    setSession(result);
    return result;
  }, []);

  /** This game had a reply that did not come from the server. Nothing makes it ranked again. */
  const markUnranked = useCallback(() => {
    adoptStanding(sessionRef.current?.header?.session_id, { ranked: false, help: helpUsedRef.current });
  }, [adoptStanding]);

  /** The id this screen saves the game under from here on. */
  const noteGameId = useCallback((gameId) => {
    if (!gameId || !sessionRef.current || lineageRef.current.gameIds.includes(gameId)) return;
    lineageRef.current = { ...lineageRef.current, gameIds: joinIds(lineageRef.current.gameIds, gameId) };
    adoptStanding(sessionRef.current.header.session_id, { ranked: rankedRef.current, help: helpUsedRef.current });
  }, [adoptStanding]);

  /** The player took one piece of help: `hints`, `bestMoves` or `takebacks`. */
  const addHelp = useCallback((kind) => {
    const one = { ...NO_HELP, [kind]: 1 };
    helpHereRef.current = addHelpCounts(helpHereRef.current, one);
    adoptStanding(sessionRef.current?.header?.session_id, {
      ranked: rankedRef.current, help: addHelpCounts(helpUsedRef.current, one),
    });
  }, [adoptStanding]);

  const move = useCallback((value) => dispatch({
    type: 'chess.move', from: value.from, to: value.to, promotion: value.promotion || 'q',
  }), [dispatch]);
  const takeback = useCallback((plies) => dispatch({ type: 'chess.takeback', plies }), [dispatch]);
  const reset = useCallback(async (nextSeed) => {
    // A FINISHED SESSION CANNOT BE CLOSED, AND DOES NOT NEED TO BE. The kernel
    // refuses every command on a terminal session — `session.close` included
    // (`runtime.dispatch`: "Session … is complete") — so after a checkmate this
    // close ALWAYS throws. Left unhandled it aborted the reset before the fresh
    // start: "Play again" swapped the board but never minted a new authority
    // session, and every move in the new game died `authority-move-failed:
    // Session is complete` — a zombie board until remount. Complete is already
    // closed in every sense that matters; a genuinely live session still gets
    // its close, and a close that fails for any reason must not cost the
    // player their next game.
    if (sessionRef.current) {
      try { await authorityRef.current.close(sessionRef.current.header.session_id); }
      catch { /* terminal already, or close raced — start fresh regardless */ }
    }
    localStorage.removeItem(indexKey);
    return start({ fresh: true, nextSeed });
  }, [indexKey, start]);

  /**
   * Close the live session and forget it on this screen, WITHOUT starting
   * another. For a resign under an armed match gate: the gate remounts the
   * game, and the remount must not find this session indexed and hand the
   * resigned board straight back.
   */
  const abandon = useCallback(async () => {
    if (sessionRef.current) {
      try { await authorityRef.current.close(sessionRef.current.header.session_id); }
      catch { /* terminal already, or close raced — forgetting it is what matters */ }
    }
    localStorage.removeItem(indexKey);
  }, [indexKey]);

  return { session, ready: Boolean(session), move, takeback, reset, abandon, resumeInfo, rankedRef, markUnranked, helpUsed, helpUsedRef, addHelp, lineageRef, noteGameId, closedGames };
}

export default useChessAuthority;
