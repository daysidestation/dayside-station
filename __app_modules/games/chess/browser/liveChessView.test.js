import { describe, expect, it } from 'vitest';
import {
  currentGameFor, headlineFor, headlineForWatcher, isMyTurn, mayEnd, moveInWords, offersFor, partnerOf, seatOf, takenBy, tapSquare,
} from './liveChessView.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const game = (over = {}) => ({
  id: 'live-1', state: 'playing', fen: START, turn: 'w', check: false, moves: [],
  host: { id: 'kid-a', name: 'A', color: 'w', away: false, awayMs: 0 },
  guest: { id: 'kid-b', name: 'B', color: 'b', away: false, awayMs: 0 },
  result: null, timing: { endOfferAfterMs: 120000 }, ...over,
});

describe('a live game as one player sees it', () => {
  it('seats, partner and turn', () => {
    const g = game();
    expect(seatOf(g, 'kid-b').color).toBe('b');
    expect(partnerOf(g, 'kid-b').id).toBe('kid-a');
    expect(isMyTurn(g, 'kid-a')).toBe(true);
    expect(isMyTurn(g, 'kid-b')).toBe(false);
    expect(seatOf(g, 'kid-c')).toBeNull();
  });

  it('offers are other people\'s open games; the current game is the one being played', () => {
    const open = game({ id: 'o', state: 'open', guest: null });
    const mineOpen = game({ id: 'm', state: 'open', host: { id: 'kid-b' }, guest: null });
    const ended = game({ id: 'e', state: 'ended', endedAt: '2026-12-15T10:00:00Z' });
    expect(offersFor([open, mineOpen], 'kid-b').map((g) => g.id)).toEqual(['o']);
    expect(currentGameFor([open, ended, game()], 'kid-b').id).toBe('live-1');
    expect(currentGameFor([open, ended], 'kid-b').id).toBe('e');
    expect(currentGameFor([open], 'kid-c')).toBeNull();
  });

  it('a tap picks up your own piece, moves it to a legal square, or lets go', () => {
    expect(tapSquare({ fen: START, color: 'w', selected: null }, 'e2')).toEqual({ selected: 'e2', move: null });
    expect(tapSquare({ fen: START, color: 'w', selected: 'e2' }, 'e4')).toEqual({ selected: null, move: { from: 'e2', to: 'e4' } });
    expect(tapSquare({ fen: START, color: 'w', selected: 'e2' }, 'e5')).toEqual({ selected: null, move: null });
    expect(tapSquare({ fen: START, color: 'b', selected: null }, 'e2')).toEqual({ selected: null, move: null });
  });

  it('says whose move it is, and how it ended, for each side', () => {
    expect(headlineFor(game(), 'kid-a')).toBe('Your move');
    expect(headlineFor(game(), 'kid-b')).toBe('A is thinking...');
    const mate = game({ state: 'ended', result: { reason: 'checkmate', winner: 'b' } });
    expect(headlineFor(mate, 'kid-b')).toBe('Checkmate. You won!');
    expect(headlineFor(mate, 'kid-a')).toBe('Checkmate. Good game!');
    const resigned = game({ state: 'ended', result: { reason: 'resigned', winner: 'w', by: 'kid-b' } });
    expect(headlineFor(resigned, 'kid-a')).toBe('B resigned. You won!');
    expect(headlineFor(resigned, 'kid-b')).toBe('You resigned. Good game!');
    expect(headlineFor(game({ state: 'ended', result: { reason: 'left', by: 'kid-a' } }), 'kid-b')).toBe('A left the game.');
    expect(headlineFor(game({ state: 'ended', result: { reason: 'stalemate' } }), 'kid-b')).toBe('A draw. Good game!');
  });

  it('may end the game only once the partner has been away long enough', () => {
    expect(mayEnd(game(), 'kid-b')).toBe(false);
    const away = (ms) => game({ host: { id: 'kid-a', name: 'A', color: 'w', away: true, awayMs: ms } });
    expect(mayEnd(away(60000), 'kid-b')).toBe(false);
    expect(mayEnd(away(120000), 'kid-b')).toBe(true);
  });

  it('says to somebody watching whose turn it is, and how it ended', () => {
    expect(headlineForWatcher(game())).toBe("A's turn");
    expect(headlineForWatcher(game({ turn: 'b', check: true }))).toBe("Check! B's turn");
    expect(headlineForWatcher(game({ state: 'open', guest: null }))).toBe('Waiting for a player');
    const ended = (result) => headlineForWatcher(game({ state: 'ended', result }));
    expect(ended({ reason: 'checkmate', winner: 'b' })).toBe('Checkmate. B won!');
    expect(ended({ reason: 'resigned', winner: 'w', by: 'kid-b' })).toBe('B resigned. A won!');
    expect(ended({ reason: 'left', winner: null, by: 'kid-a' })).toBe('A left the game.');
    expect(ended({ reason: 'abandoned', winner: null })).toBe('Game over. Nobody won.');
    expect(ended({ reason: 'stalemate', winner: null })).toBe('A draw. Good game!');
    expect(headlineForWatcher(game({ state: 'ended', guest: null, result: { reason: 'expired' } }))).toBe('Nobody joined in time.');
  });

  it('a paused game is this player\'s game, takes no move and cannot be ended, and says that it is paused', () => {
    const paused = game({ state: 'paused', host: { id: 'kid-a', name: 'A', color: 'w', away: true, awayMs: 130000 } });
    const ended = game({ id: 'e', state: 'ended', endedAt: '2026-12-15T10:00:00Z' });
    expect(currentGameFor([ended, paused], 'kid-b')).toBe(paused);
    expect(currentGameFor([paused, game({ id: 'p' })], 'kid-b').id).toBe('p');
    expect(offersFor([paused], 'kid-c')).toEqual([]);
    expect(isMyTurn(paused, 'kid-a')).toBe(false);
    expect(mayEnd(paused, 'kid-b')).toBe(false);
    expect(headlineFor(paused, 'kid-b')).toBe('The game is paused');
    expect(headlineForWatcher(paused)).toBe('The game is paused');
  });

  it('says a move in words', () => {
    expect(moveInWords({ san: 'e4', to: 'e4' })).toBe('moved a pawn to e4');
    expect(moveInWords({ san: 'Nbxd5+', to: 'd5', captured: 'p' })).toBe('took a pawn on d5 with a knight');
    expect(moveInWords({ san: 'O-O-O', to: 'c8' })).toBe('castled');
    expect(moveInWords({ san: 'exd8=Q#', to: 'd8', captured: 'r', promotion: 'q' })).toBe('took a rook on d8 with a pawn, which became a queen');
  });
});

describe('takenBy', () => {
  it('names what a colour took, strongest first', () => {
    const fen = 'r1bqk2r/ppp2ppp/2n5/3Np3/1b2P3/5N2/PPP2PPP/R1BQKB1R b KQkq - 0 7';
    expect(takenBy(fen, 'w')).toEqual(['bN', 'bP']);
    expect(takenBy(fen, 'b')).toEqual(['wP']);
  });
  it('does not count a promoted pawn as taken', () => {
    expect(takenBy('QNBQKBNR/8/8/8/8/8/1PPPPPPP/4k3 w - - 0 1', 'b')).toEqual(['wR']);
  });
});
