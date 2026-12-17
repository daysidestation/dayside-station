/**
 * One channel in the mixer: icon, label and level read-out on the first
 * line; a down step, a 20-segment bar on the grid of 5 that only SHOWS the
 * level (touching it does nothing), an up step and a mute toggle on the
 * second. A ducked row says "under a cue" and keeps its level; a locked row
 * says "Locked" and its buttons are disabled. Never a slider.
 */
import React from 'react';
import { CHANNEL_LABELS } from '../../../../shared/contracts/audio-mix/channels.mjs';
import { ChannelIcon, MinusIcon, PlusIcon, LockIcon } from './channelIcons.jsx';
// The row carries its own styles: a game's sound sheet draws it outside the panel.
import './ChannelMixerPanel.css';

export const LEVEL_BUTTONS = Object.freeze(Array.from({ length: 20 }, (_, i) => (i + 1) * 5));

export function ChannelRow({
  channel, level, muted = false, locked = false, ducked = false, focused = false,
  onStep, onToggleMute, onFocus,
}) {
  const label = CHANNEL_LABELS[channel] ?? channel;
  const current = Number.isFinite(level) ? level : 0;
  const status = locked ? 'Locked' : ducked ? 'under a cue' : null;
  const touch = (fn) => () => { onFocus?.(); if (!locked) fn(); };

  return (
    <div
      className={['mix-row', focused && 'is-focused', muted && 'is-muted', locked && 'is-locked'].filter(Boolean).join(' ')}
      data-testid={`mix-row-${channel}`}
      data-channel={channel}
      role="group"
      aria-label={label}
    >
      <div className="mix-row__head">
      <div className="mix-row__name">
        <ChannelIcon className="mix-row__icon" channel={channel} muted={muted} size={30} />
        <div className="mix-row__labels">
          <span className="mix-row__label">{label}</span>
          {status ? <span className={`mix-row__status${locked ? ' is-locked' : ''}`}>{status}</span> : null}
        </div>
      </div>
      <span className="mix-row__readout" aria-live="off">{muted ? 'Muted' : String(current)}</span>
      </div>
      <div className="mix-row__controls">
      <button type="button" className="mix-row__step" aria-label={`${label} down`} disabled={locked} onClick={touch(() => onStep(-1))}>
        <MinusIcon size={26} />
      </button>
      <div className="mix-row__levels" role="meter" aria-label={`${label} level`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={muted ? 0 : current}>
        {LEVEL_BUTTONS.map((value) => (
          <span
            key={value}
            aria-hidden="true"
            className={['mix-row__level', !muted && value <= current && 'is-on', value === current && 'is-current'].filter(Boolean).join(' ')}
          />
        ))}
      </div>
      <button type="button" className="mix-row__step" aria-label={`${label} up`} disabled={locked} onClick={touch(() => onStep(1))}>
        <PlusIcon size={26} />
      </button>
      <button
        type="button"
        className={`mix-row__mute${muted ? ' is-active' : ''}`}
        aria-label={muted ? `Unmute ${label}` : `Mute ${label}`}
        aria-pressed={muted}
        disabled={locked}
        onClick={touch(onToggleMute)}
      >
        {locked ? <LockIcon size={24} /> : <ChannelIcon channel="master" muted size={24} />}
      </button>
      </div>
    </div>
  );
}

export default ChannelRow;
