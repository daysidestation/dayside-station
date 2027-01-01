/**
 * Levels for the length of a call. The caller hears a room through its microphone and may ask for another level there.
 * That is an adjustment on top of the device's own level, held in this page's memory (the third layer of `mixStore`):
 * nothing is saved, so there is nothing to put back. The call renews it while it lasts. A person who moves the control
 * on the device ends it, and what they set stays.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { CHANNEL_LABELS } from '../../../../shared/contracts/audio-mix/channels.mjs';
import { getMixStore } from './mixStore.js';
import { soundingSources, subscribeSources } from './bindSource.js';

const RENEW_MS = 5_000, LASTS_MS = 15_000;
/** A media element does not say here that it started or stopped, so it is asked. */
const LOOK_MS = 1_000;
/** A call's report has room for this many, beside the caller's voice. */
const MOST = 7;
const NONE = Object.freeze([]);

/** One control for each channel that sounds: its newest source, by the name a person knows. One set in this call stays while it is paused. */
function sounding(held, offered = NONE) {
  const set = new Set([...held.values(), ...offered]);
  const byChannel = new Map();
  for (const { assetId, channel, label } of soundingSources({ waits: id => set.has(id.slice(0, 100)) })) {
    if (channel === 'master') continue;
    const name = label ?? CHANNEL_LABELS[channel];
    byChannel.set(channel, { id: assetId.slice(0, 100), label: name.slice(0, 300), channel });
  }
  return [...byChannel.values()].slice(0, MOST);
}

function read(held) {
  const view = getMixStore().getGainView();
  return sounding(held).map(({ id, label, channel }) => {
    const setting = view?.channels?.[channel];
    return { id, label, value: setting?.muted ? 0 : setting?.level ?? 100 };
  });
}

/**
 * @param {boolean} active a call is on
 * @returns {{levels: {id: string, label: string, value: number}[], setLevel: (id: string, value: number) => boolean}}
 *   `setLevel` answers whether the device took it. It refuses a source that no longer plays, and a muted or locked channel.
 */
export function useCallLevels(active) {
  const [levels, setLevels] = useState(NONE);
  const [held] = useState(() => new Map()); // channel -> the source it was set for
  const offered = useRef(NONE);
  const look = useCallback(() => {
    // The level belongs to what was playing. The next video starts at the device's own.
    const now = sounding(held);
    for (const [channel, id] of [...held]) {
      if (now.some(source => source.channel === channel && source.id === id)) continue;
      held.delete(channel);
      getMixStore().endAdjustment(channel);
    }
    const next = read(held);
    offered.current = next.map(source => source.id);
    setLevels(before => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
  }, [held]);

  useEffect(() => {
    if (!active) return undefined;
    const store = getMixStore();
    look();
    const offs = [store.subscribe(look), subscribeSources(look)];
    const looking = setInterval(look, LOOK_MS);
    const renewing = setInterval(() => { for (const channel of held.keys()) store.renewAdjustment(channel, Date.now() + LASTS_MS); }, RENEW_MS);
    return () => {
      clearInterval(looking);
      clearInterval(renewing);
      offs.forEach(off => off());
      for (const channel of held.keys()) store.endAdjustment(channel);
      held.clear();
      offered.current = NONE;
      setLevels(NONE);
    };
  }, [active, held, look]);

  const setLevel = useCallback((id, value) => {
    // A video that waits for its stream counts as paused, and its control is still on the page.
    const source = active && sounding(held, offered.current).find(row => row.id === id);
    if (!source) return false;
    held.set(source.channel, id);
    if (getMixStore().adjust(source.channel, value, Date.now() + LASTS_MS)) return true;
    held.delete(source.channel);
    return false;
  }, [active, held]);
  return { levels, setLevel };
}
