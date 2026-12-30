/**
 * PhoneMixerSheet: a screen's sound mix on a phone (spec §5h). One row per
 * channel the screen advertises, Master first: icon, name, level, −, + and
 * a mute. Never a slider: a phone is touch.
 *
 * On a screen whose real volume is hardware (`phoneVolume: 'output'`) a
 * Speaker row comes first; it is the caller's own volume path
 * (`speaker: { level, onStep(dir), disabled?, relative? }`), never a mix command. `relative`: the
 * device takes each step itself, so − and + work also while its level is not known.
 *
 * A refusal says why in the sheet's own status line (no toast): the code's
 * plain words, e.g. "Locked on this screen".
 */
import React from 'react';
import { CHANNEL_LABELS } from '../../../../shared/contracts/audio-mix/channels.mjs';
import { ChannelIcon, MinusIcon, PlusIcon, LockIcon } from '../ux/channelIcons.jsx';
import { useRemoteMix } from './useRemoteMix.js';
import { phoneRows, mixRefusalWords } from './mixCommands.js';
import './PhoneMixerSheet.css';

function Row({ channel, label, level, muted = false, locked = false, pending = false, onStep, onToggleMute, disabled = false, relative = false }) {
  const known = Number.isFinite(level);
  // A step worked out from a level that was not read could land anywhere; one the device takes itself cannot.
  const off = disabled || locked || !(known || relative);
  const at = known ? level : 0;
  return (
    <div
      className={['phone-mix-row', muted && 'is-muted', locked && 'is-locked', pending && 'is-pending'].filter(Boolean).join(' ')}
      data-testid={`phone-mix-row-${channel}`}
      data-channel={channel}
      role="group"
      aria-label={label}
    >
      <span className="phone-mix-row__icon"><ChannelIcon channel={channel === 'speaker' ? 'master' : channel} muted={muted} size={22} /></span>
      <span className="phone-mix-row__labels">
        <span className="phone-mix-row__label">{label}</span>
        {locked ? <span className="phone-mix-row__note">Locked</span> : null}
      </span>
      <span className="phone-mix-row__level" data-testid="phone-mix-level">{muted ? 'Muted' : known ? String(at) : '\u2014'}</span>
      <button type="button" className="phone-mix-row__btn" aria-label={`${label} down`} disabled={off || (known && at <= 0)} onClick={() => onStep(-1)}>
        <MinusIcon size={22} />
      </button>
      <button type="button" className="phone-mix-row__btn" aria-label={`${label} up`} disabled={off || (at >= 100 && !muted)} onClick={() => onStep(1)}>
        <PlusIcon size={22} />
      </button>
      {onToggleMute ? (
        <button
          type="button"
          className={`phone-mix-row__btn phone-mix-row__mute${muted ? ' is-active' : ''}`}
          aria-label={muted ? `Unmute ${label}` : `Mute ${label}`}
          aria-pressed={muted}
          disabled={off}
          onClick={onToggleMute}
        >
          {locked ? <LockIcon size={20} /> : <ChannelIcon channel="master" muted size={20} />}
        </button>
      ) : <span className="phone-mix-row__spacer" aria-hidden="true" />}
    </div>
  );
}

export function PhoneMixerSheet({ deviceId, speaker = null }) {
  const mix = useRemoteMix(deviceId);
  const rows = phoneRows(mix.view);
  const locks = mix.view?.locks ?? mix.advertisement?.locks ?? [];
  const showSpeaker = mix.advertisement?.phoneVolume === 'output' && speaker;

  let status = null;
  if (mix.refusal) status = `${CHANNEL_LABELS[mix.refusal.channel] ?? 'Sound'}: ${mix.refusal.words}`;
  else if (mix.status === 'loading' || mix.status === 'idle') status = 'Reading the screen’s sound…';
  else if (mix.status === 'none') status = mixRefusalWords('DEVICE_NOT_FOUND');
  else if (mix.status === 'error' && !mix.view) status = 'Can’t read this screen’s sound';
  if (status === null && speaker?.words) status = speaker.words;

  return (
    <div className="phone-mix" data-testid="phone-mix-sheet">
      <div className="phone-mix__rows">
        {showSpeaker ? (
          <Row
            channel="speaker"
            label="Speaker"
            level={speaker.level}
            disabled={speaker.disabled}
            relative={speaker.relative}
            onStep={(dir) => speaker.onStep(dir)}
          />
        ) : null}
        {rows.map((c) => (
          <Row
            key={c}
            channel={c}
            label={CHANNEL_LABELS[c] ?? c}
            level={mix.view.channels[c].level}
            muted={mix.view.channels[c].muted}
            locked={locks.includes(c)}
            pending={Boolean(mix.pending[c])}
            onStep={(dir) => mix.step(c, dir)}
            onToggleMute={() => mix.toggleMute(c)}
          />
        ))}
      </div>
      <div
        className={`phone-mix__status${mix.refusal ? ' is-refusal' : ''}`}
        data-testid="phone-mix-status"
        role="status"
      >
        {status}
      </div>
    </div>
  );
}

export default PhoneMixerSheet;
