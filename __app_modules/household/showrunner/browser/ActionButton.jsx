import { IconAlertTriangle, IconCheck, IconLoader2, IconRefresh } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import { STATE_WORDS } from './words.js';

export const Spinner = ({ size = 22 }) => <IconLoader2 className="sr-spin" size={size} aria-hidden="true" />;

/** Why a tap failed or cannot be made, in full, right under its button. */
export function Reason({ children, id }) {
  return <p className="sr-reason" id={id} role="alert"><IconAlertTriangle size={20} aria-hidden="true" /><span>{children}</span></p>;
}

/**
 * One command button. It says what it does, then what happened: Sending…, On,
 * Sent, or Retry. `state` comes from triggerState / the taps map.
 */
export function ActionButton({
  label, icon: Icon, state, onPress, primary = false, done = false, disabled = false,
  showSuccess = true, className = '', children, ...rest
}) {
  const status = state?.status ?? 'idle';
  const success = showSuccess && (status === 'on' || status === 'sent');
  let shownIcon = Icon ? <Icon size={22} aria-hidden="true" /> : null;
  let words = label;
  if (status === 'sending') { shownIcon = <Spinner />; words = STATE_WORDS.sending; }
  else if (status === 'failed') { shownIcon = <IconRefresh size={22} aria-hidden="true" />; words = 'Retry'; }
  else if (success) { shownIcon = <span className={`sr-dot sr-dot--${status}`} aria-hidden="true" />; words = STATE_WORDS[status]; }
  else if (done) shownIcon = <IconCheck size={20} aria-hidden="true" />;
  const spoken = words === label ? undefined : `${label}: ${words}`;
  return (
    <Button bare aria-label={spoken} {...rest} disabled={disabled} aria-disabled={status === 'sending' || undefined}
      aria-busy={status === 'sending'}
      className={`sr-button ${primary ? 'sr-button--primary' : ''} ${done ? 'sr-button--done' : ''} ${className}`}
      data-state={!showSuccess && (status === 'on' || status === 'sent') ? 'idle' : status}
      onClick={() => { if (status !== 'sending') onPress(); }}>
      {shownIcon}<span className="sr-button__words">{words}</span>{children}
    </Button>
  );
}
