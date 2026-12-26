import React, { useRef } from 'react';
import { TOUCH_VOLUME_LEVELS, snapToTouchLevel } from "./touchVolumeModel.js";

// `name` tells two strips on one surface apart to a screen reader ("Music 30% volume").
export const TouchVolumeButtons = ({ controlId, currentLevel, disabled, onSelect, name = '' }) => {
  const mountTimeRef = useRef(performance.now());
  // The segment under the finger is chosen on press but applied on release, so
  // a long press (which a wrapper may turn into something else) changes nothing.
  const pendingRef = useRef(null);

  const handlePointerDown = (e) => {
    if (disabled) return;
    
    // BUG-04 Fix: Ignore events that occurred before this component was mounted
    const eventTime = e.nativeEvent?.timeStamp || performance.now();
    if (eventTime <= mountTimeRef.current) {
      return;
    }

    // Interaction Isolation
    if (typeof e.preventDefault === 'function') {
      e.preventDefault();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
    }

    const container = e.currentTarget;
    const rect = container.getBoundingClientRect();
    const rectWidth = rect.width;
    const clientX = e.clientX;
    const xPos = clientX - rect.left;
    const percent = (xPos / rectWidth) * 100;
    
    pendingRef.current = {
      pointerId: e.pointerId,
      level: percent <= 7.5 ? 0 : snapToTouchLevel(percent),
    };
  };

  const handlePointerUp = (e) => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (disabled || !pending || pending.pointerId !== e.pointerId) return;
    onSelect(pending.level);
  };

  const dropPending = () => { pendingRef.current = null; };

  return (
    <div
      className={`touch-volume ${disabled ? 'disabled' : ''}`}
      role="group"
      aria-disabled={disabled}
      aria-labelledby={`${controlId}-label`}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={dropPending}
      onPointerLeave={dropPending}
    >
      {TOUCH_VOLUME_LEVELS.map((level) => {
        const isActive = level === currentLevel;
        const isOn = currentLevel > 0 && level > 0 && level <= currentLevel;
        const className = [
          'touch-volume-button',
          isOn ? 'on' : 'off',
          isActive ? 'active' : ''
        ].filter(Boolean).join(' ');
        return (
          <button
            key={level}
            type="button"
            className={className}
            disabled={disabled}
            aria-pressed={isActive}
            aria-label={`${name ? `${name} ` : ''}${level === 0 ? 'Mute / Off' : `${level}% volume`}`}
            onClick={(event) => {
              // Pointer input is handled by the continuous track above (applied on release). Keyboard
              // and assistive activation dispatch a click with zero detail.
              if (event.detail === 0 && !disabled && level !== currentLevel) onSelect(level);
            }}
          />
        );
      })}
    </div>
  );
};
