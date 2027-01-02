import { chessStation } from '../../__app_modules/games/chess/browser/friends/__fixtures__/chessStation.mjs';
import { createChessActivity } from '../../__app_modules/games/chess/server/application/ChessActivity.mjs';
import { gatheringStation } from './gatheringStation.mjs';

/** A station with live chess, and gatherings that can open it, for the page tests. `others` are more activities. */
export function chessGatheringStation({ others = [], ...options } = {}) {
  const live = chessStation(options);
  let keys = 0;
  const { activity, changed } = createChessActivity({ liveChess: live.chess, newKey: () => `gathering-key-${String(keys += 1).padStart(8, '0')}` });
  live.heard = changed;
  const gatherings = gatheringStation({ activities: [activity, ...others] });
  return {
    live, gatherings, chess: live.chess, service: gatherings.service,
    fetch: async (url, init) => {
      // Decided when it is asked, or a goodbye of a page that is gone would still get through.
      if (live.down) throw new TypeError('Failed to fetch');
      return await gatherings.fetch(url, init) ?? live.fetch(url, init);
    },
    /** For a mock of `useWebSocketSubscription`. */
    subscribe(topic, listener) {
      if (topic === 'gathering') return gatherings.onMessage(listener);
      live.onMessage(listener);
      return () => {};
    },
    lose(lost) { live.down = lost; gatherings.down = lost; },
  };
}
