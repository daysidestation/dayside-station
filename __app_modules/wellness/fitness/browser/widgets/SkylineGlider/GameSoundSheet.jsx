import React from 'react';
import { PixelIcon } from './SkylinePixelIcons.jsx';
import { ChannelRow } from '../../../../../../__capabilities/audio-mix/browser/public.js';

const STEP = 5;
const clampLevel = (v) => Math.max(0, Math.min(100, v));

/**
 * The body of a fitness game's Sound sheet: a readout and the screen mixer's
 * own Games row (the same level buttons, steps and mute as the Sound panel:
 * one sound UI, never a slider). Shared by Skyline Glider and Skyline
 * Invaders; each game frames it in its own window and styles the readout
 * under its own `classPrefix` (`<prefix>__readout`, `<prefix>__volume`).
 *
 * The level is the useGameVolume() level (the Games channel, 0..100);
 * `onLevel` gets the level a button or step asked for, `onToggleMute` the
 * row's mute.
 */
export default function GameSoundSheet({
  level, muted, onLevel, onToggleMute,
  classPrefix = 'skyline-menus', testIdPrefix = 'skyline-sound',
}) {
  const shown = Number.isFinite(level) ? level : 0;
  return <>
    <strong className={`${classPrefix}__readout`} data-testid={`${testIdPrefix}-readout`} data-muted={muted || undefined}>
      <PixelIcon name="sound"/>{muted ? 'Muted' : `Volume ${shown}`}
    </strong>
    <div className={`${classPrefix}__volume`}>
      <ChannelRow
        channel="games"
        level={shown}
        muted={!!muted}
        onSet={(next) => onLevel?.(next)}
        onStep={(dir) => onLevel?.(clampLevel(shown + (dir > 0 ? STEP : -STEP)))}
        onToggleMute={() => onToggleMute?.()}
      />
    </div>
  </>;
}
