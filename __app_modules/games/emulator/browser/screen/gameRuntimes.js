/**
 * Which games this browser runs, in the words a screen says about itself: `gbc:web` for each system of the web library.
 */
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';

/** An emulator core needs WebAssembly and a picture. */
function browserRunsGames() {
  if (typeof WebAssembly !== 'object' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    // A browser holds only a few contexts, and the game needs one.
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(context);
  } catch { return false; }
}

/** @returns {() => Promise<string[]|null>}  null = the library could not be read, so nobody knows yet */
export function createGameRuntimes({ read = () => DaysideAPI('api/v1/emulator/library'), canRun = browserRunsGames } = {}) {
  let answer = null;
  return () => {
    answer ??= (async () => {
      if (!canRun()) return [];
      const { systems } = await read();
      return Object.keys(systems).sort().map((system) => `${system}:web`);
    })().catch((error) => {
      // Not kept: the next question reads again.
      answer = null;
      getLogger().child({ component: 'screen-game' }).warn('screen-game.runtimes-failed', { error: error.message });
      return null;
    });
    return answer;
  };
}

export const gameRuntimes = createGameRuntimes();
