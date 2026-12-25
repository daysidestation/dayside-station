import { useCallback, useEffect, useRef, useState } from 'react';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import './ApproverCodePad.scss';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const LENGTH = 6;
// The sixth digit submits after a short settle, so an overshoot can still be taken back.
const SETTLE_MS = 250;

/**
 * The admin code pad: six digits from an admin's authenticator (the household
 * admin code), to unlock an admin-locked area of the shared piano kiosk for
 * whoever is selected: an admin profile's Games, or the curfew.
 *
 * Presentational. The pad keeps the digits only until they are sent (it empties
 * on submit, so nobody walking up finds a half-typed code), shows no digit once
 * sent, and never decides anything: `onSubmit(code)` asks the server and the
 * owner says what happened through `message` / `lockedUntil`.
 *
 * Opaque full-screen surface (the kiosk design standard: no translucency), laid
 * out for 1280x800 landscape: who and why on the left, the keys on the right.
 * Cancel leaves the area (home).
 *
 * `title` names the area ("Unlock Games", "Lift the curfew") and `profile` who it
 * is for. `phones` lists the approvers whose own phone can approve instead
 * (`[{id, label}]`, "Approve on Dad's phone": the selected user may be a child,
 * so the button names the approver); `waitingFor` is the one asked. A phone
 * button is never disabled: not by a lockout (that stops digits only), not while
 * a phone is waiting (tapping again asks again), not after one timed out.
 *
 * `lockedUntil` (this tablet's clock) is followed live: the keys grey and the
 * countdown shows the moment it is in the future, whenever it arrives. `note` is
 * a plain line under the hint (e.g. "No phone can approve unlocks"); while
 * locked out, `lockedNote(time)`, when given, replaces it with the countdown
 * ("1:35").
 */
export default function ApproverCodePad({
  open, profile, title = 'Admin code', backLabel = 'Back', busy = false, message = null, tone = 'info',
  lockedUntil = null, onSubmit, onCancel, now = () => Date.now(),
  phones = [], waitingFor = null, onAskPhone, note = null, lockedNote = null,
}) {
  const [entry, setEntry] = useState('');
  const [shake, setShake] = useState(0);
  const [clock, setClock] = useState(() => now());
  const submitRef = useRef(null);

  useEffect(() => { if (!open) setEntry(''); }, [open]);

  // Read the clock now, not a remembered tick: a lockout that just arrived counts at once.
  const locked = lockedUntil != null && lockedUntil > Math.max(clock, now());
  useEffect(() => {
    if (!open || lockedUntil == null) return undefined;
    setClock(now());
    const timer = setInterval(() => setClock(now()), 1000);
    return () => clearInterval(timer);
  }, [open, lockedUntil, now]);
  // Locked: whatever was half typed goes (it cannot be sent).
  useEffect(() => { if (locked) setEntry(''); }, [locked]);

  const disabled = busy || locked;
  const press = useCallback((digit) => {
    if (disabled) return;
    setEntry((current) => (current.length >= LENGTH ? current : current + digit));
  }, [disabled]);
  const back = useCallback(() => { if (!disabled) setEntry((c) => c.slice(0, -1)); }, [disabled]);
  const clear = useCallback(() => { if (!disabled) setEntry(''); }, [disabled]);

  submitRef.current = async () => {
    if (disabled || entry.length !== LENGTH) return;
    const code = entry;
    setEntry('');
    const verdict = await onSubmit?.(code);
    if (verdict === 'wrong') setShake((n) => n + 1);
  };
  useEffect(() => {
    if (entry.length !== LENGTH) return undefined;
    const timer = setTimeout(() => submitRef.current?.(), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [entry]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (/^\d$/.test(event.key)) { event.preventDefault(); press(event.key); }
      else if (event.key === 'Backspace') { event.preventDefault(); back(); }
      else if (event.key === 'Escape') { event.preventDefault(); onCancel?.(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, press, back, onCancel]);

  if (!open || !profile) return null;
  const name = profile.group_label || profile.name || 'Guest';
  const secondsLeft = locked ? Math.max(1, Math.ceil((lockedUntil - Math.max(clock, now())) / 1000)) : 0;
  const countdown = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`;
  const status = locked
    ? `Too many tries. Try again in ${secondsLeft >= 60 ? `${Math.ceil(secondsLeft / 60)} min` : `${secondsLeft} s`}.`
    : busy ? 'Checking…' : message;
  return (
    <div className="piano-parentcode" role="dialog" aria-modal="true" aria-label={`${title} for ${name}`} data-testid="parent-code-pad">
      <div className="piano-parentcode__panel">
        <section className="piano-parentcode__who">
          <ProfileAvatar id={profile.id} name={profile.name} size={192} />
          <h2 className="piano-parentcode__title">{title}</h2>
          <p className="piano-parentcode__hint">
            {waitingFor ? 'Approve on the phone, or enter the admin code.' : `For ${name}. An admin enters the admin code.`}
          </p>
          <div
            key={shake}
            className={`piano-parentcode__slots${shake ? ' is-shaking' : ''}${locked ? ' is-locked' : ''}`}
            data-testid="parent-code-slots"
            aria-label={`${entry.length} of ${LENGTH} digits`}
          >
            {Array.from({ length: LENGTH }, (_, i) => (
              <span key={i} className={`piano-parentcode__slot${i < entry.length ? ' is-filled' : ''}`} />
            ))}
          </div>
          <p className={`piano-parentcode__status is-${locked ? 'error' : tone}`} role="status" aria-live="polite" data-testid="parent-code-status">{status ?? ''}</p>
          {(locked && lockedNote ? lockedNote(countdown) : note) && (
            <p className="piano-parentcode__note" data-testid="parent-code-note">{locked && lockedNote ? lockedNote(countdown) : note}</p>
          )}
          <div className="piano-parentcode__actions">
            {phones.map((phone) => (
              <button
                key={phone.id}
                type="button"
                className={`piano-parentcode__phone${waitingFor === phone.id ? ' is-on' : ''}`}
                onClick={() => onAskPhone?.(phone.id)}
                data-testid={`parent-code-phone-${phone.id}`}
              >
                {waitingFor === phone.id ? `Asked ${phone.label}. Ask again` : `Approve on ${phone.label}`}
              </button>
            ))}
            <button type="button" className="piano-parentcode__cancel" onClick={() => onCancel?.()}>
              {backLabel}
            </button>
          </div>
        </section>
        <section className="piano-parentcode__pad" aria-label="Number pad">
          {KEYS.map((digit) => (
            <button key={digit} type="button" className="piano-parentcode__key" disabled={disabled} onClick={() => press(digit)}>{digit}</button>
          ))}
          <button type="button" className="piano-parentcode__key piano-parentcode__key--word" disabled={disabled} onClick={clear}>Clear</button>
          <button type="button" className="piano-parentcode__key" disabled={disabled} onClick={() => press('0')}>0</button>
          <button type="button" className="piano-parentcode__key piano-parentcode__key--word" disabled={disabled} onClick={back} aria-label="Delete last digit">Delete</button>
        </section>
      </div>
    </div>
  );
}
