// @vitest-environment dayside-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const { saveGame } = vi.hoisted(() => ({ saveGame: vi.fn() }));
vi.mock('../game-platform/api/createPianoGameClient.js', () => ({ createPianoGameClient: () => ({ saveGame }) }));

const { useTetrisRecord } = await import('./useTetrisRecord.js');
const logger = { info: vi.fn(), warn: vi.fn() };
const at = (phase, more) => ({ phase, score: 0, linesCleared: 0, level: 0, learnerId: 'kid-a', logger, ...more });
const over = { score: 4200, linesCleared: 23, level: 2 };
const play = (...steps) => {
  const view = renderHook((props) => useTetrisRecord(props), { initialProps: steps[0] });
  steps.slice(1).forEach((step) => view.rerender(step));
  return view;
};

beforeEach(() => { vi.clearAllMocks(); saveGame.mockResolvedValue({ saved: true }); });

describe('useTetrisRecord', () => {
  it('files a finished game once, with its final score', async () => {
    play(at('STARTING'), at('PLAYING'), at('GAME_OVER', over), at('GAME_OVER', { ...over, learnerId: 'kid-b' }));
    expect(saveGame).toHaveBeenCalledTimes(1);
    expect(saveGame).toHaveBeenCalledWith('kid-a', expect.objectContaining({ completed: true, result: 'loss', score: 4200, lines: 23, level: 3 }));
    await waitFor(() => expect(logger.info).toHaveBeenCalledWith('tetris.saved', expect.objectContaining({ score: 4200 })));
  });

  it('files each replay as its own game', () => {
    play(at('PLAYING'), at('GAME_OVER', over), at('STARTING'), at('PLAYING'), at('GAME_OVER', { ...over, score: 90 }));
    expect(saveGame.mock.calls.map(([, record]) => record.score)).toEqual([4200, 90]);
    expect(new Set(saveGame.mock.calls.map(([, record]) => record.game_id)).size).toBe(2);
  });

  it('keeps the game with the player who started it', () => {
    play(at('PLAYING'), at('PLAYING', { learnerId: 'kid-b' }), at('GAME_OVER', { ...over, learnerId: 'kid-b' }));
    expect(saveGame.mock.calls.map(([owner]) => owner)).toEqual(['kid-a']);
  });

  it.each([null, 'guest'])('does not file a game played by %s', (learnerId) => {
    play(at('PLAYING', { learnerId }), at('GAME_OVER', { ...over, learnerId: 'kid-a' }));
    expect(saveGame).not.toHaveBeenCalled();
  });

  it('does not file a game that was left', () => {
    play(at('PLAYING', over), at('IDLE')).unmount();
    expect(saveGame).not.toHaveBeenCalled();
  });

  it('says so when the save fails', async () => {
    saveGame.mockResolvedValue(null);
    play(at('PLAYING'), at('GAME_OVER', over));
    await waitFor(() => expect(logger.warn).toHaveBeenCalledWith('tetris.save-failed', expect.objectContaining({ score: 4200 })));
  });
});
