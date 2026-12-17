/**
 * VolumeChangeToast: the one standard notice of a sound change (spec §5g).
 *
 * Shown only for changes from the phone (`remote`) or a physical key
 * (`local-key`); never for the on-screen mixer, `system` or `migration`, and
 * never for a frame without a channel. A change equal to the one on show
 * (same channel, level and mute) within the 1.5 s window is the server's echo
 * of it, whatever revision it carries: it neither shows nor extends the toast.
 * Rapid changes on one channel update the toast and reset its timer; another
 * channel replaces it.
 *
 * A fixed overlay in a corner: it takes no page space, is opaque, does not
 * animate, ignores pointer input and never opens any panel.
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CHANNEL_LABELS, TOAST_ORIGINS } from '../../../../shared/contracts/audio-mix/channels.mjs';
import { getMixStore } from '../runtime/mixStore.js';
import { ChannelIcon } from './channelIcons.jsx';
import './VolumeChangeToast.css';

export const TOAST_MS = 1500;
const SEGMENTS = 20;
const CORNERS = new Set(['top-right', 'top-left', 'bottom-right', 'bottom-left']);

export function VolumeChangeToast({ corner = 'top-right' }) {
  const store = getMixStore();
  const last = useSyncExternalStore(store.subscribe, store.lastChange, store.lastChange);
  const [shown, setShown] = useState(null);
  const seen = useRef(last); // nothing from before mount
  const onShow = useRef(null); // { key, at } of the change on show
  const timer = useRef(null);

  useEffect(() => {
    if (!last || last === seen.current) return;
    seen.current = last;
    if (!last.channel || !TOAST_ORIGINS.includes(last.origin)) return;
    const key = `${last.channel}|${last.level}|${Boolean(last.muted)}`;
    const now = Date.now();
    if (onShow.current && onShow.current.key === key && now - onShow.current.at < TOAST_MS) return; // an echo
    onShow.current = { key, at: now };
    setShown({ channel: last.channel, level: last.level, muted: last.muted });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setShown(null), TOAST_MS);
  }, [last]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  if (!shown) return null;
  const place = CORNERS.has(corner) ? corner : 'top-right';
  const label = CHANNEL_LABELS[shown.channel] ?? shown.channel;
  const on = shown.muted ? 0 : Math.round((shown.level ?? 0) / (100 / SEGMENTS));

  return (
    <div
      className={`mix-toast mix-toast--${place}${shown.muted ? ' is-muted' : ''}`}
      role="status"
      aria-live="polite"
      data-testid="volume-change-toast"
      data-channel={shown.channel}
    >
      <ChannelIcon className="mix-toast__icon" channel={shown.channel} muted={shown.muted} size={52} />
      <div className="mix-toast__body">
        <span className="mix-toast__text">{`${label} · ${shown.muted ? 'Muted' : shown.level}`}</span>
        <span className="mix-toast__bar" aria-hidden="true">
          {Array.from({ length: SEGMENTS }, (_, i) => (
            <span key={i} className={`mix-toast__segment${i < on ? ' is-on' : ''}`} />
          ))}
        </span>
      </div>
    </div>
  );
}

export default VolumeChangeToast;
