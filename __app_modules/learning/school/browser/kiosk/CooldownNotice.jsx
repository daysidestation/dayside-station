import { useCallback, useEffect, useRef, useState } from 'react';
import { ShutdownBlackout } from '#frontend/hooks/useShutdownLock.js';
import { createAppLogger } from '#frontend/lib/ui/createAppLogger.js';

/** How long the child reads why the screen is going dark. */
export const NOTICE_MS = 3000;

const log = createAppLogger('school').child('cooldown');
const seenKey = (target) => `dayside.shutdown.notice.${target}`;
const readSeen = (target) => { try { return localStorage.getItem(seenKey(target)); } catch { return null; } };
const writeSeen = (target, lockedUntil) => { try { localStorage.setItem(seenKey(target), lockedUntil); } catch { /* the in-memory flag still holds */ } };

/**
 * '2026-12-17T18:04:00Z' -> '10:04 AM' on the household clock. A misconfigured
 * zone makes Intl throw; the device clock is then better than no time at all.
 */
function clockTime(iso, timezone) {
  const ms = Date.parse(iso ?? '');
  if (!Number.isFinite(ms)) return null;
  const format = (timeZone) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(ms).replace(/\s/g, ' ');
  try { return format(timezone || undefined); } catch { return format(undefined); }
}

const page = {
  position: 'fixed', inset: 0, zIndex: 2147483647, background: 'var(--ds-screen-background, #000)', color: 'var(--ds-text-high, #f2f2f2)',
  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
  gap: '4vh', padding: '0 5vw', textAlign: 'center', touchAction: 'none', userSelect: 'none',
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', lineHeight: 1.15,
};
const headline = { margin: 0, fontSize: 'min(9vh, 5.6vw)', fontWeight: 700, textWrap: 'balance' };
const detail = { margin: 0, fontSize: 'min(6.5vh, 4.1vw)', fontWeight: 500, textWrap: 'balance' };

/** The copy a friction cooldown shows for NOTICE_MS before the blackout. */
export function CooldownNotice({ lockedUntil, hold = false, timezone = null, onDone }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = setTimeout(() => done.current?.(), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [lockedUntil]);
  const until = hold ? null : clockTime(lockedUntil, timezone);
  const second = until ? `Taking a break until ${until}.` : 'Taking a break for the rest of the day.';
  return (
    <div data-testid="cooldown-notice" role="alert" style={page}>
      <p style={headline}>Too much button-mashing.</p>
      <p style={detail}>{second}</p>
    </div>
  );
}

/**
 * What a locked School shows. A friction cooldown explains itself once per
 * `lockedUntil` (remembered across reloads), then goes dark; an NFC lock, or
 * a lock from a server that names no source, goes dark at once.
 */
export function ShutdownScreen({ target, status }) {
  const lockedUntil = status?.lockedUntil ?? null;
  const friction = status?.source === 'friction' && !!lockedUntil;
  const [seen, setSeen] = useState(() => readSeen(target));
  const showNotice = friction && seen !== lockedUntil;
  useEffect(() => {
    if (showNotice) log.info('school.cooldown.notice.shown', { target, lockedUntil, hold: !!status?.hold, kind: status?.kind ?? null });
  }, [showNotice, target, lockedUntil]); // eslint-disable-line react-hooks/exhaustive-deps
  const finish = useCallback(() => { writeSeen(target, lockedUntil); setSeen(lockedUntil); }, [target, lockedUntil]);
  if (showNotice) return <CooldownNotice key={lockedUntil} lockedUntil={lockedUntil} hold={!!status?.hold} timezone={status?.timezone ?? null} onDone={finish} />;
  return <ShutdownBlackout />;
}

export default CooldownNotice;
