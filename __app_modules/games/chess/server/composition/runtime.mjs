import path from "node:path";
import { listYamlFiles, loadYamlSafe } from "#system/utils/FileIO.mjs";
import { createChessResumeService } from "../application/ChessResumeService.mjs";
import { createStockfishEngine } from "../adapters/StockfishEngineAdapter.mjs";
import { createStockfishAnalyst } from "../adapters/StockfishAnalysisAdapter.mjs";
import { createChessConfigService } from "../application/ChessConfigService.mjs";
import { createChessLadderService } from "../application/ChessLadderService.mjs";
import { createChessLadderConfigReader } from "../helpRule.mjs";
import { createChessRouter } from "../api/chess.mjs";
import { chessArchiveDayDir } from "../../portable/archivePaths.mjs";
import { buildChessArchiveFilename } from "../adapters/persistence/ChessRecordNames.mjs";
import { createLiveChessService } from "../application/LiveChessService.mjs";
import { EventBusLiveChessAnnouncer } from "../adapters/eventbus/EventBusLiveChessAnnouncer.mjs";
import { createLiveChessRouter } from "../api/liveChess.mjs";

/**
 * The household chess archive: one file per game, under the day it was
 * played, named for the player. `onEvidenceChanged(source)` is told after a
 * game lands (a win can be a board-game gem: the economy's Gem Board).
 *
 * A finished game is sent again when its answer was lost (`closedGames.js`), so
 * one that is already on file under its day is not written a second time.
 */
export function createChessArchiveStore({ dataService, onEvidenceChanged = null }) {
  const isOnFile = (record, day) => {
    if (!record.game_id || !record.completed) return false;
    try {
      const dir = dataService.household.resolveDir(chessArchiveDayDir(day));
      return listYamlFiles(dir).some((name) => {
        const kept = loadYamlSafe(path.join(dir, name));
        return kept?.completed && kept.game_id === record.game_id && kept.user_id === record.user_id;
      });
    } catch { return false; } // cannot tell: a second copy is better than none
  };
  return {
    save: (record, userSegment) => {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(record.played_on || '')
        ? record.played_on
        : new Date().toISOString().slice(0, 10);
      if (isOnFile(record, day)) return true;
      const written = dataService.household.write(
        `${chessArchiveDayDir(day)}/${buildChessArchiveFilename(record, userSegment)}`,
        { ...record, archived_at: new Date().toISOString() },
      );
      try { onEvidenceChanged?.('chess.archive'); } catch { /* never fails the save */ }
      return written;
    },
  };
}

function noteRung(rungLog, change) {
  try { rungLog?.note?.(change); } catch { /* best-effort: never fails the write */ }
}

const addressingRung = (config) => {
  const value = config?.addressing?.ladder?.unlocked_through;
  return value === undefined ? null : value;
};

/**
 * The two chess writes that can raise a rung, with the raise noted.
 *
 * `rungLog` is the piano's dated promotion log (`createPianoRungLog`, a
 * `{ note({userId, game, ladder, from, to}) }`). Optional; when given, every
 * raise of the chess match ladder (`ladder.yml unlocked_through`, zero-based)
 * and of the chess addressing ladder (`config.yml
 * addressing.ladder.unlocked_through`) is noted with its date. Detected at the
 * writes themselves, so no ladder path can raise a rung unlogged. The note is
 * best-effort and runs after the write: it can never fail or undo it.
 */
export function createChessRungLoggedWriters({ configService, dataService, rungLog = null }) {
  const householdRung = () => addressingRung(configService.getHouseholdAppConfig(null, 'chess'));
  return {
    writeUserConfig(userId, data) {
      const before = addressingRung(dataService.user.read('apps/chess/config', userId)) ?? householdRung();
      const written = dataService.user.write('apps/chess/config', data, userId);
      if (written !== false) {
        noteRung(rungLog, { userId, game: 'chess', ladder: 'addressing', from: before, to: addressingRung(data) ?? householdRung() });
      }
      return written;
    },
    writeProgress(userId, progress) {
      const before = dataService.user.read('apps/chess/ladder', userId)?.unlocked_through ?? null;
      const written = dataService.user.write('apps/chess/ladder', progress, userId);
      if (written !== false) {
        noteRung(rungLog, { userId, game: 'chess', ladder: 'match', from: before, to: progress?.unlocked_through ?? null });
      }
      return written;
    },
  };
}

/** How often the live games are swept (away marks, expired offers, abandoned games). */
const LIVE_SWEEP_MS = 15_000;

