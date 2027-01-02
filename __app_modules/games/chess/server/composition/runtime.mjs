import { createHmac } from "node:crypto";
import { createChessResumeService } from "../application/ChessResumeService.mjs";
import { createStockfishEngine } from "../adapters/StockfishEngineAdapter.mjs";
import { createStockfishAnalyst } from "../adapters/StockfishAnalysisAdapter.mjs";
import { createChessConfigService } from "../application/ChessConfigService.mjs";
import { createChessLadderService } from "../application/ChessLadderService.mjs";
import { createChessLadderConfigReader } from "../../portable/helpRule.mjs";
import { createChessArchiveStore } from "../adapters/persistence/ChessArchiveStore.mjs";
import { createChessResumeStore } from "../adapters/persistence/ChessResumeStore.mjs";
import { createChessRouter } from "../api/chess.mjs";
import { createLiveChessService } from "../application/LiveChessService.mjs";
import { EventBusLiveChessAnnouncer } from "../adapters/eventbus/EventBusLiveChessAnnouncer.mjs";
import { ChessScreens } from "../application/ChessScreens.mjs";
import { HouseScreens } from "../adapters/devices/HouseScreens.mjs";
import { createLiveChessRouter } from "../api/liveChess.mjs";
import { readForUpdate } from "../adapters/persistence/readForUpdate.mjs";
import { guestIdFor } from "../../../../../shared/contracts/games/together.mjs";
import { createTogetherRuntime } from "../../../together/server/composition/runtime.mjs";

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
    /** `previous` is the player's settings this write was worked out from, empty when there were none. */
    writeUserConfig(userId, data, previous) {
      const before = addressingRung(previous) ?? householdRung();
      const written = dataService.user.write('apps/chess/config', data, userId);
      if (written !== false) {
        noteRung(rungLog, { userId, game: 'chess', ladder: 'addressing', from: before, to: addressingRung(data) ?? householdRung() });
      }
      return written;
    },
    /** `before` is the level in the file this write was worked out from, null when there was none. */
    writeProgress(userId, progress, before) {
      const written = dataService.user.write('apps/chess/ladder', progress, userId);
      if (written !== false) {
        noteRung(rungLog, { userId, game: 'chess', ladder: 'match', from: before, to: progress?.unlocked_through ?? null });
      }
      return written;
    },
  };
}

/**
 * The live-game side of invitations: `games.start({ title, inviter, invitee })` starts the accepted game on the service
 * for that title and resolves to its id. A title with no live game here is refused (the invitation is then blocked).
 * Together never imports a title: this root hands it the services.
 */
export function createTogetherGames({ chess }) {
  return {
    async start({ title, inviter, invitee }) {
      if (title !== 'chess' || !chess) throw new Error(`No live game for ${title}`);
      const seat = (side) => (side.player?.guest && !side.player.id
        ? { ...side.player, id: guestIdFor(side.screenId), name: side.player.name || 'Guest' }
        : side.player);
      const game = await chess.startTogether({
        host: seat(inviter), hostDeviceId: inviter.screenId,
        guest: seat(invitee), guestDeviceId: invitee.screenId,
        hostColor: inviter.player?.color === 'b' ? 'b' : 'w',
      });
      return { gameId: game.id };
    },
  };
}

/** How often the live games are swept (away marks, expired offers, abandoned games). */
const LIVE_SWEEP_MS = 15_000;

/**
 * Live chess between the piano and the tablet (LiveChessService), on the house
 * event bus. `boardGameDay` (optional) counts finished games toward the match gate.
 * `isHousehold(id)` reads the household's list: anybody else plays as a visitor. `sealSecret` is the station's own and
 * stays the same through a restart. Without it no game with a visitor is handed back after one.
 * `houseScreens` answers the station's own services for its screens (see HouseScreens), and `scheduler` times them;
 * without them a game cannot be shown on a screen.
 */
export function createLiveChessRuntime({ eventBus, boardGameDay = null, rootLogger, server = null, houseScreens = null, scheduler = null, isHousehold = null, sealSecret = '', idFactory = () => crypto.randomUUID().slice(0, 12) }) {
  const logger = rootLogger.child({ module: 'chess-live' });
  let service = null;
  let screens = null;
  const bus = eventBus?.broadcast
    ? new EventBusLiveChessAnnouncer({ eventBus, games: () => service?.list() ?? [], logger })
    : null;
  const announcer = { changed: (event, game) => { bus?.changed(event, game); screens?.changed(event, game); } };
  const seal = sealSecret ? (text) => createHmac('sha256', sealSecret).update(`chess-live|${text}`).digest('hex').slice(0, 24) : null;
  service = createLiveChessService({ announcer, boardGameDay, idFactory, seal, isHousehold, logger });
  if (houseScreens) {
    const house = new HouseScreens({ services: houseScreens, newId: () => crypto.randomUUID() });
    screens = new ChessScreens({ games: service, screens: house, busy: house.busy, scheduler, logger });
  }
  const timer = setInterval(() => {
    service.sweep().catch((error) => logger.warn?.('chess.live.sweep-failed', { error: error.message }));
  }, LIVE_SWEEP_MS);
  timer.unref?.();
  server?.once?.('close', () => clearInterval(timer));
  return { service, screens, router: createLiveChessRouter({ liveChess: service, screens, logger }) };
}

export function createChessRuntime({configService,dataService,rootLogger,server,rungLog = null,onEvidenceChanged = null,eventBus = null,isHousehold = null,sealSecret = ''}) {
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
    readUserConfigForUpdate: readForUpdate(dataService, 'apps/chess/config'),
    writeUserConfig: rungLoggedWriters.writeUserConfig,
    logger: rootLogger.child({ module: 'chess-config' }),
  });
  const chessLadderConfig = createChessLadderConfigReader({ configService, dataService });
  const chessLadderService = createChessLadderService({
    readConfig: async (userId) => chessLadderConfig(userId),
    readProgress: (userId) => dataService.user.read('apps/chess/ladder', userId) || null,
    readProgressForUpdate: readForUpdate(dataService, 'apps/chess/ladder'),
    writeProgress: rungLoggedWriters.writeProgress,
    logger: rootLogger.child({ module: 'chess-ladder' }),
  });

  return {createRouter({pianoBoardGameDayService,sharedChessCommentary,sharedChessRivalry,houseScreens = null,scheduler = null}) {
  // The server's copy of each player's unfinished game, so a reload, a cleared
  // localStorage or a deploy mid-game cannot lose it (see resumeSlot.mjs).
  const chessResumeService = createChessResumeService({
    ...createChessResumeStore({ dataService }),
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
    // day, never the ladder: it never touches ladderService.
    const live = createLiveChessRuntime({
      eventBus, boardGameDay: pianoBoardGameDayService, rootLogger, server, houseScreens, scheduler, isHousehold, sealSecret,
    });
    pianoChessRouter.use('/live', live.router);

    // Invitations between two screens, for every title, beside this router on the piano-games router.
    // Nothing is mounted without the station's screens: there is nobody to invite.
    if (houseScreens) {
      const together = createTogetherRuntime({
        eventBus, houseScreens, scheduler, rootLogger, server,
        readTogetherConfig: () => configService.getHouseholdAppConfig(null, 'piano')?.together ?? {},
        games: createTogetherGames({ chess: live.service }),
      });
      pianoChessRouter.siblings = { together: together.router };
    }

    return pianoChessRouter;
  }};
}
