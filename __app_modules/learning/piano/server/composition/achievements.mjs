import { join } from 'node:path';
import { setImmediate as yieldToLoop } from 'node:timers/promises';
import { YamlPianoAttemptStore } from "../adapters/persistence/YamlPianoAttemptStore.mjs";
import { DataServicePianoGameRepository } from "../adapters/game-platform/DataServicePianoGameRepository.mjs";
import { createPianoAchievementProvider } from "../application/PianoAchievementProvider.mjs";
import { createChessPracticeRule } from "../../../../games/chess/portable/helpRule.mjs";
import { hintsKeepGem } from "../../portable/game-opponents/gemHints.mjs";
import { createPianoRungLog } from "./rungLog.mjs";
import { createPianoPieceLog } from "./pieceLog.mjs";
import { createPianoMedallionLog } from "./medallionLog.mjs";

const tooManyHints = ({ hints }) => !hintsKeepGem(hints);

/**
 * The piano's provider for the economy's achievement evidence
 * (CompositeAchievementEvidence). Pass the process's rung log and the
 * piano-games repository when you have them (`pianoGamesModule.rungLog`,
 * `pianoGamesModule.repository`) so the parse caches are shared; either is
 * built from `dataService` otherwise. Pass the piano module's medallion log too:
 * the coach writes through it, so it knows which logs exist and can tell one
 * that has gone missing from a player with no medallions.
 */
export function createPianoAchievementEvidence({
  configService, dataService, rootLogger = null,
  rungLog = null, gameHistory = null, attemptStore = null, pieceLog = null, medallionLog = null,
}) {
  const logger = rootLogger?.child?.({ module: 'piano-achievements' }) ?? rootLogger;
  return createPianoAchievementProvider({
    yieldToLoop,
    gameHistory: gameHistory ?? new DataServicePianoGameRepository({ dataService, configService }),
    practiceRules: { chess: createChessPracticeRule({ configService, dataService }), checkers: tooManyHints, 'connect-four': tooManyHints },
    attemptStore: attemptStore ?? new YamlPianoAttemptStore({ usersDir: join(configService.getDataDir(), 'users') }),
    rungLog: rungLog ?? createPianoRungLog({ dataService, logger }),
    pieceLog: pieceLog ?? createPianoPieceLog({ configService, logger }),
    medallionLog: medallionLog ?? createPianoMedallionLog({ configService, logger }),
    logger,
  });
}

export default createPianoAchievementEvidence;
