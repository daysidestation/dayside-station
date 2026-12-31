/**
 * What is kept of an answer in todaysAnswers.json: ids in their order, parts, music, the words of
 * a shelf, and a mark of each whole item. The file holds what the two readers answered before the
 * model shared any code with them (commit 473a496d38), so a
 * change to the shared code shows. Do not record it again from later code.
 */
import { createHash } from 'node:crypto';

export const DAYS = { Wednesday: '2026-12-30', Sunday: '2027-01-03', 'in spring': '2027-04-10' };
export const BY_CHANCE = ['mixed', 'mixed-in-years', 'songs', 'hello', 'show'];
export const SEEDS = ['a', 'b', 'c'];
export const momentOf = (date) => ({ now: new Date(`${date}T20:00:00Z`), timeZone: 'America/Los_Angeles', household: 'home' });

const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
  return value;
};
const markOf = (item) => createHash('sha256').update(JSON.stringify(sorted(plain(item)))).digest('hex').slice(0, 12);

/** `items`: what the player is given. */
export const recordQueue = ({ items, audio, ordered }) => ({
  items: items.map((item) => [item.id, markOf(item), ...(item.segment ? [plain(item.segment)] : [])]),
  audio: plain(audio), ordered: Boolean(ordered),
});

export const recordShelf = (titles) => titles.map(({ id, title, type, parentTitle, art }) => plain({ id, title, type, parentTitle, art }));
