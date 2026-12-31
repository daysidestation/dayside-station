import { takeTurns } from '#system/utils/takeTurns.mjs';
import path from 'path';
import { fileMtimeMs, fileSignature, listYamlFiles, loadYamlSafe } from '#system/utils/FileIO.mjs';
import { createRecentFiles } from '#system/utils/recentFiles.mjs';

/**
 * A loader for run files that parses each one once per change of the file
 * (mtime, size, inode): the Rewards Board lists every Skyline run on each fresh
 * read, ~330 files and ~50 ms of YAML a time (2026-12-01). Readers get copies;
 * a failed read or parse is never kept. One entry per run on disk, with no
 * limit: a limit smaller than the log makes every full scan evict its own runs.
 * @returns {((base: string) => object|null) & {forget: (base: string) => void}} base: the file's path without `.yml`
 */
export function createParsedRunLoader() {
  const parsed = new Map(); // file -> { signature, record }
  const load = (base) => {
    const file = `${base}.yml`;
    const signature = fileSignature(file);
    const hit = parsed.get(file);
    if (signature && hit?.signature === signature) return structuredClone(hit.record);
    parsed.delete(file);
    const record = loadYamlSafe(base);
    if (signature && record) parsed.set(file, { signature, record: structuredClone(record) });
    return record || null;
  };
  /** After a rewrite in place, which can leave the signature as it was. */
  load.forget = (base) => { parsed.delete(`${base}.yml`); };
  return load;
}

const dayOf = (value) => {
  const ms = typeof value === 'number' ? value : Date.parse(value ?? '');
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;
};

/**
 * A reader of a whole Skyline run log (`<base>/<start date>/<run id>.yml`) in
 * one pass, which also says what it could not see in a range of days.
 *
 *   runs        every record it could read
 *   unread      the ids of the range's files that are not whole records, and
 *               of those this process saw there before that are gone now
 *   unreadable  the ids of all files, of any date, that failed to open
 *   fresh       this process first read the range less than an hour ago, so a
 *               run already missing then would not be named (recentFiles.mjs)
 *
 * A file belongs to its folder's day and to the day its run ended, which for a
 * flight resumed from a save can be weeks later; one that cannot be read
 * belongs to its modification day instead.
 * @param {{load: (base: string) => object|null, scoreOf: (record: object) => number, now?: () => number}} deps
 */
export function createRunLogReader({ load, scoreOf, now }) {
  const recent = createRecentFiles({ now });
  const isWhole = (record) => Boolean(record?.run?.status && dayOf(record.run.ended_at))
    && (record.run.status !== 'completed' || Number.isFinite(scoreOf(record)));
  return async (base, dates, { from, to }) => {
    const breathe = takeTurns();
    const runs = [];
    const unread = [];
    const unreadable = [];
    const present = [];
    for (const date of dates) {
      await breathe();
      const dir = path.join(base, date);
      for (const id of listYamlFiles(dir)) {
        await breathe();
        let record = null;
        try { record = load(path.join(dir, id)); } catch { unreadable.push(id); }
        if (record) runs.push(record);
        const days = [date, dayOf(record?.run?.ended_at) ?? dayOf(fileMtimeMs(path.join(dir, `${id}.yml`)))].filter(Boolean);
        present.push({ name: `${date}/${id}`, days });
        if (!isWhole(record) && days.some((day) => day >= from && day <= to)) unread.push(id);
      }
    }
    const { gone, fresh } = recent.gone(base, { from, to }, present);
    return { runs, unread: [...unread, ...gone.map((name) => path.basename(name))], unreadable, fresh };
  };
}
