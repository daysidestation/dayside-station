import { ActivityRefusal, gatheringActivity } from "../../../../../__capabilities/gathering/server/public.mjs";
import { isUnderWay } from "../../portable/liveChess.mjs";
import { LiveChessError } from "./LiveChessService.mjs";

const PARTS = [
  { id: 'host', capacity: 1, leads: false, watches: false },
  { id: 'guest', capacity: 1, leads: false, watches: false },
  { id: 'audience', capacity: null, leads: false, watches: true },
];
/** What a person did, of the changes that live chess tells of. */
const DONE_BY_A_PERSON = new Set(['joined', 'moved']);

const refuse = (code, message) => { throw new ActivityRefusal(code, message); };

/** Who plays: one of the household by their own id, a visitor by an id that can never be one of theirs. */
const playerOf = ({ id, person, name, visitor }) => ({ id: visitor ? `visitor-${id}` : person, name, visitor });

/** Whatever chess calls its refusal, the gathering gets one kind. */
async function asked(work) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof LiveChessError) throw new ActivityRefusal(error.code, error.message);
    throw error;
  }
}

/**
 * Live chess as an activity of a gathering.
 *
 * The host is the player at the piano, one of the household. The game starts when both players are there, and then they
 * stay its players. Which colour each has is for chess to say. A game that is over stays on the screen until the activity
 * is closed, and another game is another activity.
 *
 * The host's screen is told which game to open, and whether its exercise was already played (`paid`). Nobody else is told
 * that. The host's screen says so with the action `{ type: 'paid' }`. For a game that the gathering made, the host's
 * screen is also given its `key`, so that the piano plays it as its own and can hand it back after a restart.
 *
 * It makes the game itself, or takes up an offer that is there already: `setup: { gameId }`. When that offer is withdrawn or
 * taken, no other game begins in its place.
 *
 * A game it makes carries a key of its own, as a piano's does: with it, chess seats the visitor whom the gathering let in,
 * and takes that game back after a restart. An offer made at the piano keeps the piano's, and a visitor asks there.
 *
 * @param {{liveChess: import('./LiveChessService.mjs').LiveChessService, newKey: () => string}} deps  `newKey` makes a key: 16 to 64 letters, digits, - or _
 * @returns {{activity: Object, changed: (event: string, game: Object) => void}}  `changed` takes what live chess announces
 */
