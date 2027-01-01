// __backend/src/1_adapters/persistence/yaml/YamlMediaProgressMemory.mjs
import { MediaProgress } from "../../../../content-catalog/server/progress.mjs";
import {
  loadYaml,
  copyFileOnce,
  saveYamlToPathAtomic,
  deleteYaml,
  listYamlFiles,
  dirExists,
  listDirs,
  getLinkStatsIfPresent,
  getStats
} from '#system/utils/FileIO.mjs';
import { IMediaProgressMemory } from "../../application/ports/IMediaProgressMemory.mjs";
import { retireLegacySpot, seedLegacySpot } from "../../domain/services/mediaSpots.mjs";
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { validateCanonicalSchema, readCanonicalFields, CANONICAL_FIELDS, LEGACY_FIELDS, LEGACY_TO_CANONICAL } from "./mediaProgressSchema.mjs";

function dehydrateMediaProgress(state) {
  const record = {
    contentId: state.contentId,
    playhead: state.playhead,
    duration: state.duration,
    percent: state.percent,
    playCount: state.playCount,
    lastPlayed: state.lastPlayed,
    watchTime: state.watchTime
  };
  if (state.completedAt) record.completedAt = state.completedAt;
  if (state.lastCompletedAt) record.lastCompletedAt = state.lastCompletedAt;
  if (state.skipped) {
    record.skipped = true;
    if (state.skippedAt) record.skippedAt = state.skippedAt;
  }
  if (state.bookmark) record.bookmark = state.bookmark;
  if (state.spots !== undefined) record.spots = { ...(state.spots || {}) };
  if (state.lastDevice) record.lastDevice = state.lastDevice;
  if (Number.isFinite(state.listenedSec)) record.listenedSec = state.listenedSec;
  if (state.listenRun) record.listenRun = { ...state.listenRun };
  if (state.listenLegacy === true) record.listenLegacy = true;
  return record;
}

// Dropbox writes "<name> (<host>'s conflicted copy <date>).yml" beside the
// real file. Those are stale forks, never a namespace of their own.
const CONFLICTED_COPY = /conflicted copy/i;

// A YAML date parses to a Date and !!binary to a Uint8Array: objects, but not mappings.
const isMapping = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

// Writers spread these maps or restore them from undo. Empty rows and absent
// optional maps are legitimate. Dates inside the records are legitimate too.
const optionalMap = value => value == null || isMapping(value);
const isProgressRow = row => optionalMap(row) && optionalMap(row?.spots)
  && Object.values(row?.spots ?? {}).every(optionalMap);
const canAmend = row => isProgressRow(row) && optionalMap(row?.studyUndo) && isProgressRow(row?.studyUndo?.before);

// A normal player report replaces playback fields and retires undo, but
// cannot discard extensions belonging to other writers.
const playbackFields = new Set([...CANONICAL_FIELDS, ...LEGACY_FIELDS, 'contentId', 'studyUndo', 'studyVerse']);

/**
 * YAML-based media progress persistence
 */
