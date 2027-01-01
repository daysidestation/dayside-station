import { getLinkStatsIfPresent, keepUnreadableCopy, readBinaryFromPath, writeBinaryAtomic } from '#system/utils/FileIO.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';

/**
 * A plug cycle in flight, written down before the plug goes off and cleared once it
 * is back on. On 2026-12-09 a deploy restarted the backend during the 10 s "off" of a
 * piano plug cycle, the "on" never ran, and the piano sat unpowered until a person
 * noticed. On boot, `pending()` names any plug a restart left off.
 *
 * One small JSON file in the runtime cache: { "<entity>": { offAt, offMs } }.
 * Recovery always attempts power-on. A new power-off needs a durable entry first.
 */
export function createPlugCycleJournal({ file, logger = console } = {}) {
  if (!file) throw new Error('createPlugCycleJournal requires file');
  const warn = (event, error) => {
    try { logger.warn?.(event, { code: error?.code ?? 'invalid-journal' }); }
    catch { /* A logging failure must not interrupt recovery either. */ }
  };
  const read = ({ recovery = false } = {}) => {
    try {
      const stat = getLinkStatsIfPresent(file);
      if (!stat) return {};
      if (!stat.isFile()) throw new Error('Not a regular file');
      const source = readBinaryFromPath(file);
      let data;
      try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(source)); }
      catch { /* Preserve the exact damaged bytes before rebuilding below. */ }
      const entries = isRecord(data) ? Object.entries(data) : [];
      // A restart only needs the entity and start time. Older entries
      // without a duration must still be switched back on.
      const valid = entries.filter(([id, row]) => id && isRecord(row) && Number.isFinite(row.offAt));
      if (isRecord(data) && valid.length === entries.length) return data;
      warn('piano.plug-journal.damaged');
      if (!recovery) {
        const copy = keepUnreadableCopy(file);
        if (!copy || !getLinkStatsIfPresent(copy)?.isFile() || !readBinaryFromPath(copy).equals(source)
            || !readBinaryFromPath(file).equals(source)) throw new Error('Cannot verify journal copy');
      }
      return Object.fromEntries(valid);
    } catch (error) {
      warn('piano.plug-journal.read-failed', error);
      return null;
    }
  };
  const write = (data) => {
    try {
      writeBinaryAtomic(file, Buffer.from(JSON.stringify(data)), { durable: true, preserveMode: true });
      return true;
    } catch (err) {
      warn('piano.plug-journal.write-failed', err);
      return false;
    }
  };
  return {
    begin(entityId, offMs, now = Date.now()) {
      const data = read();
      if (!data || !entityId || !Number.isFinite(now) || !Number.isFinite(offMs)) return false;
      return write({ ...data, [entityId]: { offAt: now, offMs } });
    },
    end(entityId) {
      const data = read();
      if (!data || !Object.hasOwn(data, entityId)) return;
      delete data[entityId];
      write(data);
    },
    /** @returns {Array<{entityId:string, offAt:number, offMs?:number}>} */
    pending() { return Object.entries(read({ recovery: true }) ?? {}).map(([entityId, v]) => ({ ...v, entityId })); },
  };
}

export default createPlugCycleJournal;