export function createChessActivity({ liveChess, newKey }) {
  /** ref → { ref, players: { host, guest }, offerId, key, keyed, gameId, paid, waits, over }. `keyed`: the game has `key`. */
  const tables = new Map();
  const listeners = [];
  const tell = (table, input) => { for (const listener of listeners) listener({ ref: table.ref, input }); };

  /** The game as live chess has it now. Null before it began, and once it is over and live chess has forgotten it. */
  function gameOf(table) {
    if (!table.gameId) return null;
    try {
      const game = liveChess.get(table.gameId);
      if (game.state === 'ended') table.over = true;
      return game;
    } catch (error) {
      if (error.code !== 'not_found') throw error;
      table.over = true;
      return null;
    }
  }

  /** The offer of this id while it can still be taken up. */
  function offerOf(id) {
    const game = liveChess.list().find(row => row.id === id);
    if (isUnderWay(game)) refuse('offer_taken', 'That game has already started.');
    if (game?.state !== 'open') refuse('offer_gone', 'That game is not there any more.');
    return game;
  }

  async function begin(table, { host, guest }) {
    if (table.gameId || table.over || table.waits || !host || !guest) return;
    const had = liveChess.list().find(game => game.state !== 'ended' && game.host.id === host.id);
    const hadOffer = had?.state === 'open';
    // Our own key only for a game that is ours: offering with one would end a game of the host's that another piano made.
    const keyed = !table.offerId && !had;
    const offer = table.offerId ? offerOf(table.offerId) : await liveChess.offer(keyed ? { host, key: table.key } : { host });
    if (offer.host.id !== host.id) refuse('not_the_host', 'Somebody else offered this game');
    // A host has one game at a time, so chess gives back the one they are in.
    if (offer.state !== 'open') refuse('in_another_game', 'This player is in another game');
    // Known before anybody joins, so that what chess then announces is heard.
    table.gameId = offer.id;
    table.keyed = keyed;
    try {
      await liveChess.join(offer.id, { player: guest });
      // The gathering let this visitor in. Only an offer made at a piano has somebody there to ask.
      if (guest.visitor && keyed) await liveChess.answer(offer.id, { key: table.key, visitor: guest.id, yes: true });
    } catch (error) {
      table.gameId = null;
      table.keyed = false;
      if (!hadOffer && liveChess.get(offer.id).state === 'open') await liveChess.leave(offer.id, { by: host.id });
      throw error;
    }
  }

  const activity = gatheringActivity({
    kind: 'chess',
    parts: PARTS,

    open: ({ activityId, setup, holders, saved }) => asked(async () => {
      const player = part => { const held = holders.find(row => row.part === part); return held ? playerOf(held.attendee) : null; };
      const table = { ref: activityId, players: { host: player('host'), guest: player('guest') },
        offerId: setup?.gameId ?? saved?.offerId ?? null, key: saved?.key ?? newKey(), keyed: false, gameId: null, paid: saved?.paid === true, waits: false, over: saved?.over === true };
      // After a restart the offer is gone. The rest still comes back, and only the second seat is refused.
      if (setup?.gameId) offerOf(table.offerId);
      if (saved?.game) {
        const check = ({ host, guest }) => {
          if (!host || host.id !== table.players.host?.id || !guest || guest.id !== table.players.guest?.id) {
            refuse('other_game', 'This game is between other players');
          }
        };
        check(saved.game);
        const game = await liveChess.offer({ restore: saved.game, key: table.key });
        // A game of that id that was here already stays as it is, whoever plays it.
        check(game);
        table.gameId = game.id;
        table.keyed = Boolean(saved.key);
      }
      tables.set(activityId, table);
      return activityId;
    }),

    assign: ({ ref, part, attendee }) => asked(async () => {
      const table = tables.get(ref);
      const player = playerOf(attendee);
      const had = Object.keys(table.players).find(id => table.players[id]?.id === player.id);
      if (part === 'audience' && !had) return;
      if (table.gameId || table.over) refuse('game_started', 'The game has its two players');
      if (part === 'host' && player.visitor) refuse('host_not_household', 'A visitor cannot be the player at the piano');
      const players = { ...table.players };
      if (had) players[had] = null;
      if (part !== 'audience') players[part] = player;
      await begin(table, players);
      table.players = players;
    }),

    act: ({ ref, part, action }) => asked(async () => {
      const table = tables.get(ref);
      if (action.type === 'paid') {
        if (part !== 'host') refuse('not_the_host', 'Only the player at the piano says that');
        if (table.paid) return;
        table.paid = true;
        tell(table, false);
        return;
      }
      const id = table.gameId;
      if (!id) refuse('not_playing', 'This game is not being played');
      const by = table.players[part].id;
      switch (action.type) {
        case 'move': {
          const { ply, from, to, promotion } = action;
          await liveChess.move(id, { by, ply, from, to, promotion });
          return;
        }
        case 'presence': await liveChess.presence(id, { by }); return;
        case 'resign': await liveChess.resign(id, { by }); return;
        case 'end': await liveChess.end(id, { by }); return;
        default: refuse('unknown_action', 'Chess has no such action');
      }
    }),

    pause: ref => asked(async () => {
      const table = tables.get(ref);
      if (isUnderWay(gameOf(table))) await liveChess.pause(table.gameId);
      table.waits = true;
    }),

    resume: ref => asked(async () => {
      const table = tables.get(ref);
      const { waits } = table;
      table.waits = false;
      try {
        if (isUnderWay(gameOf(table))) await liveChess.resume(table.gameId);
        else await begin(table, table.players);
      } catch (error) {
        table.waits = waits;
        throw error;
      }
    }),

    close: ref => asked(async () => {
      const game = gameOf(tables.get(ref));
      if (isUnderWay(game)) {
        // Leaving a game that waits does nothing, so it goes on first. Nobody wins.
        await liveChess.resume(game.id);
        await liveChess.leave(game.id, { by: game.host.id });
      }
      tables.delete(ref);
    }),

    /** The game stays, and its players can go on with it. A game that nobody comes back to ends by chess's own rules. */
    release: ref => asked(async () => {
      const game = gameOf(tables.get(ref));
      tables.delete(ref);
      if (game?.state === 'paused') await liveChess.resume(game.id);
    }),

    view({ ref, part, shared }) {
      const table = tables.get(ref);
      const game = gameOf(table);
      const { over, paid, players } = table;
      return {
        state: over ? 'over' : !game || game.state === 'open' ? 'waiting' : game.state,
        game,
        screen: part === 'host' && !shared && game
          ? { open: 'chess-live', gameId: game.id, learnerId: players.host.id, paid, ...(table.keyed && { key: table.key }) } : null,
      };
    },

    /** A finished game is not kept: a copy that comes back could be credited again. */
    save(ref) {
      const table = tables.get(ref);
      const game = gameOf(table);
      const { offerId, paid, over, key } = table;
      const under = isUnderWay(game);
      return { game: under ? liveChess.exportGame(game.id) : null, offerId, paid, over, ...(under ? { key } : {}) };
    },

    onChange(listener) { listeners.push(listener); },
  });

  return {
    activity,
    changed(event, game) {
      const table = [...tables.values()].find(row => row.gameId === game.id);
      if (!table) return;
      tell(table, DONE_BY_A_PERSON.has(event) || (event === 'ended' && Boolean(game.result.by)));
    },
  };
}
