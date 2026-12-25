import { useApproverUnlock } from './ApproverUnlockContext.jsx';

/**
 * "Lock": the approver is done. Drawn only while something approver-locked is
 * unlocked on the shared kiosk (an approver's Games, a lifted curfew), on every
 * surface: the header, the full-screen corner and a board game's rail. One tap,
 * no confirm and no code: it re-locks everything on the server and the shell
 * goes home. Outside the kiosk's unlock provider (the office screen) it draws nothing.
 *
 * @param {string} [className] - the host's button class
 * @param {string} [source] - where it was pressed, for the log
 */
export default function PianoLockButton({ className = '', source = 'unknown' }) {
  const ctx = useApproverUnlock();
  if (!ctx?.anyUnlocked) return null;
  return (
    <button
      type="button"
      className={`piano-lock-button ${className}`.trim()}
      aria-label="Lock"
      data-testid="piano-lock"
      onClick={() => ctx.lockAll(source)}
    >
      <svg className="piano-lock-button__icon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <rect x="5" y="10.5" width="14" height="10" rx="2" fill="currentColor" />
        <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
      <span className="piano-lock-button__label">Lock</span>
    </button>
  );
}
