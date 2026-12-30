// ListVisibility.mjs — decides whether a list item is shown right now, from its
// optional `show_when: { days, season }` rule. Fails open: anything unknown or
// malformed keeps the item visible and reports through ctx.warn. Never throws.
// The rules themselves are the conditions of a query (../queries/conditions.mjs).
import { conditions } from '../queries/conditions.mjs';

export function isShownNow(item, ctx = {}) {
  const warn = (event, data) => { try { ctx.warn?.(event, data); } catch { /* ignore */ } };
  try {
    const rule = item?.show_when;
    if (rule === undefined || rule === null) return true;
    if (typeof rule !== 'object' || Array.isArray(rule)) {
      warn('list.show_when.invalid', { show_when: rule });
      return true;
    }
    // The caller gives the time: a domain rule reads no clock. Without one, fail open.
    if (!(ctx.now instanceof Date)) {
      warn('list.show_when.no-clock', {});
      return true;
    }
    const holds = (condition) => conditions.holds(condition, ctx).holds;

    if (rule.days !== undefined && rule.days !== null) {
      const condition = { type: 'days', days: rule.days };
      if (conditions.problemOf(condition)) warn('list.show_when.invalid', { days: rule.days });
      if (conditions.usable(condition) && !holds(condition)) return false;
    }

    if (rule.season !== undefined && rule.season !== null) {
      const condition = { type: 'season', season: rule.season };
      if (conditions.problemOf(condition)) warn('list.show_when.unknown_season', { season: rule.season });
      else if (!holds(condition)) return false;
    }
    return true;
  } catch (err) {
    warn('list.show_when.invalid', { error: err?.message });
    return true;
  }
}
