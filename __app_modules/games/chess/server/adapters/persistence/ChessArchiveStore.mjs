import path from "node:path";
import { listYamlFiles, loadYamlSafe } from "#system/utils/FileIO.mjs";
import { chessArchiveDayDir } from "../../../portable/archivePaths.mjs";
import { buildChessArchiveFilename } from "./ChessRecordNames.mjs";

/**
 * The household chess archive: one file per game, under the day it was
 * played, named for the player. `onEvidenceChanged(source)` is told after a
 * game lands (a win can be a board-game gem: the economy's Rewards Board).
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
