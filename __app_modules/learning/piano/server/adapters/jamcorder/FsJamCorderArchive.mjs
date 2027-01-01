/**
 * FsJamCorderArchive — persists JamCorder .mid recordings under
 * media/midi/piano/log/jamcorder/<relPath> and maintains a dedup index
 * (device listPath → archive relPath) at .../piano/jamcorder/_index.yml.
 * Layer: ADAPTER (1_adapters/jamcorder). All FS via FileIO.
 * @module adapters/jamcorder/FsJamCorderArchive
 */
import path from 'node:path';
import { IMidiRecordingArchive } from '#apps/midi/ports/IMidiRecordingArchive.mjs';
import { archiveRelPathForStone, parseMidiRecordingStone } from '#domains/midi/MidiRecordingStoneCodec.mjs';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { ensureDir, getLinkStatsIfPresent, loadYamlForUpdate, readBinaryFromPath,
  saveYamlToPathAtomic, writeBinaryExclusive } from '#system/utils/FileIO.mjs';

const REL_ROOT = path.join('midi', 'piano', 'log', 'jamcorder');
const validIndex = value => isRecord(value) && Object.entries(value).every(([id, rel]) =>
  id.trim() && typeof rel === 'string' && rel.endsWith('.mid') &&
  !/[\\\0]/.test(rel) && rel.split('/').every(part => part && part !== '.' && part !== '..'));

function readIndex(root) {
  const base = path.join(root, '_index');
  const yml = getLinkStatsIfPresent(base + '.yml');
  const yaml = getLinkStatsIfPresent(base + '.yaml');
  if ((yml && yaml) || (yml ?? yaml)?.isSymbolicLink()) throw new Error('Check the recorder index before saving');
  const { value, file } = loadYamlForUpdate(base, validIndex);
  return { index: value ?? {}, file: file ?? base + '.yml' };
}

// A device can start two recordings in one second. Recover an orphan from
// a failed index save only when its bytes match the newly fetched artifact.
function storeRecording(root, rel, bytes, index) {
  const reserved = new Set(Object.values(index));
  for (let n = 0; ; n++) {
    const name = n ? rel.slice(0, -4) + '-' + n + '.mid' : rel;
    if (reserved.has(name)) continue;
    const target = path.join(root, name);
    try {
      writeBinaryExclusive(target, bytes, { durable: true });
      return name;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!getLinkStatsIfPresent(target)?.isFile()) throw new Error('Check the recorder archive target');
      if (readBinaryFromPath(target).equals(bytes)) return name;
    }
  }
}

export class FsJamCorderArchive extends IMidiRecordingArchive {
  #configService;
  #index;

  constructor({ configService }) {
    super();
    if (!configService) throw new Error('FsJamCorderArchive requires configService');
    this.#configService = configService;
  }

  refreshIndex() {
    this.#index = undefined;
    this.#index = readIndex(this.#baseDir()).index;
  }

  hasRecording(recordingId) {
    // Avoid reparsing the entire index for every item on a device listing.
    this.#index ??= readIndex(this.#baseDir()).index;
    if (!Object.hasOwn(this.#index, recordingId)) return false;
    return getLinkStatsIfPresent(path.join(this.#baseDir(), this.#index[recordingId]))?.isFile() ?? false;
  }

  async archiveRecording({ recordingId }, artifact) {
    if (typeof recordingId !== 'string' || !recordingId.trim()) throw new Error('Missing recording identity');
    const rel = archiveRelPathForStone(parseMidiRecordingStone(artifact));
    const root = this.#baseDir();
    this.#index = undefined;
    try {
      ensureDir(root);
      const lock = await acquireExclusiveFileLock(path.join(root, '_index.lock'));
      try {
        const { file, index } = readIndex(root);
        if (Object.hasOwn(index, recordingId)) {
          const archiveId = index[recordingId];
          const target = path.join(root, archiveId);
          if (!getLinkStatsIfPresent(target)?.isFile() || !readBinaryFromPath(target).equals(artifact))
            throw new Error('An earlier recording has a different or missing artifact');
          this.#index = index;
          return { archiveId };
        }
        const archiveId = storeRecording(root, rel, artifact, index);
        const next = { ...index, [recordingId]: archiveId };
        saveYamlToPathAtomic(file, next, { preserveMode: true, durable: true });
        this.#index = next;
        return { archiveId };
      } finally {
        await lock.release();
      }
    } catch (cause) {
      throw Object.assign(new Error('Cannot save the recorder archive', { cause }), { code: 'JAMCORDER_ARCHIVE_FAILED' });
    }
  }

  #baseDir() {
    return path.join(this.#configService.getMediaDir(), REL_ROOT);
  }
}

export default FsJamCorderArchive;
