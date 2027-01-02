/**
 * Owner entry: live chess between the piano and the tablet, for the screens
 * that play it (the tablet's child page, the piano's "Chess with a friend").
 * The server holds the game; these read it, follow it and act on it.
 */
export { default as ChessPartner, shownGameFor } from "./ChessPartner.jsx";
export { createLiveChessApi, newerSnapshot } from "./liveChessApi.js";
export {
  boardStatusOf, currentGameFor, headlineFor, isMyTurn, lastMoveOf, mayEnd, offersFor, partnerOf, seatOf,
} from "./liveChessView.js";
export { LIVE_CHESS_POLL_MS, liveChessLogger, useLiveChessGames, useLivePresence } from "./useLiveChess.js";
export { LIVE_CHESS_BEAT_MS, LIVE_CHESS_TOPIC } from "../portable/liveChess.mjs";
