/**
 * Finished chess games for the demo's record, White to move first and White the
 * player. They were made by a program playing against itself, and every move is
 * replayed through the app's own rules here, so a move the app would refuse stops
 * the seeder.
 */
import { INITIAL_FEN, applyMove } from '../../../__capabilities/gaming/portable/rulesets/chess/engine.mjs';
import { pick } from './random.mjs';

const GAMES = {
  win: [
    'd4 d5 c4 e6 Nd2 dxc4 Nxc4 Qxd4 Qxd4 e5 Qxe5+ Ne7 Qxc7 Bf5 Nd6#',
    'e4 e6 d4 d5 exd5 exd5 Bb5+ c6 Be2 Qa5+ Bd2 Qxd2+ Nxd2 Ne7 Ndf3 Nd7 Nd2 Ne5 dxe5 d4 Qb1 Ng8 Ne4 Bb4+ Nd2 Bxd2+ Kxd2 Ne7 c4 dxc3+ bxc3 Nd5 Qb3 Nxc3 Qxc3 O-O Bf1 Rd8+ Kc2 Rd2+ Qxd2 b6 Qd8#',
    'Nf3 d5 g3 Nf6 Nd4 Ne4 a3 Bd7 d3 Nxg3 fxg3 h5 e3 e5 Ne2 Bxa3 bxa3 O-O Rg1 Bb5 d4 exd4 Nxd4 Bxf1 Rxf1 Nd7 Qxh5 Ne5 Qxe5 a6 h4 Qxh4 gxh4 Rfe8 Qxd5 Rxe3+ Bxe3 c6 Qxf7+ Kh8 Qxb7 g6 Qxa8+ Kh7 Rf7#',
    'd4 Nf6 Nc3 d5 e3 Nbd7 e4 dxe4 Nce2 Ne5 dxe5 Qxd1+ Kxd1 e3 exf6 exf6 fxe3 a6 Ng3 Bg4+ N1e2 Bxe2+ Nxe2 O-O-O+ Nd4 Rxd4+ exd4 a5 d5 a4 Bb5 b6 Bxa4 g5 Bb5 Bb4 h3 Be7 Ba6+ Kd7 Rf1 g4 hxg4 Ra8 Bb5+ c6 dxc6+ Ke6 Bc4+ Kd6 Bf4+ Kc5 Bxf7 Rxa2 Bxa2 h5 gxh5 b5 c7 f5 c8=Q+ Kd4 c3+ Kd3 Qxf5#',
    'e4 e5 Bc4 Nf6 d3 Nxe4 dxe4 d5 exd5 Bb4+ Nd2 Bxd2+ Bxd2 Qxd5 Bxd5 e4 Bxe4 O-O h4 f5 Bd5+ Rf7 Bxf7+ Kxf7 Qh5+ g6 Qxh7+ Kf6 Qxc7 Nc6 O-O-O Nd4 Qd8+ Ke6 Qxd4 Bd7 Ne2 Rc8 Qxa7 Rxc2+ Kxc2 f4 Nxf4+ Kd6 Nxg6 Bg4 Qb6+ Kd5 Qxb7+ Kc4 Qc6+ Kd4 Bc3#',
    'd4 d5 c4 e6 e3 dxc4 Bxc4 Qxd4 Qxd4 Bb4+ Nd2 Bxd2+ Qxd2 Nd7 Ne2 e5 O-O Ne7 e4 O-O g3 Nd5 exd5 c6 b4 cxd5 Bxd5 Rb8 h3 b6 Rb1 h6 Qe3 e4 Bxe4 Ne5 Nf4 Bxh3 Nxh3 Nd7 f4 a5 f5 b5 bxa5 h5 a3 f6 Bd5+ Rf7 Bxf7+ Kxf7 Qe6+ Kf8 Qxd7 h4 gxh4 g5 hxg5 fxg5 Bxg5 b4 axb4 Rxb4 Rxb4 Kg8 Rb8#',
    'e4 c5 Nf3 d6 e5 dxe5 Nxe5 Qxd2+ Nxd2 Bg4 Qxg4 b5 Qc8#',
    'Nf3 d5 g3 Nf6 Ne5 Nbd7 Nd3 Rb8 e3 d4 exd4 Nd5 Ne5 Ne3 dxe3 Nxe5 dxe5 Qxd1+ Kxd1 e6 Nd2 Bd6 exd6 e5 dxc7 O-O cxb8=Q Bh3 Qxa7 e4 Bxh3 Rb8 Qxb8#',
    'e4 d5 exd5 Qxd5 d3 Qxa2 Rxa2 a5 d4 e6 Bb5+ Nd7 Bxd7+ Kxd7 Nd2 Nf6 h3 Ne8 Ne4 e5 dxe5+ Nd6 exd6 cxd6 Nxd6 Bxd6 Qg4+ f5 Qxf5+ Kd8 Bg5+ Be7 Qd5+ Kc7 Bxe7 Bd7 Rxa5 Rxa5 Qxa5+ Kc8 Qa8+ Kc7 Qxh8 Bxh3 gxh3 g5 Qd8+ Kc6 Qd6+ Kb5 Bxg5 b6 Qe5+ Ka4 Qf4+ Kb5 c4+ Kc6 Qe4+ Kc5 Be7#',
    'e4 e5 Bc4 Nf6 d3 Nxe4 dxe4 d5 exd5 Qxd5 Qxd5 Bb4+ Nd2 Bxd2+ Bxd2 O-O Qxe5 b5 Qxb5 Ba6 Qb4 Nd7 Bxa6 Ne5 O-O-O Nd3+ cxd3 g5 Bxg5 f6 Bc4+ Kh8 Qc3 Rac8 Bxf6+ Rxf6 Qxf6#',
    'e4 e5 Nf3 Nc6 d4 Nxd4 Nxe5 Nxc2+ Qxc2 d5 Bb5+ c6 Be2 dxe4 Qxe4 Qd1+ Bxd1 Ne7 O-O g5 Bxg5 Ng6 Nxg6+ Be7 Qxe7#',
    'e4 c5 Nf3 d6 e5 dxe5 Nxe5 Qxd2+ Nxd2 f5 Bb5+ Nd7 Nxd7 Bxd7 Bxd7+ Kxd7 Ne4+ Kc8 Nxc5 e5 Ne6 Bb4+ Bd2 Bxd2+ Qxd2 e4 Qd8#',
    'e4 e6 d4 d5 e5 h6 Ne2 Ne7 Nec3 Nd7 h4 Nxe5 dxe5 a5 Bb5+ Nc6 Bxc6+ Qd7 Bxd7+ Bxd7 O-O O-O-O Ne2 a4 Nd2 c5 Nc3 d4 Ne2 a3 bxa3 Rh7 Ng3 Be8 Nge4 Be7 Nd6+ Rxd6 exd6 Bxh4 Ne4 Bxf2+ Rxf2 e5 Nxc5 d3 d7+ Kc7 dxe8=Q dxc2 Qdd8#',
    'e4 d5 exd5 Qxd5 d3 Qxg2 Bxg2 e6 Ne2 Bb4+ Nd2 Bxd2+ Bxd2 Nd7 O-O Ne5 d4 Nf3+ Bxf3 Ne7 Bg4 f5 Bh5+ Ng6 Bc3 O-O d5 exd5 Qxd5+ Be6 Qxe6+ Kh8 Bxg6 hxg6 Qxg6 b6 Qxg7#',
  ],
  loss: [
    'e4 c5 Nf3 d6 e5 Nd7 exd6 exd6 Qe2+ Qe7 Qxe7+ Nxe7 h4 Ne5 Nxe5 dxe5 Bb5+ Bd7 d4 Bxb5 dxc5 O-O-O Bg5 e4 c4 Bxc4 Nd2 Rd4 Nxc4 Rxc4 Bxe7 Bxe7 O-O Rxc5 Rfb1 Bxh4 Rf1 Be7 f4 e3 Rae1 e2 b4 exf1=Q+ Rxf1 Rc3 b5 Bc5+ Rf2 Bxf2+ Kxf2 g6 a4 Rc2+ Kf1 b6 g4 Rc1+ Kg2 f6 f5 Rc2+ Kh3 Rc3+ Kh4 g5+ Kh5 Rh3#',
    'e4 d5 exd5 Qxd5 d3 e6 d4 Qe4+ Ne2 e5 dxe5 Qxe5 Qd8+ Kxd8 Nc3 a5 Nd1 Nd7 Ne3 Ne7 Nd5 Qxd5 f3 Ne5 Nd4 Qxd4 b3 Qxa1 h3 Qxc1+ Ke2 Qxc2+ Ke3 Qxa2 g4 Qxb3+ Bd3 Nxd3 Re1 Nxe1+ Kd2 Nxf3+ Ke2 c5 g5 Bxh3 g6 fxg6 Kf2 Nd2 Ke1 Qe3+ Kd1 c4 Kc1 Nb3+ Kd1 Qd2#',
    'e4 e5 Nf3 Nc6 Nxe5 Nxe5 d3 Bb4+ Nd2 Ne7 d4 Bxd2+ Bxd2 N5g6 e5 O-O d5 Nxd5 e6 fxe6 Bc3 Nge7 Bxg7 Kxg7 Qd4+ Rf6 Qxf6+ Nxf6 f4 Ne8 O-O-O d6 Rg1 e5 fxe5 Rb8 exd6 cxd6 Rxd6 Nxd6 c3 b5 Bxb5 Nxb5 b3 Nxc3 a3 Rxb3 a4 Ne2+ Kc2 Qd3#',
    'e4 e5 Nf3 Nc6 Nxe5 Nxe5 d4 Bb4+ Nd2 Bxd2+ Bxd2 Nc6 e5 Nxd4 c4 Ne6 Bc3 d5 Qxd5 Ne7 Qxd8+ Nxd8 O-O-O O-O Rxd8 Rxd8 e6 fxe6 Bxg7 Kxg7 f4 b6 f5 exf5 Be2 f4 Re1 c6 b4 Bd7 Bg4 Ng6 Bxd7 Rxd7 h3 a5 bxa5 bxa5 g3 fxg3 a4 Ne7 Rxe7+ Rxe7 c5 h6 h4 g2 h5 g1=Q+ Kc2 Qxc5+ Kb1 Qxh5 Kb2 Qh2+ Kb1 Re1#',
    'e4 e6 d4 d5 e5 Bb4+ Nd2 Nd7 Qh5 g6 Qxg6 fxg6 c3 Bf8 Ne2 Ne7 Ne4 dxe4 c4 a6 d5 Nxe5 Bh6 Bxh6 dxe6 Qd2#',
    'd4 Nf6 Nc3 d5 e3 e6 Nxd5 Nxd5 Nf3 Nd7 Nd2 Ne7 e4 g6 Qe2 e5 dxe5 Nxe5 Qb5+ Nd7 Qxd7+ Qxd7 Bc4 Qd8 Bxf7+ Kxf7 O-O Bg4 e5 c6 e6+ Bxe6 a3 Nd5 c4 Nf6 Rd1 Ne8 Re1 g5 Rxe6 Kxe6 g4 h5 gxh5 Rxh5 Ne4 Qd1+ Kg2 Qg4+ Ng3 Qh3+ Kh1 Qxh2#',
    'd4 d5 c4 e6 cxd5 exd5 Nd2 Nd7 Ne4 dxe4 e3 Bb4+ Bd2 Be7 g4 Bg5 Ba5 Ne7 h4 Bh6 Ne2 O-O Bxc7 Qxc7 d5 Qa5+ Qd2 Qxd5 Qxd5 Nxd5 Nd4 N7b6 O-O-O Bxg4 Ne2 Rac8+ Nc3 Bxd1 Kxd1 Nxc3+ bxc3 Rxc3 h5 Rd8+ Bd3 exd3 f3 Bxe3 h6 Rc1#',
    'Nf3 d5 g3 Nf6 Na3 d4 Nxd4 Qxd4 e3 Qe4 Bb5+ Nfd7 Bxd7+ Nxd7 O-O e5 d3 Qd5 Qe2 e4 d4 a6 Qxa6 bxa6 Bd2 Nb8 c4 Qf5 d5 Nd7 Rfe1 Ne5 h3 Qxh3 d6 Nf3#',
  ],
};

/** One game that ended as `wanted` ('win' or 'loss' for White): its moves by name, not replayed yet. */
export const chooseGame = (wanted, random) => ({ result: wanted, sans: pick(random, GAMES[wanted]).split(' ') });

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