export class YamlMediaProgressMemory extends IMediaProgressMemory {
  /**
   * @param {Object} config
   * @param {string} config.basePath - Base path for media progress files
   */
  constructor(config) {
    super();
    if (!config.basePath) throw new InfrastructureError('YamlMediaProgressMemory requires basePath', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'basePath'
      });
    this.basePath = config.basePath;
    this.mediaKeyResolver = config.mediaKeyResolver || null;
    // Reuse a parsed document for display while its file signature matches.
    // A sync replacement may retain the previous file's modification time.
    this._readCache = new Map();
  }

  /**
   * Get base path for a storage path
   * @param {string} storagePath
   * @returns {string}
   */
  _getBasePath(storagePath) {
    // Sanitize each path segment but preserve directory structure
    const safePath = (storagePath || '')
      .split('/')
      .filter(segment => segment.length > 0)  // Remove empty segments
      .map(segment => segment.replace(/[^a-zA-Z0-9-_]/g, '_'))
      .join('/');
    // Default to 'default' if path is empty after sanitization
    const finalPath = safePath || 'default';
    // Explicit .yml extension — keep adapter and FileIO in sync regardless of dotted segments
    return `${this.basePath}/${finalPath}.yml`;
  }

  /**
   * Load one namespace file. A file that is absent is an empty namespace. A
   * file that is there but is not a YAML mapping is reported as corrupt and is
   * never treated as empty by a writer. A file that cannot be opened throws.
   * @param {string} storagePath
   * @returns {{ data: Object, corrupt: string|null, file: string|null }}
   */
  _load(storagePath) {
    const basePath = this._getBasePath(storagePath);
    // The base path already has its extension. A dangling symlink is a
    // present, unreadable record and must not be replaced by an empty one.
    const link = getLinkStatsIfPresent(basePath);
    if (!link) {
      // No file on disk: drop any stale cache entry.
      this._readCache.delete(storagePath);
      return { data: {}, corrupt: null, file: null };
    }
    const stat = link.isSymbolicLink() ? getStats(basePath) : link;
    const signature = stat && [stat.dev, stat.ino, stat.ctimeMs, stat.mtimeMs, stat.size].join(':');
    const cached = this._readCache.get(storagePath);
    if (signature && cached?.signature === signature) return cached;

    let value;
    let corrupt = null;
    try {
      value = loadYaml(basePath);
    } catch (error) {
      if (error?.name !== 'YAMLException') throw error;
      corrupt = 'it is not valid YAML';
    }
    if (!corrupt && !isMapping(value)) corrupt = 'it is not a mapping of items';
    if (corrupt) {
      console.error('[YamlMediaProgressMemory] progress namespace is unusable; writes to it are refused', { storagePath, reason: corrupt });
    }
    const entry = { signature, data: corrupt ? {} : value, corrupt, file: basePath };
    this._readCache.set(storagePath, entry);
    return entry;
  }

  /**
   * Read all states from a file, for display. A corrupt namespace lists nothing.
   * Never mutate the result: it is the cached document.
   * @param {string} storagePath
   * @returns {Object}
   */
  _readFile(storagePath) {
    return this._load(storagePath).data;
  }

  /**
   * Read a namespace before amending it. Throws when the stored document could
   * not be read as a mapping, so one item's report never replaces the rest.
   * @param {string} storagePath
   * @param {string} contentId
   * @returns {Object}
   */
  _readForWrite(storagePath, contentId) {
    // A sync replacement can retain both mtime and size. Only display reads
    // may use cached data. Every mutation checks the file as it exists now.
    this._readCache.delete(storagePath);
    const entry = this._load(storagePath);
    if (entry.corrupt || !canAmend(entry.data[contentId])) {
      const reason = entry.corrupt || `invalid record, spots or undo for ${contentId}`;
      throw new InfrastructureError(`Progress namespace ${storagePath} was not changed: ${reason}`, {
        code: 'PROGRESS_NAMESPACE_CORRUPT',
        storagePath,
        contentId
      });
    }
    return entry.data;
  }

  /**
   * Write all states to a file
   * @param {string} storagePath
   * @param {Object} data - a new document, never the cached one
   */
  _writeFile(storagePath, data) {
    const basePath = this._getBasePath(storagePath);
    const filePath = /\.ya?ml$/.test(basePath) ? basePath : `${basePath}.yml`;
    // Staged write + rename: needs only the folder's permission, not the
    // file's. 2026-11-27 18:36-19:09 PST, 128 workout progress writes failed
    // with EACCES while 14_fitness.yml was briefly not the app's (a root-owned
    // sync write). A reader (or the sync client) never sees a half file either.
    // A failed write throws from here with the cache untouched, so the cache
    // still equals the disk.
    saveYamlToPathAtomic(filePath, data, { preserveMode: true });
    // Invalidate so the next read reloads (the in-process mtime may not advance
    // within the same millisecond as this write).
    this._readCache.delete(storagePath);
  }

  /**
   * Keep one copy of a namespace as it was before its first record written
   * under the old field names is replaced.
   */
  _backupBeforeConversion(storagePath, previous) {
    if (!isMapping(previous) || validateCanonicalSchema(previous).valid) return;
    const file = this._load(storagePath).file;
    if (file) copyFileOnce(file, `${file}.pre-canonical.bak`);
  }

  /**
   * Convert persisted YAML data to domain entity.
   *
   * CANONICAL FORMAT (after the P0 watch-history migration):
   *   playhead, duration, percent, playCount, lastPlayed, watchTime
   *
   * @param {string} contentId
   * @param {Object} data - Raw persisted data
   * @returns {MediaProgress}
   * @private
   */
  _toDomainEntity(contentId, data) {
    const { playhead, duration, lastPlayed } = readCanonicalFields(data);
    return new MediaProgress({
      contentId,
      playhead: playhead ?? 0,
      duration: duration ?? 0,
      percent: data.percent ?? null,
      playCount: data.playCount ?? 0,
      lastPlayed: lastPlayed ?? null,
      watchTime: data.watchTime ?? 0,
      completedAt: data.completedAt ?? null,
      lastCompletedAt: data.lastCompletedAt ?? undefined,
      skipped: data.skipped === true,
      skippedAt: data.skippedAt ?? null,
      bookmark: data.bookmark ?? null,
      studyVerse: data.studyVerse,
      spots: data.spots === undefined ? undefined : (data.spots || {}),
      lastDevice: data.lastDevice ?? null,
      listenedSec: Number.isFinite(data.listenedSec) ? data.listenedSec : undefined,
      listenRun: data.listenRun ?? undefined,
      listenLegacy: data.listenLegacy === true,
      now: Date.now(),
    });
  }

  /**
   * Get media progress for an item
   * @param {string} contentId
   * @param {string} storagePath
   * @returns {Promise<MediaProgress|null>}
   */
  async findProgress(contentId, storagePath) {
    const data = this._readFile(storagePath);
    const stateData = data[contentId];
    if (!isMapping(stateData)) return null;
    return this._toDomainEntity(contentId, stateData);
  }

  // Synchronous read/modify/write keeps an arriving player report from
  // interleaving with a manual mark. A normal playback write retires its undo.
  updateStudyProgress(contentId, storagePath, update) {
    const data = this._readForWrite(storagePath, contentId);
    const next = update(structuredClone(data[contentId] ?? null));
    if (next === undefined) return false;
    const changed = { ...data };
    if (next === null) delete changed[contentId];
    else changed[contentId] = next;
    this._writeFile(storagePath, changed);
    return true;
  }

  /**
   * Set media progress for an item
   * @param {MediaProgress} state
   * @param {string} storagePath
   * @param {string|null} [reportedDevice] - the one screen this report speaks
   *   for (only its spot is written), or null for a report that speaks for no
   *   spot at all. Omitted: the state's own spots are written as given.
   * @returns {Promise<void>}
   */
  async saveProgress(state, storagePath, reportedDevice = undefined) {
    const data = this._readForWrite(storagePath, state.contentId);
    // Keep YAML's canonical record mapping at its persistence boundary.
    const { contentId, ...rest } = dehydrateMediaProgress(state);

    // Validate schema before writing — warn but still persist (non-blocking)
    const validation = validateCanonicalSchema(rest);
    if (!validation.valid) {
      console.warn(
        '[YamlMediaProgressMemory] Attempting to write data with legacy fields',
        {
          contentId,
          storagePath,
          legacyFields: validation.legacyFields,
          hint: 'Use canonical field names: ' +
            validation.legacyFields.map(f => `${f} → ${LEGACY_TO_CANONICAL[f] || 'remove'}`).join(', ')
        }
      );
    }

    // Per-screen spots are owned by spot-aware writers (play/log with a device,
    // mark watched/unwatched). Every other writer rebuilds the entity without
    // them; carry the stored map over so those writes never erase a screen's
    // spot.
    const previous = data[contentId];
    // A report from one screen owns that screen's spot and no other. Its state
    // was assembled from an earlier read; another screen may have reported
    // since, so the other spots come from the record as stored NOW (read and
    // written here with no await in between), never from the report.
    if (typeof reportedDevice === 'string' && rest.spots?.[reportedDevice]) {
      const latest = seedLegacySpot(isMapping(previous) ? { ...previous, ...readCanonicalFields(previous) } : previous);
      latest[reportedDevice] = rest.spots[reportedDevice];
      rest.spots = retireLegacySpot(latest, rest.playhead);
    } else if (reportedDevice === null && previous) {
      // A late report adds history only: every stored spot stands.
      if (previous.spots !== undefined) rest.spots = previous.spots; else delete rest.spots;
      if (previous.lastDevice) rest.lastDevice = previous.lastDevice; else delete rest.lastDevice;
    }
    if (rest.spots === undefined && previous?.spots !== undefined) rest.spots = previous.spots;
    if (state.lastDevice === undefined && previous?.lastDevice) rest.lastDevice = previous.lastDevice;
    if (state.lastCompletedAt === undefined && previous?.lastCompletedAt) rest.lastCompletedAt = previous.lastCompletedAt;
    // Listened time is owned by play/log; any other writer (a mark, a skip) keeps it.
    if (rest.listenedSec === undefined && Number.isFinite(previous?.listenedSec)) rest.listenedSec = previous.listenedSec;
    if (rest.listenRun === undefined && previous?.listenRun) rest.listenRun = previous.listenRun;
    if (rest.listenLegacy === undefined && previous?.listenLegacy === true) rest.listenLegacy = true;
    if (previous?.studyVerse) rest.studyVerse = previous.studyVerse;

    this._backupBeforeConversion(storagePath, previous);
    // A new document: the cached one changes only once this write has landed.
    const extensions = Object.fromEntries(Object.entries(previous ?? {}).filter(([key]) => !playbackFields.has(key)));
    this._writeFile(storagePath, { ...data, [contentId]: { ...extensions, ...rest } });
  }

  /**
   * Rewrite one record's per-screen spots against the record as stored NOW.
   * Read, `update`, write with no await in between, so a play/log write that
   * landed after the caller listed the records is neither lost nor
   * overwritten: only `spots` / `lastDevice` change. `update` returns null to
   * leave the record alone.
   * @param {string} contentId
   * @param {string} storagePath
   * @param {(current: {spots: Object, lastDevice: string|null}) => ({spots: Object, lastDevice?: string|null}|null)} update
   * @returns {Promise<boolean>} whether anything was written
   */
  async updateSpots(contentId, storagePath, update) {
    const data = this._readForWrite(storagePath, contentId);
    const record = data[contentId];
    if (!record) return false;
    const next = update({ spots: structuredClone(record.spots ?? {}), lastDevice: record.lastDevice ?? null });
    if (!next) return false;
    const written = { ...record, spots: next.spots };
    if (next.lastDevice !== undefined) written.lastDevice = next.lastDevice;
    this._writeFile(storagePath, { ...data, [contentId]: written });
    return true;
  }

  /**
   * Get all media progress entries for a storage path
   * @param {string} storagePath
   * @returns {Promise<MediaProgress[]>}
   */
  async listProgress(storagePath) {
    const data = this._readFile(storagePath);
    return Object.entries(data)
      .filter(([, stateData]) => isMapping(stateData))
      .map(([contentId, stateData]) => this._toDomainEntity(contentId, stateData));
  }

  /**
   * Clear all media progress entries for a storage path
   * @param {string} storagePath
   * @returns {Promise<void>}
   */
  async clearProgress(storagePath) {
    // _getBasePath returns a path with .yml appended (idempotent with saveYaml/loadYamlSafe).
    // deleteYaml unconditionally appends .yml, so we strip the extension here to avoid
    // silently no-op'ing on a non-existent .yml.yml target.
    const fullPath = this._getBasePath(storagePath);
    const basePath = fullPath.replace(/\.ya?ml$/, '');
    deleteYaml(basePath);
    this._readCache.delete(storagePath);
  }

  /**
   * Get all media progress entries from all library files for a source.
   * Used as fallback when the source is offline and we can't determine the specific library.
   * Scans all files in {basePath}/{source}/ directory (e.g., plex/14_fitness.yml, plex/24_church-series.yml)
   * @param {string} source - Source name (e.g., 'plex')
   * @returns {Promise<MediaProgress[]>}
   */
  async listSourceProgress(source) {
    const sourceDir = `${this.basePath}/${source}`;

    // A source kept in one file (talk.yml, scriptures.yml: no library folder) is that
    // file. Without this a talk series found no progress at all, so a list never
    // started at the talk last heard and a hand-off restarted it from the top.
    if (!dirExists(sourceDir)) {
      return this.listProgress(source);
    }

    // Get all YAML files in the source directory (e.g., 14_fitness, 24_church-series)
    const libraryFiles = listYamlFiles(sourceDir, { stripExtension: true });

    const allProgress = [];
    for (const libraryFile of libraryFiles) {
      if (CONFLICTED_COPY.test(libraryFile)) continue;
      const storagePath = `${source}/${libraryFile}`;
      const data = this._readFile(storagePath);

      for (const [contentId, stateData] of Object.entries(data)) {
        if (!isMapping(stateData)) continue;
        allProgress.push(this._toDomainEntity(contentId, stateData));
      }
    }

    return allProgress;
  }

  /**
   * Every progress record in every namespace, with the namespace it lives in.
   * Reads go through the parse cache, so repeated household-list reads
   * cost a stat per file once warm. Dropbox conflicted copies are skipped.
   * @returns {Promise<Array<{namespaceId: string, progress: MediaProgress}>>}
   */
  async listAllProgress() {
    if (!dirExists(this.basePath)) return [];
    const namespaces = [];
    for (const name of listYamlFiles(this.basePath, { stripExtension: true })) {
      if (!CONFLICTED_COPY.test(name)) namespaces.push(name);
    }
    for (const dir of listDirs(this.basePath)) {
      for (const name of listYamlFiles(`${this.basePath}/${dir}`, { stripExtension: true })) {
        if (!CONFLICTED_COPY.test(name)) namespaces.push(`${dir}/${name}`);
      }
    }
    const out = [];
    for (const namespaceId of namespaces) {
      const data = this._readFile(namespaceId);
      for (const [contentId, stateData] of Object.entries(data || {})) {
        if (!isMapping(stateData)) continue;
        out.push({ namespaceId, progress: this._toDomainEntity(contentId, stateData) });
      }
    }
    return out;
  }
}

export default YamlMediaProgressMemory;
