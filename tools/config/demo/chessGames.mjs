/** Picks a finished chess game from content/games/chess-games.yml and replays it through the app's own rules. */
import { INITIAL_FEN, applyMove } from '../../../__capabilities/gaming/portable/rulesets/chess/engine.mjs';
import { readContent } from './content.mjs';
import { pick } from './random.mjs';

const GAMES = readContent('games/chess-games');

/** One game that ended as `wanted` ('win' or 'loss' for White): its moves by name, not replayed yet. */
export const chooseGame = (wanted, random) => ({ result: wanted, sans: pick(random, GAMES[wanted]).moves.split(' ') });

/** The chosen game played out, in the archive's move format. */
export function playGame({ result, sans }) {
  let fen = INITIAL_FEN;
  const moves = sans.map((san, index) => {
    const step = applyMove(fen, san);
    if (step.error || !step.move) throw new Error(`The demo chess game has a move the rules refuse: ${san}`);
    fen = step.fen;
    const { from, to, captured } = step.move;
    return { ply: index + 1, san, from, to, color: index % 2 ? 'b' : 'w', captured: captured ?? null, played: [], undone: false };
  });
  return { result, outcome: 'checkmate', initialFen: INITIAL_FEN, finalFen: fen, moves };
}
