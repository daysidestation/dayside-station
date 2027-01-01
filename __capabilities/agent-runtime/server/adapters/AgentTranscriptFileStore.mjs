import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { sha256Text } from '#system/utils/sha256.mjs';
import {
  createHardLinkAsync, deleteFileStrict, getLinkStatsIfPresent,
  readDirectoryAsync, readTextFromPathAsync, writeFileAtomic,
} from '#system/utils/FileIO.mjs';

const SAFE_SEGMENT = /^[\w-]{1,128}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

async function existingTranscript(file) {
  const stats = getLinkStatsIfPresent(file);
  if (stats?.isFile()) {
    const text = await readTextFromPathAsync(file);
    try {
      const value = JSON.parse(text);
      if (isRecord(value)) return value;
    } catch { /* Do not expose transcript text in parser errors. */ }
  }
  throw new Error('Cannot verify the existing agent transcript');
}

/**
 * Filesystem implementation of the agent transcript output port.
 *
 * Preserve the original timestamp and short turn prefix. A collision adds
 * the full turn's digest before the prefix, so older suffix searches still work.
 */
export class AgentTranscriptFileStore {
  constructor({ mediaDir }) {
    this.mediaDir = mediaDir;
  }

  async save({ agentId, userId, turnId, startedAt, transcript }) {
    const day = startedAt.toISOString().slice(0, 10);
    const iso = startedAt.toISOString();
    const time = iso.slice(11, 23).replace(/[:.]/g, '');
    const filenameTs = `${time.slice(0, 6)}-${time.slice(6, 9)}`;
    const turnIdShort = (turnId || '').slice(0, 8) || 'no-id';
    const userDir = userId || 'anonymous';
    const dir = path.join(this.mediaDir, 'logs', 'agents', agentId, day, userDir);
    const file = path.join(dir, `${filenameTs}-${turnIdShort}.json`);
    const alternate = path.join(dir, `${filenameTs}-${sha256Text(turnId)}-${turnIdShort}.json`);
    const text = JSON.stringify(transcript, null, 2);
    const staged = path.join(dir, '.turn-' + randomUUID());
    writeFileAtomic(staged, text);
    try {
      // Retry the same sibling even if the original turn has since expired.
      const candidates = getLinkStatsIfPresent(alternate) ? [alternate] : [file, alternate];
      for (const target of candidates) {
        try { await createHardLinkAsync(staged, target); return; }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
        const previous = await existingTranscript(target);
        if (isDeepStrictEqual(previous, JSON.parse(text))) return;
        if (target === alternate || !turnId || previous.turnId === turnId) {
          throw new Error('Conflicting transcript for this agent turn');
        }
      }
    } finally { deleteFileStrict(staged); }
  }

  /**
   * One saved transcript by turn id, or null. Callers know a time near the turn
   * (e.g. the run that started it), not the turn's own start, so the file is
   * looked for in that UTC day and the next (a run that crossed midnight).
   * Files end with `-<turnId[0..8]>.json`, including collision siblings.
   */
  async find({ agentId, userId, startedAt, turnId }) {
    const at = Date.parse(startedAt);
    if (!SAFE_SEGMENT.test(agentId || '') || !SAFE_SEGMENT.test(userId || 'anonymous') || typeof turnId !== 'string' || !turnId || !Number.isFinite(at)) return null;
    const suffix = `-${turnId.slice(0, 8)}.json`;
    let legacy = null;
    for (const day of [at, at + DAY_MS].map(ms => new Date(ms).toISOString().slice(0, 10))) {
      const dir = path.join(this.mediaDir, 'logs', 'agents', agentId, day, userId || 'anonymous');
      let names;
      try { names = await readDirectoryAsync(dir); } catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      for (const name of names.filter(entry => entry.endsWith(suffix)).sort()) {
        let transcript;
        try { transcript = JSON.parse(await readTextFromPathAsync(path.join(dir, name))); } catch { continue; }
        if (transcript?.turnId === turnId) return transcript;
        if (isRecord(transcript) && !transcript.turnId) {
          // Older payloads have no turnId. A collision sibling identifies
          // its own turn in the filename and cannot stand in for another.
          const digest = /^\d{6}-\d{3}-([a-f0-9]{64})-/.exec(name)?.[1];
          if (digest === sha256Text(turnId)) return transcript;
          if (!digest) legacy ??= transcript;
        }
      }
    }
    return legacy;
  }
}

export default AgentTranscriptFileStore;
