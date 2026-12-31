/**
 * Measures one card scan until somebody can see its picture, and says so once.
 *
 * A page's acknowledgement proves the page painted, not that the panel is lit:
 * on 2026-12-30 a launch card was acknowledged while the display still read
 * "on", and the display was off five seconds later. So the display is read
 * again until it has said the same thing three times in a row.
 *
 * One `school.reading.scan-result` per scan:
 *   visible  painted, and the display stayed on
 *   late     the same, but certainly more than `lateAfterMs` after the scan
 *   dark     painted on a display that is off
 *   never    the page did not acknowledge (its caller already alerts)
 *   closed   the session was ended before the page painted it
 *   unknown  painted, but the display could not be read or did not settle
 *
 * Only `late` and `dark` alert from here. A measure lives in memory with the
 * scan that started it, so a session restored after a restart has none.
 */
const STEADY_READINGS = 3;

/**
 * @param {object} deps
 * @param {{isDisplayOn: (deviceId: string) => Promise<{on: boolean, state: string, source: string}>}|null} deps.displayPower
 *   - the home-control display power port (`IDisplayPowerCheck`)
 * @param {(ms: number) => Promise<void>} deps.wait
 * @param {(a: object) => Promise<void>} [deps.alertAdult]
 * @returns {(scan: {learnerId: string, location: string, target: string|null, scan?: {at: number, source: string}|null}) => object}
 */
export function makeReadingScanMeasure({
  displayPower = null, wait, alertAdult = null, clock = () => new Date(), logger = console,
  lateAfterMs = 15_000, readEveryMs = 5_000, maxReadings = 8,
} = {}) {
  if (typeof wait !== 'function') throw new Error('makeReadingScanMeasure requires wait');

  const log = (level, event, data) => {
    try { logger?.[level]?.(event, data); } catch { /* measuring never costs a tap */ }
  };

  /** 'on' | 'off' | null when nobody can say. */
  const readDisplay = async (target) => {
    try {
      const reading = target ? await displayPower?.isDisplayOn?.(target) : null;
      if (!reading || reading.source === 'none') return null;
      return reading.state === 'on' || reading.state === 'off' ? reading.state : null;
    } catch { return null; }
  };

  return function startMeasure({ learnerId, location, target = null, scan = null }) {
    const arrivedAt = clock().getTime();
    const scannedAt = scan?.at ?? arrivedAt;
    const since = (at) => (at === null ? null : at - scannedAt);
    let finished = false;

    const finish = async (outcome, { sessionId = null, ackedAt = null, visibleAt = null, darkUntil = null, display = [], reason = null } = {}) => {
      if (finished) return;
      finished = true;
      const failed = outcome === 'late' || outcome === 'dark' || outcome === 'never';
      log(failed ? 'warn' : 'info', 'school.reading.scan-result', {
        outcome, reason, learnerId, location, target, sessionId,
        timeSource: scan?.source ?? 'arrival',
        arrivalMs: since(arrivedAt), acknowledgedMs: since(ackedAt),
        // First SEEN lit; it was still dark at `darkUntilMs`.
        visibleMs: since(visibleAt), darkUntilMs: since(darkUntil),
        elapsedMs: since(clock().getTime()), display,
      });
      if (outcome !== 'late' && outcome !== 'dark') return;
      try {
        await alertAdult?.({ location, target, learnerId, sessionId, reason: outcome, elapsedMs: since(visibleAt) });
      } catch (err) {
        log('warn', 'school.reading.delivery-alert-failed', { location, error: err?.message ?? String(err) });
      }
    };

    return {
      /** The page painted the session's presentation. `isOpen` says whether that session is still there. */
      async acknowledged({ sessionId, isOpen }) {
        const ackedAt = clock().getTime();
        const display = [];
        let visibleAt = null;
        let darkUntil = null;
        const done = (outcome, reason = null) => finish(outcome, { sessionId, ackedAt, visibleAt, darkUntil, display, reason });
        // Late is judged on the earliest moment it can have been visible, so
        // the gap between two readings never makes a scan late.
        const seen = () => done(since(darkUntil ?? ackedAt) > lateAfterMs ? 'late' : 'visible');

        while (display.length < maxReadings) {
          const reading = await readDisplay(target);
          // Closing a session may turn the display off: judge only what was
          // read while it was open.
          if (!isOpen()) return visibleAt === null ? done('unknown', 'session-ended') : seen();
          const at = clock().getTime();
          if (reading === 'on') visibleAt ??= at;
          if (reading === 'off' && visibleAt === null) darkUntil = at;
          display.push(reading ?? 'unknown');

          const last = display.slice(-STEADY_READINGS);
          if (last.length === STEADY_READINGS && last.every((value) => value === last[0])) {
            if (reading === 'on') return seen();
            if (reading === 'off') { visibleAt = null; return done('dark'); }
            return done('unknown', 'display-unreadable');
          }
          await wait(readEveryMs);
        }
        return done('unknown', 'display-unsteady');
      },
      never: ({ sessionId = null } = {}) => finish('never', { sessionId }),
      closed: ({ sessionId = null } = {}) => finish('closed', { sessionId }),
    };
  };
}

export default { makeReadingScanMeasure };
