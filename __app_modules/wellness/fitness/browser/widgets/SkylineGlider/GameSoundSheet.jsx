import React from 'react';
import { PixelIcon } from './SkylinePixelIcons.jsx';
import { TouchVolumeButtons } from '../../../../../../__capabilities/playback/browser/volume/TouchVolumeButtons.jsx';
import { MixerHold, MixerButton } from '../../../../../../__capabilities/audio-mix/browser/public.js';

/**
 * The body of a fitness game's Sound sheet: a readout, the house touch volume
 * strip (11 keys, 0 = off -- never a slider on a touch screen) and a
 * mute key. Shared by Skyline Glider and Skyline Invaders; each game frames it
 * in its own window and styles it under its own `classPrefix`
 * (`<prefix>__readout`, `<prefix>__volume`, `<prefix>__mute`).
 *
 * The level is the useGameVolume() button level (0..100); `onLevel` gets the
 * level a key was tapped for (the mix's Games channel, via useGameVolume). `showMute={false}` leaves the mute key to a game
 * that draws it among its own actions. A Mixer button (`<prefix>__mixer`)
 * opens the full mixer on Games: the visible way in (a long press on the
 * strip is only a shortcut); `onMixerOpenChange` tells a host that closes the
 * sheet on a timer to hold it while the mixer is open.
 */
export default function GameSoundSheet({
  level, muted, onLevel, onToggleMute, onMixerOpenChange = null,
  classPrefix = 'skyline-menus', testIdPrefix = 'skyline-sound', controlId = 'game-volume', showMute = true,
}) {
  const shown = Number.isFinite(level) ? level : 0;
  return <>
    <strong className={`${classPrefix}__readout`} data-testid={`${testIdPrefix}-readout`} data-muted={muted || undefined}>
      <PixelIcon name="sound"/>{muted ? 'Muted' : `Volume ${shown}`}
    </strong>
    <div className={`${classPrefix}__volume`}>
      {/* A long press on the strip opens the mixer on Games. */}
      <MixerHold channel="games">
        <TouchVolumeButtons controlId={controlId} currentLevel={muted ? 0 : shown} onSelect={(next) => onLevel?.(next)}/>
      </MixerHold>
    </div>
    {showMute && <button type="button" className={`${classPrefix}__mute`} aria-pressed={!!muted} onClick={() => onToggleMute?.()}>{muted ? 'Unmute' : 'Mute'}</button>}
    <MixerButton channel="games" className={`${classPrefix}__mixer`} onOpenChange={onMixerOpenChange} />
  </>;
}
