/**
 * Counts button-mashing bursts on a kiosk from School's own log events and
 * reports one ping per burst. After a rule fires its window empties, so
 * steady mashing yields one ping per burst, not one per press.
 */
export const FRICTION_RULES = [
  { event: 'school.ime.mode.toggled', count: 10, windowMs: 30_000, kind: 'ime-toggle-burst' },
  { event: 'school.book-shelf.door.asked', count: 6, windowMs: 10_000, kind: 'shelf-door-burst' },
  { event: 'school.selfservice.board.rewards-opening', count: 6, windowMs: 30_000, kind: 'rewards-board-burst' },
  { event: 'school.selfservice.keypad.stray-press', count: 15, windowMs: 30_000, kind: 'keypad-stray-burst' },
];

export function createFrictionSentinel({ rules = FRICTION_RULES, now = Date.now, report } = {}) {
  const byEvent = new Map();
  for (const rule of rules) byEvent.set(rule.event, { rule, times: [] });
  let disposed = false;

  return {
    observe(name) {
      if (disposed) return;
      const entry = byEvent.get(name);
      if (!entry) return;
      const { rule } = entry;
      const at = now();
      entry.times = entry.times.filter((t) => at - t < rule.windowMs);
      entry.times.push(at);
      if (entry.times.length >= rule.count) {
        entry.times = [];
        try { report?.(rule.kind); } catch { /* reporting is fire-and-forget */ }
      }
    },
    dispose() { disposed = true; byEvent.clear(); },
  };
}

export default createFrictionSentinel;
