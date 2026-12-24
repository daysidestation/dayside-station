/**
 * Household chores: what the config may say, and which are for whom on a day.
 * Pure.
 *
 *   chores:
 *     - id: set-table
 *       title: Set the table
 *       who: [kid-one, kid-two]     # each of them does it, and each is paid
 *       days: [mon, wed, fri]       # left out: every day
 *       coins: 2                    # whole silver
 *       approval: true              # left out: a grown-up has to say yes
 */
import { DAY_NAMES } from './prices.mjs';

const KEYS = new Set(['id', 'title', 'who', 'days', 'coins', 'approval']);
const ID = /^[a-z0-9][a-z0-9-]*$/;
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const texts = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.trim()) && new Set(v).size === v.length;

/** The coin a chore pays. */
export const CHORE_CURRENCY = 'silver';

/** The configured list with its defaults filled in; every mistake goes to `err(path, message)`. */
export function resolveChores(raw, err) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) { err('chores', 'chores must be a list'); return []; }
  const seen = new Set();
  return raw.map((c, i) => {
    const at = `chores[${i}]`;
    if (!isObj(c)) { err(at, 'a chore must be a map'); return null; }
    for (const k of Object.keys(c)) if (!KEYS.has(k)) err(`${at}.${k}`, `unknown key "${k}"`);
    if (typeof c.id !== 'string' || !ID.test(c.id)) err(`${at}.id`, 'a chore needs an id of small letters, numbers and dashes');
    else if (seen.has(c.id)) err(`${at}.id`, `duplicate chore id ${c.id}`);
    seen.add(c.id);
    if (typeof c.title !== 'string' || !c.title.trim()) err(`${at}.title`, 'a chore needs a title');
    if (!texts(c.who)) err(`${at}.who`, 'who must list at least one person, each once');
    if (c.days !== undefined && (!texts(c.days) || c.days.some((d) => !DAY_NAMES.includes(d)))) {
      err(`${at}.days`, `days must list some of ${DAY_NAMES.join(', ')}; leave it out for every day`);
    }
    if (!Number.isSafeInteger(c.coins) || c.coins < 1) err(`${at}.coins`, 'coins must be a whole number, 1 or more');
    if (c.approval !== undefined && typeof c.approval !== 'boolean') err(`${at}.approval`, 'approval must be true or false');
    return { ...c, days: c.days ?? null, approval: c.approval ?? true };
  }).filter(Boolean);
}

/** `weekday` is 0 (Sunday) to 6. */
export const choreIsOn = (chore, weekday) => !chore.days || chore.days.includes(DAY_NAMES[weekday]);

/** One chore, one person, one local day: the key of its state and of its one payment. */
export const choreRef = (choreId, person, day) => `chore:${choreId}:${person}:${day}`;
