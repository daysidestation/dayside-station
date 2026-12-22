const DAY_MS = 86_400_000;
// A week's range is read with a day either side, and the week before it stays
// under review: 15 days back from the newest range's end covers both.
const KEPT_DAYS = 15;
// How long after its first read a folder is not yet taken at its word: a file
// that was already missing then is one this process never knew.
const FRESH_MS = 3_600_000;
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * The files a folder held lately, for this process, so that one which is gone
 * again is not mistaken for one that never was. A synced folder can be missing
 * or empty for a moment, and a listing of it then reads as "no records".
 *
 * Kept per folder, and only for files of the newest range asked about and the
 * week before it. Days are 'YYYY-MM-DD'.
 *
 * The memory starts empty with the process, so it also says when a range was
 * first read less than an hour ago (`fresh`): until then, what is missing
 * cannot be told from what never was. A range is known by its first day.
 * @param {{now?: () => number}} [deps]
 */
export function createRecentFiles({ now = () => Date.now() } = {}) {
  const folders = new Map(); // folder -> { newest, files: Map(name -> days), firstRead: Map(first day of a range -> ms) }
  return {
    /**
     * Notes the files `present` now, and names those of `from` to `to` seen
     * before but gone. Call it only when the listing worked.
     * @param {string} folder
     * @param {{from: string, to: string}} range
     * @param {Array<{name: string, days: string[]}>} present  every file of the range; others may be left in
     * @returns {{gone: string[], fresh: boolean}}
     */
    gone(folder, { from, to }, present) {
      const at = now();
      // A range still to come must not push the present one out.
      const upTo = to < utcDay(at) ? to : utcDay(at);
      const kept = folders.get(folder) ?? { newest: upTo, files: new Map(), firstRead: new Map() };
      if (upTo > kept.newest) kept.newest = upTo;
      const oldest = utcDay(Date.parse(kept.newest) - KEPT_DAYS * DAY_MS);
      const firstRead = kept.firstRead.get(from) ?? at;
      kept.firstRead.set(from, firstRead);
      for (const day of kept.firstRead.keys()) if (day < oldest || day > kept.newest) kept.firstRead.delete(day);
      const here = new Set();
      for (const { name, days } of present) {
        here.add(name);
        kept.files.set(name, days);
      }
      for (const [name, days] of kept.files) {
        if (!days.some((day) => day >= oldest)) kept.files.delete(name);
      }
      folders.set(folder, kept);
      return {
        gone: [...kept.files].filter(([name, days]) => !here.has(name) && days.some((day) => day >= from && day <= to)).map(([name]) => name),
        fresh: at - firstRead < FRESH_MS,
      };
    },
  };
}
