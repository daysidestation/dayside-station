/**
 * Why a game that was sent to a screen is over.
 *
 *   player   Exit game in the game's own menu
 *   sender   stopped from another device
 *   time-up  the play time was used up
 *   screen   Back, or something else was opened in its place: the screen cannot tell who asked for it
 */
export const GAME_CLOSE_REASONS = Object.freeze(['player', 'sender', 'time-up', 'screen']);
