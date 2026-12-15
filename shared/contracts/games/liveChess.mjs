/**
 * Live chess between the piano and the tablet: the event-bus topic. The server
 * broadcasts the whole game on it as `{ event, game }` after every change.
 * Shared so the bus (which allowlists it: a tablet page subscribes only while
 * it is open) and the chess module name it once.
 */
export const LIVE_CHESS_TOPIC = 'chess-live';