/**
 * Live chess between the piano and the tablet (LiveChessService), on the house
 * event bus. `guestBudget` is the piano's game-time budget (open/settle/close/
 * balance) for the tablet player's seat; `boardGameDay` counts finished games
 * toward the match gate. Both optional: absent, a live game is simply unmetered.
 */
export function createLiveChessRuntime({ eventBus, boardGameDay = null, guestBudget = null, rootLogger, server = null, idFactory = () => crypto.randomUUID().slice(0, 12) }) {
  const logger = rootLogger.child({ module: 'chess-live' });
  let service = null;
  const announcer = eventBus?.broadcast
    ? new EventBusLiveChessAnnouncer({ eventBus, games: () => service?.list() ?? [], logger })
    : null;
  service = createLiveChessService({ announcer, boardGameDay, guestBudget, idFactory, logger });
  const timer = setInterval(() => {
    service.sweep().catch((error) => logger.warn?.('chess.live.sweep-failed', { error: error.message }));
  }, LIVE_SWEEP_MS);
  timer.unref?.();
  server?.once?.('close', () => clearInterval(timer));
  return { service, router: createLiveChessRouter({ liveChess: service, logger }) };
}

export function createChessRuntime({configService,dataService,rootLogger,server,rungLog = null,onEvidenceChanged = null,eventBus = null}) {
  // Chess: server-side Stockfish behind a worker thread + household/user config layers.
  const chessEngine = createStockfishEngine({ logger: rootLogger.child({ module: 'chess-engine' }) });
  // A SECOND engine, never handicapped, for hints and analysis. Separate from
  // the opponent because the bottom ladder rungs are no longer Stockfish at all
  // — asking the opponent engine for the best move would now return a
  // beginner's guess — and because the two want different UCI conversations:
  // one throttled bestmove out versus a scored search.
  const chessAnalyst = createStockfishAnalyst({
    depth: 14,
    logger: rootLogger.child({ module: 'chess-analyst' }),
  });
  server?.once?.('close', () => { chessEngine.dispose(); chessAnalyst.dispose(); });
  const rungLoggedWriters = createChessRungLoggedWriters({ configService, dataService, rungLog });
  const chessConfigService = createChessConfigService({
    readHouseholdConfig: () => configService.getHouseholdAppConfig(null, 'chess'),
    readUserConfig: (userId) => dataService.user.read('apps/chess/config', userId) || {},
    writeUserConfig: rungLoggedWriters.writeUserConfig,
    logger: rootLogger.child({ module: 'chess-config' }),
  });
  const chessLadderConfig = createChessLadderConfigReader({ configService, dataService });
  const chessLadderService = createChessLadderService({
    readConfig: async (userId) => chessLadderConfig(userId),
    readProgress: (userId) => dataService.user.read('apps/chess/ladder', userId) || null,
    writeProgress: rungLoggedWriters.writeProgress,
    logger: rootLogger.child({ module: 'chess-ladder' }),
  });

  return {createRouter({pianoBoardGameDayService,sharedChessCommentary,sharedChessRivalry,guestBudget = null}) {
  // The server's copy of each player's unfinished game, so a reload, a cleared
  // localStorage or a deploy mid-game cannot lose it (see resumeSlot.mjs).
  const chessResumeService = createChessResumeService({
    readSlot: (userId) => dataService.user.read('apps/chess/resume', userId) || null,
    writeSlot: (userId, slot) => dataService.user.write('apps/chess/resume', slot, userId),
    readConfig: (userId) => chessConfigService.read(userId),
    logger: rootLogger.child({ module: 'chess-resume' }),
  });
  const pianoChessRouter = createChessRouter({
    engine: chessEngine,
    analyst: chessAnalyst,
    configService: chessConfigService,
    // The household archive: one file per game, under the day it was played,
    // named for the player. Household rather than per-user because it is the
    // instrument's history — the basis for comparing progress across the
    // children who share this piano, and the corpus the engine reads back when
    // asked where a game went wrong.
    archiveStore: createChessArchiveStore({ dataService, onEvidenceChanged }),
    resumeService: chessResumeService,
    ladderService: chessLadderService,
    commentaryService: sharedChessCommentary,
    rivalryMemory: sharedChessRivalry,
    boardGameDayService: pianoBoardGameDayService,
    logger: rootLogger.child({ module: 'chess-api' }),
  });

    // Live chess (piano vs tablet) under /live. Counts toward the board-game
    // day and game time, never the ladder: it never touches ladderService.
    const live = createLiveChessRuntime({
      eventBus, boardGameDay: pianoBoardGameDayService, guestBudget, rootLogger, server,
    });
    pianoChessRouter.use('/live', live.router);

    return pianoChessRouter;
  }};
}
