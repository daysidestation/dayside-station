// One row of a "where does it play" list: an icon for the kind of device, its
// name, one muted line under it, and the question it asks before replacing what
// is on. Drawn by the picker (DispatchTargetPicker.jsx) and by Dayside Dispatch
// (search/link/SendToScreen.jsx), so a screen looks and answers the same in both.
import React from 'react';
import { Button, Loader } from '@mantine/core';
import { IconBrowser, IconCheck, IconDeviceDesktop, IconDeviceMobile, IconDeviceTablet, IconDeviceTv, IconSpeakerphone } from '@tabler/icons-react';
import { PlainButton } from "../shared/PlainButton.jsx";
import { deviceGlyph } from "../fleet/deviceDisplay.js";
import "./Cast.scss";

const GLYPHS = {
  tv: IconDeviceTv,
  desktop: IconDeviceDesktop,
  tablet: IconDeviceTablet,
  speaker: IconSpeakerphone,
  browser: IconBrowser,
  phone: IconDeviceMobile,
};

/** The icon for a device's kind, one size and weight on every row. */
export const deviceRowIcon = (device) => GLYPHS[deviceGlyph(device)] ?? IconDeviceDesktop;

/** "Room · status", either half alone when the other is missing. */
export function metaLine(room, status) {
  return [room, status].filter(Boolean).join(' · ');
}

// The question can open under the finger that asked it, so the second half of a double tap is no answer.
const DOUBLE_TAP_MS = 500;

function ReplacePrompt({ id, what, confirmLabel, onConfirm }) {
  const since = React.useRef(performance.now());
  // `detail` counts pointer clicks; a key press or a screen reader has none.
  const answer = (event) => { if (!event.detail || performance.now() - since.current > DOUBLE_TAP_MS) onConfirm(event); };
  return (
    <div className="cast-row-confirm" role="status" data-testid={`cast-busy-warning-${id}`}>
      <span className="cast-row-confirm__text">Replace {what}?</span>
      <Button
        size="compact-sm"
        className="cast-row-confirm__go"
        data-testid={`picker-replace-${id}`}
        onClick={answer}
      >
        {confirmLabel}
      </Button>
    </div>
  );
}

/** `ActionIcon` stands at the row's end, where a tap can mean more than one thing. */
export function PickerRow({
  testId, Icon, name, meta, metaTone, usual = false, pressed, showCheck, pending, replaceWhat, confirmLabel,
  onPress, onConfirm, autoFocus, statusTestId, busy = false, playingThis = false, disabled = false, trailing = null,
  soundOnly = false, ActionIcon = null,
}) {
  const statusId = React.useId();
  return (
    <div className={`cast-row${pending ? ' cast-row--asking' : ''}${pressed && showCheck ? ' cast-row--selected' : ''}${disabled || soundOnly ? ' cast-row--disabled' : ''}`}
      data-state={busy ? 'busy' : playingThis ? 'playing-this' : metaTone}>
      <PlainButton
        data-testid={testId}
        className="cast-row__button"
        aria-pressed={showCheck ? pressed : undefined}
        aria-expanded={replaceWhat ? pending : undefined}
        aria-describedby={meta ? statusId : undefined}
        aria-busy={busy || undefined}
        disabled={disabled}
        aria-disabled={soundOnly || undefined}
        data-autofocus={autoFocus || undefined}
        onClick={soundOnly ? undefined : onPress}
      >
        <Icon className="cast-row__icon" size={20} stroke={1.6} aria-hidden />
        <span className="cast-row__text">
          <span className="cast-row__name-line">
            <span className="cast-row__name">{name}</span>
            {usual && <span className="cast-row__usual" data-testid={`${testId}-usual`}>Usual</span>}
          </span>
          {meta && (
            <span className={`cast-row__meta cast-row__meta--${metaTone}`} data-testid={statusTestId} id={statusId}>
              {playingThis && <IconCheck size={14} stroke={2.2} aria-hidden className="cast-row__meta-check" />}
              {meta}
            </span>
          )}
        </span>
        {busy && <Loader size={16} color="gray" className="cast-row__spinner" data-testid={`${testId}-busy`} aria-hidden />}
        {ActionIcon && !busy && <ActionIcon className="cast-row__icon" size={18} stroke={1.75} aria-hidden />}
        {showCheck && !busy && (
          <span className="cast-row__check" aria-hidden>{pressed ? <IconCheck size={18} stroke={2.2} /> : null}</span>
        )}
      </PlainButton>
      {trailing}
      {pending && replaceWhat && (
        <ReplacePrompt id={testId.replace(/^picker-(device-)?/, '')} what={replaceWhat} confirmLabel={confirmLabel} onConfirm={onConfirm} />
      )}
    </div>
  );
}
