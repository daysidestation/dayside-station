const DAY_MS = 86_400_000;
// A week's range is read with a day either side, and the week before it stays
// under review: 15 days back from the newest range's end covers both.
const KEPT_DAYS = 15;

/**
 * The files a folder held lately, for this process, so that one which is gone
 * again is not mistaken for one that never was. A synced folder can be missing
 * or empty for a moment, and a listing of it then reads as "no records".
 *
 * Kept per folder, and only for files of the newest range asked about and the
 * week before it. Days are 'YYYY-MM-DD'.
 */
export function createRecentFiles() {
  const folders = new Map(); // folder -> { newest, files: Map(name -> days) }
  return {
    /**
     * Notes the files `present` now, and names those of `from` to `to` seen
     * before but gone.
     * @param {string} folder
     * @param {{from: string, to: string}} range
     * @param {Array<{name: string, days: string[]}>} present  every file of the range; others may be left in
     * @returns {string[]}
     */
    gone(folder, { from, to }, present) {
      const kept = folders.get(folder) ?? { newest: to, files: new Map() };
      if (to > kept.newest) kept.newest = to;
      const oldest = new Date(Date.parse(kept.newest) - KEPT_DAYS * DAY_MS).toISOString().slice(0, 10);
      const here = new Set();
      for (const { name, days } of present) {
        here.add(name);
        kept.files.set(name, days);
      }
      for (const [name, days] of kept.files) {
        if (!days.some((day) => day >= oldest)) kept.files.delete(name);
      }
      folders.set(folder, kept);
      return [...kept.files].filter(([name, days]) => !here.has(name) && days.some((day) => day >= from && day <= to)).map(([name]) => name);
    },
  };
}
