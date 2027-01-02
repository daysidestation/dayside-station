import { legalDestinations, fenToPosition } from "../../../../__capabilities/gaming/portable/rulesets/chess/index.mjs";

/**
 * A live game as one player sees it: pure, so both screens and their tests
 * read the same answers. `game` is the server's snapshot.
 */

/** This player's seat, or null. */
export function seatOf(game, playerId) {
  if (!game || !playerId) return null;
  if (game.host?.id === playerId) return game.host;
  if (game.guest?.id === playerId) return game.guest;
  return null;
}

export function partnerOf(game, playerId) {
  if (!game || !playerId) return null;
  if (game.host?.id === playerId) return game.guest;
  if (game.guest?.id === playerId) return game.host;
  return null;
}

export function isMyTurn(game, playerId) {
  const seat = seatOf(game, playerId);
  return Boolean(game?.state === 'playing' && seat && game.turn === seat.color);
}

/** This visitor is asking the piano to let them join. */
export function isAsking(game, playerId) {
  return Boolean(playerId && game?.asking?.some(({ id }) => id === playerId));
}

/** The piano said no to this visitor, for this offer. */
export function isTurnedAway(game, playerId) {
  return Boolean(playerId && game?.refused?.includes(playerId));
}

/** An offer this player could take: someone else's, still waiting. */
export function offersFor(games, playerId) {
  return (games || []).filter((g) => g.state === 'open' && g.host?.id !== playerId);
}

/** The game this player is in: being played, else paused, else the one that ended last. */
export function currentGameFor(games, playerId) {
  const mine = (games || []).filter((g) => g.state !== 'open' && seatOf(g, playerId));
  const current = mine.find((g) => g.state === 'playing') ?? mine.find((g) => g.state === 'paused');
  if (current) return current;
  return mine.sort((a, b) => String(b.endedAt).localeCompare(String(a.endedAt)))[0] ?? null;
}

/** Where the selected piece may go. */
export function destinationsFrom(fen, square) {
  if (!square) return [];
  return legalDestinations(fen, square)[square] ?? [];
}

/**
 * A tap on a square: pick up one of your pieces, put the held one down on a
 * legal square (a move), or let go. `{ selected, move }`.
 */
export function tapSquare({ fen, color, selected }, square) {
  if (selected && destinationsFrom(fen, selected).includes(square)) {
    return { selected: null, move: { from: selected, to: square } };
  }
  const piece = fenToPosition(fen)?.[square];
  if (piece && piece[0] === color && square !== selected && destinationsFrom(fen, square).length > 0) {
    return { selected: square, move: null };
  }
  return { selected: null, move: null };
}

const FULL_SET = Object.freeze({ q: 1, r: 2, b: 2, n: 2, p: 8 });

/** The pieces this colour has taken, strongest first: what the other side's set is short of. A promoted pawn is not a taken one. */
export function takenBy(fen, color) {
  const them = color === 'w' ? 'b' : 'w';
  const left = { q: 0, r: 0, b: 0, n: 0, p: 0 };
  for (const piece of Object.values(fenToPosition(fen) ?? {})) if (piece[0] === them) left[piece[1].toLowerCase()] += 1;
  const promoted = ['q', 'r', 'b', 'n'].reduce((sum, kind) => sum + Math.max(0, left[kind] - FULL_SET[kind]), 0);
  return Object.entries(FULL_SET).flatMap(([kind, count]) => (
    Array(Math.max(0, count - left[kind] - (kind === 'p' ? promoted : 0))).fill(`${them}${kind.toUpperCase()}`)));
}

/** The last move, for the board's highlight. */
export function lastMoveOf(game) {
  const last = game?.moves?.at?.(-1);
  return last ? { from: last.from, to: last.to, ...(last.promotion ? { promotion: true } : {}) } : null;
}

/** The board's status shape (ChessBoard marks check and mate from it). */
export function boardStatusOf(game) {
  if (!game) return null;
  const mate = game.result?.reason === 'checkmate';
  return {
    turn: game.turn,
    check: Boolean(game.check),
    game_over: game.state === 'ended' && Boolean(game.result) && game.moves?.length > 0 && mate,
    outcome: mate ? 'checkmate' : null,
  };
}

const PAUSED = 'The game is paused';
const DRAWS = new Set(['stalemate', 'insufficient_material', 'fifty_move_rule', 'threefold_repetition']);

/** How a game ended, where it reads the same to a player and to somebody watching. */
function endingFor(reason) {
  switch (reason) {
    case 'abandoned': return 'Game over. Nobody won.';
    case 'withdrawn': return 'The game was called off.';
    case 'expired': return 'Nobody joined in time.';
    default: return DRAWS.has(reason) ? 'A draw. Good game!' : 'Game over.';
  }
}

/** One line for the child: whose move, or how it ended. */
export function headlineFor(game, playerId) {
  if (!game) return '';
  const seat = seatOf(game, playerId);
  const partner = partnerOf(game, playerId);
  const them = partner?.name || 'Your partner';
  if (game.state === 'open') return seat ? 'Waiting for a player' : `${game.host?.name || 'Someone'} wants to play chess`;
  if (game.state === 'playing') {
    if (game.turn === seat?.color) return game.check ? 'Check! Your move' : 'Your move';
    return `${them} is thinking...`;
  }
  if (game.state === 'paused') return PAUSED;
  const result = game.result || {};
  const won = result.winner && result.winner === seat?.color;
  switch (result.reason) {
    case 'checkmate': return won ? 'Checkmate. You won!' : 'Checkmate. Good game!';
    case 'resigned': return result.by === playerId ? 'You resigned. Good game!' : `${them} resigned. You won!`;
    case 'left': return result.by === playerId ? 'You left the game.' : `${them} left the game.`;
    default: return endingFor(result.reason);
  }
}

const seatPlaying = (game, color) => [game.host, game.guest].find((seat) => seat?.color === color) ?? null;

/** The same line for somebody who is only watching. */
export function headlineForWatcher(game) {
  if (game.state === 'open') return 'Waiting for a player';
  if (game.state === 'playing') return `${game.check ? 'Check! ' : ''}${seatPlaying(game, game.turn).name}'s turn`;
  if (game.state === 'paused') return PAUSED;
  const { reason, winner, by } = game.result || {};
  const won = `${seatPlaying(game, winner)?.name} won!`;
  switch (reason) {
    case 'checkmate': return `Checkmate. ${won}`;
    case 'resigned': return `${seatOf(game, by)?.name} resigned. ${won}`;
    case 'left': return `${seatOf(game, by)?.name} left the game.`;
    default: return endingFor(reason);
  }
}

const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

/** A move as a child would say it: "moved a knight to f6". */
export function moveInWords({ san, to, captured, promotion }) {
  if (san.startsWith('O-O')) return 'castled';
  const piece = PIECE_NAMES[/^[NBRQK]/.test(san) ? san[0].toLowerCase() : 'p'];
  const said = captured ? `took a ${PIECE_NAMES[captured]} on ${to} with a ${piece}` : `moved a ${piece} to ${to}`;
  return promotion ? `${said}, which became a ${PIECE_NAMES[promotion]}` : said;
}

/** True once the partner has been away long enough that the one here may end the game. */
export function mayEnd(game, playerId) {
  const partner = partnerOf(game, playerId);
  return Boolean(game?.state === 'playing' && partner?.away
    && partner.awayMs >= (game.timing?.endOfferAfterMs ?? 120_000));
}
