/**
 * How long a launch is kept (H10). Pure.
 *
 * `lifetime` is what the launch's source says about the occurrence it came from:
 * `{closedAt: Date|null, nextRolloverAt: Date|null, resumeAcrossOccurrences: boolean}`, or null
 * when the source can no longer tell (its occurrence is gone).
 *
 *   - resume off: kept while the occurrence is open, then for the configured minimum after it closed;
 *   - resume on: `max(last activity + minimum, the next occurrence's rollover)`, so a weekly
 *     series still finds last week's game and a monthly one keeps it for the month;
 *   - a source that cannot tell: the minimum after the launch's last activity.
 *
 * Returns the instant after which the launch is removed, or null while it must be kept.
 */
export function launchRetainedUntil({ launch, lifetime, minimumMs }) {
  const fromActivity = new Date(launch.lastActivityAt.getTime() + minimumMs);
  if (!lifetime) return fromActivity;
  if (lifetime.resumeAcrossOccurrences === true) {
    const next = lifetime.nextRolloverAt instanceof Date ? lifetime.nextRolloverAt : null;
    return next && next.getTime() > fromActivity.getTime() ? next : fromActivity;
  }
  if (!(lifetime.closedAt instanceof Date)) return null;
  return new Date(lifetime.closedAt.getTime() + minimumMs);
}

/** Whether `launch` is past its retention at `now`. */
export function launchExpiredBy({ launch, lifetime, minimumMs, now }) {
  const until = launchRetainedUntil({ launch, lifetime, minimumMs });
  return until !== null && now.getTime() > until.getTime();
}
