import { useCallback, useMemo } from 'react';
import { useAudioChannel, useAssetGain } from '../../../../../__capabilities/audio-mix/browser/public.js';

/** The Games level before a mix has loaded (the old per-game default). */
export const GAME_DEFAULT_LEVEL = 60;

/**
 * A fitness game's sound, from the screen's audio mix: the Games channel
 * (shared by every game) and the game's own trim (`game:<id>`, a household
 * content trim). `output` is the gain every game voice is multiplied by
 * (master × games × trim × duck); `level` / `muted` are the Games channel,
 * which `setLevel` / `toggleMute` move. Nothing is stored on the device.
 */
export function useGameVolume(gameId) {
  const assetId = `game:${gameId}`;
  const channel = useAudioChannel('games');
  const output = useAssetGain(assetId, { contentSelectors: [assetId] });
  const level = channel.level ?? GAME_DEFAULT_LEVEL;
  const { muted, set, toggleMute: channelToggleMute } = channel;

  const setLevel = useCallback((nextLevel) => {
    const clamped = Math.max(0, Math.min(100, Number(nextLevel) || 0));
    set(clamped);
    // Picking a level is a request to hear it.
    if (muted && clamped > 0) channelToggleMute();
  }, [set, channelToggleMute, muted]);

  const toggleMute = useCallback(() => channelToggleMute(), [channelToggleMute]);

  return useMemo(() => ({
    level, muted, output, isDefault: channel.level == null, setLevel, toggleMute,
  }), [level, muted, output, channel.level, setLevel, toggleMute]);
}
