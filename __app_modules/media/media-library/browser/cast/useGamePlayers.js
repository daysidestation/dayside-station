// Whose saved games of one title there are, read when its dialog opens and never from a kept answer: a save made
// a minute ago must be in it.
import { useEffect } from 'react';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { mediaLog } from '../logging/mediaLog.js';

/** @param {{ system: string, gameId: string }|null} library  the web library's copy; null reads nothing */
export function useGamePlayers(library) {
  const path = library ? `api/v1/emulator/games/${encodeURIComponent(library.system)}/${encodeURIComponent(library.gameId)}/players` : null;
  const { data, loading, error, reload } = useApiResource(path);
  useEffect(() => {
    if (error) mediaLog.loadFailed({ surface: 'game-players', contentId: `${library?.system}/${library?.gameId}`, error: error.message });
  }, [error, library?.system, library?.gameId]);
  return { answer: data ?? null, loading, error, reload };
}

export default useGamePlayers;
