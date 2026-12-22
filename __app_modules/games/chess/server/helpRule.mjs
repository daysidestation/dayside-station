import { helpWithinCeilings, mergeLadderConfig, resolvePolicy } from '../portable/ladder.mjs';

/** The ladder config a player climbs under: the household's chess file with the player's own laid over it. */
export function createChessLadderConfigReader({ configService, dataService }) {
  return (userId) => mergeLadderConfig(
    configService.getHouseholdAppConfig(null, 'chess') || {},
    userId ? (dataService.user.read('apps/chess/config', userId) || {}) : {},
  );
}

/**
 * Whether a finished game was a practice match: past the help ceilings, by the
 * player's own policy and the same `helpWithinCeilings` that puts "Practice
 * match" on the board and keeps the game off the ladder.
 * @returns {(game: {userId: string, level: number, help: object|null}) => boolean}
 */
export function createChessPracticeRule(deps) {
  const readConfig = createChessLadderConfigReader(deps);
  return ({ userId, level, help }) => !helpWithinCeilings(help, resolvePolicy(readConfig(userId)), level ?? 0);
}
