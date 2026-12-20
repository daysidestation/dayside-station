/**
 * MixerButton: the visible way from an inline volume control to the full
 * mixer — a small labelled button, sized for touch (44px), that opens the
 * compact ChannelMixerPanel on the control's channel. The mixer stays
 * secondary: one obvious tap away, never in the control's way.
 *
 * A press on a volume strip cannot double as a hold (a held finger moves
 * the strip), so MixerHold is only a shortcut; this button is the way in.
 * Opening logs `audio-mix.mixer.opened {channel, via: 'button'}`.
 */
import React, { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChannelMixerPanel } from './ChannelMixerPanel.jsx';
import { getMixLogger as mixLog } from '../runtime/mixLog.js';
import './MixerButton.css';

function sideOf(el) {
  if (!el || typeof window === 'undefined') return 'right';
  const rect = el.getBoundingClientRect?.();
  if (!rect || !(rect.width || rect.height)) return 'right';
  return rect.left + rect.width / 2 < (window.innerWidth || 0) / 2 ? 'left' : 'right';
}

export function MixerButton({ channel, onOpenChange = null, title = 'Sound', label = 'Mixer', gamepad = true, className = '' }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState('right');
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const openMixer = useCallback((event) => {
    event?.stopPropagation?.();
    setSide(sideOf(ref.current));
    mixLog().info?.('audio-mix.mixer.opened', { channel, via: 'button' });
    setOpen(true);
    onOpenChangeRef.current?.(true);
  }, [channel]);

  const close = useCallback(() => {
    setOpen(false);
    onOpenChangeRef.current?.(false);
  }, []);

  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`mixer-button${className ? ` ${className}` : ''}`}
        data-mixer-button={channel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={openMixer}
      >
        <svg className="mixer-button__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M6 3v7M6 14v7M12 3v3M12 10v11M18 3v11M18 18v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
          <circle cx="6" cy="12" r="2" fill="currentColor" />
          <circle cx="12" cy="8" r="2" fill="currentColor" />
          <circle cx="18" cy="16" r="2" fill="currentColor" />
        </svg>
        <span className="mixer-button__label">{label}</span>
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
          <ChannelMixerPanel open onClose={close} focusChannel={channel} side={side} gamepad={gamepad} title={title} />,
          document.body,
        )
        : null}
    </>
  );
}

export default MixerButton;
