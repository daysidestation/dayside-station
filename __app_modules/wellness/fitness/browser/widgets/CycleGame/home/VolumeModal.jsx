import React from 'react';
import PropTypes from 'prop-types';
import { TouchVolumeButtons } from "../../../../../../../__capabilities/playback/browser/volume/TouchVolumeButtons.jsx";
import { snapToTouchLevel, linearVolumeFromLevel, linearLevelFromVolume } from "../../../../../../../__capabilities/playback/browser/volume/touchVolumeModel.js";
import { MixerHold, MixerButton } from "../../../../../../../__capabilities/audio-mix/browser/public.js";
import { useEscapeToClose } from "./useEscapeToClose.js";
import "./picker.scss";
import "./VolumeModal.scss";

/**
 * Game-volume modal — the rail's volume strip moved behind a lone icon so the
 * rail can lead with high scores + history. Reuses the picker modal chrome.
 * The Mixer button opens the full mixer on Games (a long press on the strip
 * is only a shortcut).
 */
export function VolumeModal({ volume = 1, muted = false, onSetVolume, onClose }) {
  useEscapeToClose(onClose);
  return (
    <div className="cgh-picker cgh-picker--volume" role="dialog" aria-modal="true" data-testid="cycle-game-volume-modal">
      <div className="cgh-picker__backdrop" onClick={onClose} />
      <div className="cgh-picker__sheet cgh-volume-sheet">
        <div className="cgh-picker__head">
          <div className="cgh-picker__heading">
            <div className="cgh-section-label cgh-section-label--sub" data-secondary>Game volume</div>
            <div className="cgh-picker__bike" data-testid="cycle-game-volume-readout">
              {muted ? 'Muted' : `${Math.round((volume ?? 0) * 100)}%`}
            </div>
          </div>
          <div className="cgh-volume-actions">
            <MixerButton channel="games" />
            <button type="button" className="cgh-picker__close" aria-label="close" onClick={onClose}>×</button>
          </div>
        </div>
        <div className="cgh-volume" data-testid="cycle-game-volume">
          {/* The race's Games channel; a long press opens the mixer there. */}
          <MixerHold channel="games">
            <TouchVolumeButtons
              controlId="cycle-game-volume"
              currentLevel={snapToTouchLevel(linearLevelFromVolume(muted ? 0 : volume))}
              onSelect={(level) => onSetVolume?.(linearVolumeFromLevel(level))}
            />
          </MixerHold>
        </div>
      </div>
    </div>
  );
}

VolumeModal.propTypes = {
  volume: PropTypes.number,
  muted: PropTypes.bool,
  onSetVolume: PropTypes.func,
  onClose: PropTypes.func
};

export default VolumeModal;
