/**
 * One channel of the mounted mix, for a control that shows or moves it.
 * Changes default to origin `local-touch` (no toast); a key handler passes
 * `local-key`.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useMix } from './MixProvider.jsx';
import { getDuckManager } from './ducks.js';
import { getChannelGain, getMixStore } from './mixStore.js';

export function useAudioChannel(channel) {
  const { view, apply } = useMix();
  const ducks = getDuckManager();
  const duck = useSyncExternalStore(ducks.subscribe, () => ducks.factorFor(channel), () => 1);
  // The gain is what is heard, with what a call asked for. The level is this device's own.
  const gain = useSyncExternalStore(getMixStore().subscribe, () => getChannelGain(channel), () => 1);
  const setting = view?.channels?.[channel] ?? null;

  const set = useCallback((level, origin = 'local-touch') => apply({ channel, level }, origin), [apply, channel]);
  const step = useCallback((direction, origin = 'local-touch') => apply({ channel, step: direction > 0 ? 1 : -1 }, origin), [apply, channel]);
  const toggleMute = useCallback((origin = 'local-touch') => apply({ channel, toggleMute: true }, origin), [apply, channel]);

  return useMemo(() => {
    return {
      level: setting?.level ?? null,
      muted: Boolean(setting?.muted),
      gain,
      ducked: duck < 1,
      locked: Boolean(view?.locks?.includes(channel)),
      set, step, toggleMute,
    };
  }, [view, setting, channel, gain, duck, set, step, toggleMute]);
}
