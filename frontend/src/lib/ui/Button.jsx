import { forwardRef, useRef } from 'react';
import './TouchButton.scss';

/**
 * Native button with house focus, density, pending and optional touch-down activation.
 * `bare` renders only the real button: type="button" default, the shared focus
 * ring, disabled/busy semantics and press activation, with none of the
 * `.ds-touch` size, border, font or transform chrome, no label span and no
 * key hint. For apps whose own class carries the look. `variant`, `density`
 * and `tone` are ignored when bare.
 *
 * `density="inline"` is for a word or icon inside a dense row (a meta line, a
 * card foot): it takes the row's font and adds no height. Add `ds-touch-target`
 * where the row can afford the 44px target on a touch screen.
 * `tone` changes only the ink: `muted` for an action that should not outrank the
 * content beside it, `inherit` for a control on a surface with its own ink (a
 * reading theme), `danger` for a destructive action, `warning` for a status that
 * needs attention.
 */
export const Button = forwardRef(function Button({
  variant = 'primary', density = 'touch', tone, busy = false, activation = 'release',
  type = 'button', wrapLabel = true, bare = false, disabled = false, className = '', children, keyHint = null,
  onClick, onPointerDown, onPointerCancel, 'aria-busy': ariaBusy, ...rest
}, ref) {
  const suppressPointerClick = useRef(false);
  const unavailable = disabled || busy;
  return <button {...rest} ref={ref} type={type} disabled={unavailable}
    aria-busy={busy || ariaBusy} data-density={bare ? undefined : density} data-tone={bare ? undefined : tone}
    className={(bare ? `ds-bare ${className}` : `ds-touch ds-touch--${variant} ${className}`).trim()}
    onPointerDown={event => {
      if (unavailable) return;
      onPointerDown?.(event);
      if (activation !== 'press' || event.defaultPrevented || event.button !== 0 || event.isPrimary === false) return;
      // Native click supplies form submission and cancellation semantics. Suppress
      // the subsequent pointer-generated click, while keyboard/AT clicks stay live.
      suppressPointerClick.current = false;
      event.currentTarget.click();
      suppressPointerClick.current = true;
    }}
    onPointerCancel={event => { suppressPointerClick.current = false; onPointerCancel?.(event); }}
    onClick={event => {
      if (unavailable || (activation === 'press' && suppressPointerClick.current && event.detail > 0)) {
        event.preventDefault();
        suppressPointerClick.current = false;
        return;
      }
      suppressPointerClick.current = false;
      onClick?.(event);
    }}>
    {wrapLabel && !bare ? <span className="ds-touch__label">{children}</span> : children}
    {keyHint && !bare && <kbd className="ds-touch__key" aria-hidden="true">{keyHint}</kbd>}
  </button>;
});
export default Button;
