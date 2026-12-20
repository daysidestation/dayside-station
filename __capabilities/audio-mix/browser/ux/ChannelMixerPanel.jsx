/**
 * ChannelMixerPanel: the on-screen mixer (spec §5h), an escalation from an
 * inline volume control (MixerButton, or MixerHold: a long press). Compact: a narrow panel
 * on one side of the screen (`side`), so it never covers the picture, with
 * one row per channel the app declares (Master is the phone's and the
 * remote's). A row's bar only shows the level; − / + and mute change it.
 * Under a row, the content trims that apply to what is playing on that
 * channel, each with its dB and a Reset to 0 (ContentTrimList).
 *
 * Changes made here use origin `local-touch`: the row already shows them,
 * so no toast. Keys (and gamepads, which arrive as keys): Up/Down rows,
 * Left/Right step, Enter mute, Escape/Backspace/Back close. While open the
 * panel takes those keys before the page does.
 *
 * Opaque, appears and disappears without animation, fits by layout.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { isMixChannel } from '../../../../shared/contracts/audio-mix/channels.mjs';
import { useMix } from '../runtime/MixProvider.jsx';
import { getDuckManager } from '../runtime/ducks.js';
import { soundingChannels, subscribeSources } from '../runtime/bindSource.js';
import { ChannelRow } from './ChannelRow.jsx';
import { ContentTrimList } from './ContentTrimList.jsx';
import { CloseIcon } from './channelIcons.jsx';
import { mixPanelKeyAction } from './mixKeymap.js';
import { markMixerPanelOpen } from './mixerPanelOpen.js';
import { useMixGamepad } from './mixGamepad.js';
import './ChannelMixerPanel.css';

const ORIGIN = 'local-touch';

/*
 * The compact mixer is the long-press escalation from one control, so it
 * lists only what is sounding now (soundingChannels) plus the pressed
 * channel, in declared order: a workout video with music is Video and Music,
 * not every channel the app has. With neither (no focus and nothing bound)
 * it lists them all.
 */
function scopeRows(all, sounding, focusChannel) {
  if (!focusChannel && sounding.size === 0) return all;
  return all.filter((c) => c === focusChannel || sounding.has(c));
}

function useSounding() {
  const key = useSyncExternalStore(subscribeSources, () => [...soundingChannels()].sort().join(','), () => '');
  return useMemo(() => new Set(key ? key.split(',') : []), [key]);
}

function rowChannels(view, declaration) {
  const declared = (declaration?.channels ?? []).filter((c) => c !== 'master');
  const advertised = view?.advertisement?.channels;
  const order = declared.length ? declared
    : (Array.isArray(advertised) && advertised.length ? advertised : ['master']);
  const seen = new Set();
  return order.filter((c) => isMixChannel(c) && view?.channels?.[c] && !seen.has(c) && seen.add(c));
}

function useDuckedSet(channels) {
  const ducks = getDuckManager();
  const key = useSyncExternalStore(
    ducks.subscribe,
    () => channels.filter((c) => ducks.factorFor(c) < 1).join(','),
    () => '',
  );
  return useMemo(() => new Set(key ? key.split(',') : []), [key]);
}

export function ChannelMixerPanel({ open, onClose, focusChannel = null, title = 'Sound', side = 'right', gamepad = false }) {
  const { view, declaration, apply } = useMix();
  const sounding = useSounding();
  const channels = useMemo(() => scopeRows(rowChannels(view, declaration), sounding, focusChannel), [view, declaration, sounding, focusChannel]);
  const ducked = useDuckedSet(channels);
  const [focus, setFocus] = useState(0);
  const focusRef = useRef(0);
  focusRef.current = Math.min(focus, Math.max(0, channels.length - 1));

  useEffect(() => {
    if (!open) return;
    const idx = focusChannel ? channels.indexOf(focusChannel) : 0;
    setFocus(idx >= 0 ? idx : 0);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- focus resets only when the panel opens

  const locked = useCallback((c) => Boolean(view?.locks?.includes(c)), [view]);

  const run = useCallback((action) => {
    const channel = channels[focusRef.current];
    switch (action) {
      case 'prev': setFocus((i) => Math.max(0, Math.min(i, channels.length - 1) - 1)); break;
      case 'next': setFocus((i) => Math.min(channels.length - 1, i + 1)); break;
      case 'down': if (channel && !locked(channel)) void apply({ channel, step: -1 }, ORIGIN); break;
      case 'up': if (channel && !locked(channel)) void apply({ channel, step: 1 }, ORIGIN); break;
      case 'mute': if (channel && !locked(channel)) void apply({ channel, toggleMute: true }, ORIGIN); break;
      case 'close': onClose?.(); break;
      default: break;
    }
  }, [channels, apply, locked, onClose]);

  useEffect(() => (open ? markMixerPanelOpen() : undefined), [open]);
  useMixGamepad(Boolean(open && gamepad), run);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      const action = mixPanelKeyAction(event);
      if (!action) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      run(action);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, run]);

  if (!open) return null;

  return (
    <div className={`mix-panel mix-panel--compact mix-panel--${side === 'left' ? 'left' : 'right'}`} role="dialog" aria-modal="true" aria-label={title} data-testid="channel-mixer-panel">
      <div className="mix-panel__header">
        <h2 className="mix-panel__title">{title}</h2>
        <button type="button" className="mix-panel__close" aria-label="Close" onClick={() => onClose?.()}>
          <CloseIcon size={26} />
        </button>
      </div>
      <div className="mix-panel__rows">
        {channels.map((channel, i) => {
          const setting = view.channels[channel];
          return (
            <React.Fragment key={channel}>
            <ChannelRow
              channel={channel}
              level={setting.level}
              muted={Boolean(setting.muted)}
              locked={locked(channel)}
              ducked={ducked.has(channel)}
              focused={i === focusRef.current}
              onFocus={() => setFocus(i)}
              onStep={(dir) => apply({ channel, step: dir }, ORIGIN)}
              onToggleMute={() => apply({ channel, toggleMute: true }, ORIGIN)}
            />
            <ContentTrimList channel={channel} />
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

export default ChannelMixerPanel;
