/**
 * The fitness app's one sound control: a Sound button that opens the
 * screen's channel mixer (Master, Video, Music, Background, Effects,
 * Games). It replaces every per-panel volume row. The panel is portalled to
 * the page so it sits over the whole screen whatever panel holds the
 * button; closing it (Close, Escape, gamepad B) returns focus here.
 */
import React, { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChannelMixerPanel, ChannelIcon } from '../../../../../__capabilities/audio-mix/browser/public.js';
import { useAudioChannel } from '../../../../../__capabilities/audio-mix/browser/public.js';
import './FitnessSoundButton.scss';

export function FitnessSoundButton({ className = '', focusChannel = null, onOpenChange = null, label = 'Sound' }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);
  const master = useAudioChannel('master');
  const setOpenAndTell = useCallback((next) => { setOpen(next); onOpenChange?.(next); }, [onOpenChange]);
  const close = useCallback(() => {
    setOpenAndTell(false);
    buttonRef.current?.focus();
  }, [setOpenAndTell]);
  return (
    <>
      <button
        type="button"
        ref={buttonRef}
        className={`fitness-sound-button ${className}`.trim()}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpenAndTell(true)}
      >
        <ChannelIcon channel="master" muted={master.muted} size={28} />
        <span className="fitness-sound-button__label">{label}</span>
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(<ChannelMixerPanel open onClose={close} focusChannel={focusChannel} />, document.body)
        : null}
    </>
  );
}

export default FitnessSoundButton;
