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
 * that. The host's screen says so with the action `{ type: 'paid' }`.
 *
 * @param {{liveChess: import('./LiveChessService.mjs').LiveChessService}} deps
 * @returns {{activity: Object, changed: (event: string, game: Object) => void}}  `changed` takes what live chess announces
 */
export function createChessActivity({ liveChess }) {
  /** ref → { ref, players: { host, guest }, game, paid, waits, over }. `game` is the last snapshot. */
  const tables = new Map();
  const listeners = [];
  const tell = (table, input) => { for (const listener of listeners) listener({ ref: table.ref, input }); };

  async function begin(table, { host, guest }) {
    if (table.game || table.over || table.waits || !host || !guest) return;
    const offer = await liveChess.offer({ host });
    // A host has one game at a time, so chess gives back the one they are in.
    if (offer.state !== 'open') refuse('in_another_game', 'This player is in another game');
    // Known before anybody joins, so that what chess then announces is heard.
    table.game = offer;
    try {
      table.game = await liveChess.join(offer.id, { player: guest });
    } catch (error) {
      table.game = null;
      throw error;
    }
  }

  const activity = gatheringActivity({
    kind: 'chess',
    parts: PARTS,

    open: ({ activityId, holders, saved }) => asked(async () => {
      const player = part => { const held = holders.find(row => row.part === part); return held ? playerOf(held.attendee) : null; };
      const table = { ref: activityId, players: { host: player('host'), guest: player('guest') },
        game: null, paid: saved?.paid === true, waits: false, over: saved?.over === true };
      if (saved?.game) {
        const game = await liveChess.offer({ restore: saved.game });
        if (game.host.id !== table.players.host?.id || game.guest?.id !== table.players.guest?.id) {
          refuse('other_game', 'This game is between other players');
        }
        table.game = game;
        table.over = game.state === 'ended';
      }
      tables.set(activityId, table);
      return activityId;
    }),

    assign: ({ ref, part, attendee }) => asked(async () => {
      const table = tables.get(ref);
      const player = playerOf(attendee);
      const had = Object.keys(table.players).find(id => table.players[id]?.id === player.id);
      if (part === 'audience' && !had) return;
      if (table.game || table.over) refuse('game_started', 'The game has its two players');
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
      if (!table.game) refuse('not_playing', 'This game is not being played');
      const by = table.players[part].id;
      const { id } = table.game;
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
      if (isUnderWay(table.game)) await liveChess.pause(table.game.id);
      table.waits = true;
    }),

    resume: ref => asked(async () => {
      const table = tables.get(ref);
      const { waits } = table;
      table.waits = false;
      try {
        if (isUnderWay(table.game)) await liveChess.resume(table.game.id);
        else await begin(table, table.players);
      } catch (error) {
        table.waits = waits;
        throw error;
      }
    }),

    close: ref => asked(async () => {
      const { game } = tables.get(ref);
      if (isUnderWay(game)) {
        // Leaving a game that waits does nothing, so it goes on first. Nobody wins.
        await liveChess.resume(game.id);
        await liveChess.leave(game.id, { by: game.host.id });
      }
      tables.delete(ref);
    }),

    view({ ref, part, shared }) {
      const { game, over, paid, players } = tables.get(ref);
      const ended = over || game?.state === 'ended';
      return {
        state: ended ? 'over' : game?.state ?? 'waiting',
        game,
        screen: part === 'host' && !shared && game
          ? { open: 'chess-live', gameId: game.id, learnerId: players.host.id, paid } : null,
      };
    },

    /** A finished game is not kept: a copy that comes back could be credited again. */
    save(ref) {
      const { game, paid, over } = tables.get(ref);
      return { game: isUnderWay(game) ? liveChess.exportGame(game.id) : null, paid, over };
    },

    onChange(listener) { listeners.push(listener); },
  });

  return {
    activity,
    changed(event, game) {
      const table = [...tables.values()].find(row => row.game?.id === game.id);
      if (!table) return;
      table.game = game;
      if (game.state === 'ended') table.over = true;
      tell(table, DONE_BY_A_PERSON.has(event) || (event === 'ended' && Boolean(game.result.by)));
    },
  };
}
