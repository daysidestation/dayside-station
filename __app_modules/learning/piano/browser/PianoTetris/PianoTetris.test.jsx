// @vitest-environment dayside-dom
import { expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const { game, saveGame } = vi.hoisted(() => ({
  game: { phase: 'PLAYING', score: 0, linesCleared: 0, level: 0, board: [], startGame: () => {} },
  saveGame: vi.fn(async () => ({ saved: true })),
}));
vi.mock('./useTetrisGame.js', () => ({ useTetrisGame: () => ({ ...game }) }));
vi.mock('../game-platform/api/createPianoGameClient.js', () => ({ createPianoGameClient: () => ({ saveGame }) }));
vi.mock('../game-platform/host/PianoGameHost.jsx', () => ({ default: ({ overlay }) => <div>{overlay}</div> }));

const { PianoTetris } = await import('./PianoTetris.jsx');

it('saves a finished game for the player the host names', () => {
  const screen = () => <PianoTetris activeNotes={new Map()} gameConfig={null} addressingPolicy={{ learnerId: 'kid-a' }} onDeactivate={() => {}} />;
  const view = render(screen());
  Object.assign(game, { phase: 'GAME_OVER', score: 5200, linesCleared: 31, level: 3 });
  view.rerender(screen());
  expect(saveGame).toHaveBeenCalledTimes(1);
  expect(saveGame).toHaveBeenCalledWith('kid-a', expect.objectContaining({ score: 5200, lines: 31, level: 4, completed: true }));
});
