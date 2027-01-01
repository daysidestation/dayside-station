// __backend/src/1_adapters/persistence/yaml/YamlComposerSongStore.mjs
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import AdmZip from 'adm-zip';
import sax from 'sax';
import {
  deleteFile, deleteFileStrict, ensureDir, getLinkStatsIfPresent, listFiles, listYamlFiles, loadYaml,
  loadYamlForUpdate, readBinaryFromPath, readDirectory, readFile, saveYamlToPathAtomic,
  writeBinaryAtomic, writeBinaryExclusive,
} from '#system/utils/FileIO.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { shortId } from '#system/utils/id.mjs';

const ID_RE = /^[a-z0-9-]{1,64}$/;
const replacement = { durable: true, preserveMode: true };

function refused() {
  return new InfrastructureError('Cannot safely save this composition. Check the score, metadata and saved versions.', {
    code: 'COMPOSER_RECORD_UNAVAILABLE',
  });
}

// The editor accepts empty scores. Check only XML syntax and the container,
// without interpreting the contents or normalizing the stored bytes.
function checkScore(bytes) {
  try {
    const parser = sax.parser(true);
    let depth = 0;
    let roots = 0;
    parser.onopentag = tag => {
      if (depth++ === 0 && (++roots !== 1 || tag.name !== 'score-partwise')) throw refused();
    };
    parser.onclosetag = () => { depth -= 1; };
    parser.onerror = () => { throw refused(); };
    parser.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close();
    if (roots !== 1 || depth) throw refused();
  } catch {
    throw refused(); // parser diagnostics may contain the learner's work
  }
}

function scoreBytes(text) {
  if (typeof text !== 'string') throw refused();
  const bytes = Buffer.from(text);
  checkScore(bytes);
  return bytes;
}

function readMetadata(base, id) {
  const entries = ['.yml', '.yaml'].map(ext => getLinkStatsIfPresent(base + ext)).filter(Boolean);
  if (entries.length === 0) return null;
  if (entries.length !== 1 || !entries[0].isFile()) throw refused();
  try {
    const { file, value } = loadYamlForUpdate(base, row => isRecord(row) && row.id === id
      && Number.isSafeInteger(row.revision) && row.revision > 0);
    if (!file) throw refused();
    return { file, value };
  } catch {
    throw refused();
  }
}

function readScore(file) {
  const stat = getLinkStatsIfPresent(file);
  if (!stat?.isFile()) throw refused();
  const bytes = readBinaryFromPath(file);
  checkScore(bytes);
  return { bytes, mode: stat.mode & 0o777 };
}

function deletionPath(dir, id) {
  const file = path.join(dir, id + '.delete-pending.zip');
  if (getLinkStatsIfPresent(file)) throw refused();
  return file;
}

// The two live files cannot be unlinked together. Keep one private, durable
// copy of both originals until both unlinks are confirmed. A crash leaves
// standard ZIP entries with the original names, bytes and permission bits.
function deletePair(head, xml, pending) {
  const score = { file: xml, ...readScore(xml) };
  const metadata = {
    file: head.file, bytes: readBinaryFromPath(head.file),
    mode: getLinkStatsIfPresent(head.file).mode & 0o777,
  };
  const base = head.file.replace(/\.ya?ml$/, '');
  const alternate = base + (head.file.endsWith('.yaml') ? '.yml' : '.yaml');
  if (!isDeepStrictEqual(readMetadata(base, head.value.id), head)) throw refused();
  const entries = [metadata, score];
  const matches = ({ file, bytes, mode }) => {
    const stat = getLinkStatsIfPresent(file);
    return stat?.isFile() && (mode == null || (stat.mode & 0o777) === mode) && readBinaryFromPath(file).equals(bytes);
  };
  const archive = new AdmZip();
  for (const entry of entries) archive.addFile(path.basename(entry.file), entry.bytes, '', entry.mode);
  const recovery = { file: pending, bytes: archive.toBuffer(), mode: 0o600 };
  writeBinaryExclusive(pending, recovery.bytes, { durable: true, mode: recovery.mode });
  // Comparing large score bytes may overlap an external editor. Recheck
  // each live file immediately before removing it, metadata first.
  if (!matches(recovery) || !matches(score) || getLinkStatsIfPresent(alternate) || !matches(metadata)) throw refused();
  try {
    // Metadata is the listing. Remove it first and restore it last.
    deleteFileStrict(head.file, { durable: true });
    if (getLinkStatsIfPresent(head.file) || getLinkStatsIfPresent(alternate)
        || !matches(recovery) || !matches(score)) throw refused();
    deleteFileStrict(xml, { durable: true });
    if (getLinkStatsIfPresent(xml) || getLinkStatsIfPresent(head.file)
        || getLinkStatsIfPresent(alternate) || !matches(recovery)) throw refused();
    deleteFileStrict(pending, { durable: true });
  } catch (error) {
    // Never overwrite a newer file or publish a mismatched pair. If recovery
    // is blocked the ZIP stays in place and prevents another edit or delete.
    if (!getLinkStatsIfPresent(pending)) {
      writeBinaryExclusive(pending, recovery.bytes, { durable: true, mode: recovery.mode });
    }
    if (getLinkStatsIfPresent(alternate)
        || entries.some(entry => getLinkStatsIfPresent(entry.file) && !matches(entry))) throw error;
    for (const entry of [score, metadata]) {
      if (!getLinkStatsIfPresent(entry.file)) {
        writeBinaryExclusive(entry.file, entry.bytes, { mode: entry.mode, durable: true });
      }
      if (!matches({ file: entry.file, bytes: entry.bytes })) throw error;
    }
    // A restrictive umask may narrow the restored modes. Keep their
    // originals in the recovery ZIP until the operator verifies access.
    if (entries.every(matches) && matches(recovery)) deleteFileStrict(pending, { durable: true });
    throw error;
  }
}

function archiveScore(dir, revision, prior) {
  ensureDir(dir);
  if (!getLinkStatsIfPresent(dir)?.isDirectory()) throw refused();
  const versions = readDirectory(dir).filter(name => /^[1-9]\d*\.musicxml$/.test(name))
    .map(name => Number.parseInt(name, 10)).sort((a, b) => a - b);
  if (versions.some(number => number > revision)) throw refused();
  const target = path.join(dir, `${revision}.musicxml`);
  if (!getLinkStatsIfPresent(target)) {
    writeBinaryExclusive(target, prior.bytes, { durable: true, mode: prior.mode });
    versions.push(revision);
  }
  // A retry after an interrupted save may reuse only the exact prior bytes.
  if (!getLinkStatsIfPresent(target)?.isFile() || !readBinaryFromPath(target).equals(prior.bytes)) throw refused();
  return versions;
}

/**
 * ComposerSongStore — per-user Composer-mode composition persistence.
 *
 * Storage layout (mirrors UserVideoProgressStore / YamlPianoStudioDatastore):
 *   data/users/{userId}/apps/piano/composer/{id}.meta.yml   — title/tags/share/revision/timestamps (truth)
 *   data/users/{userId}/apps/piano/composer/{id}.musicxml    — score blob (raw file, not YAML)
 *   data/users/{userId}/apps/piano/composer/{id}.versions/   — prior musicxml revisions, ring-pruned to versions_keep
 *
 * `save()` is optimistic-concurrency guarded: a stale `revision` is rejected as
 * a conflict (current record returned) rather than silently overwritten.
 */
export class YamlComposerSongStore {
  #configService;
  #logger;
  constructor({ configService, logger = console }) {
    this.#configService = configService;
    this.#logger = logger;
  }

  isKnownUser(userId) {
    return typeof userId === 'string' && !userId.includes('/') && !userId.includes('..') && !!this.#configService.getUserProfile?.(userId);
  }
  #cfg() { return (this.#configService.getHouseholdAppConfig?.(null, 'piano') || {}).composer || {}; }
  #dir(userId) {
    if (!this.isKnownUser(userId)) return null;
    return path.join(this.#configService.getUserDir(userId), 'apps', 'piano', 'composer');
  }
  #metaPath(dir, id) { return path.join(dir, `${id}.meta`); }          // FileIO appends .yml
  #xmlPath(dir, id) { return path.join(dir, `${id}.musicxml`); }        // full filename via writeBinary/readFile
  #versionsDir(dir, id) { return path.join(dir, `${id}.versions`); }

  list(userId) {
    const dir = this.#dir(userId);
    if (!dir) return null;
    return listYamlFiles(dir)
      .filter(n => n.endsWith('.meta'))
      .map(n => loadYaml(path.join(dir, n)))
      .filter(Boolean)
      .map(m => ({ id: m.id, title: m.title, tags: m.tags || [], share: !!m.share, updatedAt: m.updatedAt, revision: m.revision }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  get(userId, id) {
    const dir = this.#dir(userId);
    if (!dir || !ID_RE.test(id)) return null;
    const meta = loadYaml(this.#metaPath(dir, id));
    if (!meta) return null;
    const musicxml = readFile(this.#xmlPath(dir, id));
    return { meta, musicxml };
  }

  create(userId, { title, musicxml, meta = {} } = {}) {
    const dir = this.#dir(userId);
    if (!dir) throw new Error('unknown user');
    ensureDir(dir);
    // shortId()'s charset is mixed-case; lowercase it so ids stay filesystem/URL
    // friendly and satisfy the same [a-z0-9-]+ shape validated by ID_RE.
    const id = shortId(12).toLowerCase();
    const now = new Date().toISOString();
    const record = { id, title: title || `Song ${id}`, tags: meta.tags || [], share: !!meta.share, revision: 1, createdAt: now, updatedAt: now };
    const base = this.#metaPath(dir, id);
    deletionPath(dir, id);
    if (readMetadata(base, id) || getLinkStatsIfPresent(this.#versionsDir(dir, id))) throw refused();
    writeBinaryExclusive(this.#xmlPath(dir, id), scoreBytes(musicxml), { durable: true });
    saveYamlToPathAtomic(base + '.yml', record, replacement);
    this.#logger.info?.('composer.song.created', { userId, id });
    return record;
  }

  save(userId, id, { musicxml, meta = {}, revision } = {}) {
    const dir = this.#dir(userId);
    if (!dir || !ID_RE.test(id)) return { conflict: true, current: null };
    const base = this.#metaPath(dir, id);
    deletionPath(dir, id);
    const head = readMetadata(base, id);
    if (!head) return { conflict: true, current: null };
    const cur = head.value;
    if (revision !== cur.revision) {
      this.#logger.info?.('composer.song.save-rejected', { userId, id, client: revision, server: cur.revision });
      return { conflict: true, current: cur };
    }
    if (!Number.isSafeInteger(revision + 1)) throw refused();
    const next = {
      ...cur, title: meta.title ?? cur.title, tags: meta.tags ?? cur.tags,
      share: meta.share ?? cur.share, revision: revision + 1, updatedAt: new Date().toISOString(),
    };
    const bytes = scoreBytes(musicxml);
    const file = this.#xmlPath(dir, id);
    const prior = readScore(file);
    const vdir = this.#versionsDir(dir, id);
    const rawKeep = Number(this.#cfg().versions_keep ?? 5);
    const keep = Number.isSafeInteger(rawKeep) && rawKeep >= 0 ? rawKeep : 5;
    const versions = archiveScore(vdir, revision, prior);

    // The version copy can take time. Refuse any intervening change before
    // replacing the score, including a second editor using the same revision.
    deletionPath(dir, id);
    if (!isDeepStrictEqual(readMetadata(base, id), head) || !readScore(file).bytes.equals(prior.bytes)) throw refused();
    try {
      writeBinaryAtomic(file, bytes, replacement);
      saveYamlToPathAtomic(head.file, next, replacement);
    } catch (error) {
      // Renaming and syncing are separate steps. Restore only when the old
      // metadata is still current and this writer's exact bytes are visible.
      // Otherwise retain both the score and verified archive for recovery.
      if (isDeepStrictEqual(readMetadata(base, id), head) && readScore(file).bytes.equals(bytes)) {
        writeBinaryAtomic(file, prior.bytes, replacement);
      }
      throw error;
    }
    // A failed save must never evict an older version, even with keep=0.
    for (const number of versions.slice(0, Math.max(0, versions.length - keep))) {
      const version = path.join(vdir, `${number}.musicxml`);
      if (!this.#deleteBlob(version)) this.#logger.warn?.('composer.song.prune-failed', { revision: number });
    }
    this.#logger.info?.('composer.song.saved', { userId, id, revision: next.revision });
    return { ok: true, revision: next.revision };
  }

  remove(userId, id) {
    const dir = this.#dir(userId);
    if (!dir || !ID_RE.test(id)) return false;
    try {
      const pending = deletionPath(dir, id);
      const head = readMetadata(this.#metaPath(dir, id), id);
      const xml = this.#xmlPath(dir, id);
      if (!head && !getLinkStatsIfPresent(xml)) return false;
      if (!head) throw refused();
      deletePair(head, xml, pending);
      return true;
    } catch {
      throw new InfrastructureError('Cannot safely delete this composition. Verify the score, metadata and any .delete-pending.zip before retrying.', {
        code: 'COMPOSER_DELETE_UNAVAILABLE',
      });
    }
  }

  // Delete a full-filename (non-.yml) blob such as an `.musicxml` file.
  // FileIO's `deleteYaml` appends .yml/.yaml to its argument, which is wrong
  // for a path that already carries its own extension — it would silently
  // no-op against "id.musicxml.yml" instead of removing "id.musicxml". Real
  // FileIO exports `deleteFile(filePath)` for exactly this (verified against
  // __backend/src/0_system/utils/FileIO.mjs) — always use it for blob deletes.
  #deleteBlob(filePath) {
    return deleteFile(filePath);
  }

  listVersions(userId, id) {
    const dir = this.#dir(userId);
    if (!dir || !ID_RE.test(id)) return [];
    return listFiles(this.#versionsDir(dir, id)).filter(n => n.endsWith('.musicxml'));
  }

  listShared() {
    const out = [];
    for (const u of this.#roster()) {
      const dir = this.#dir(u);
      if (!dir) continue;
      for (const n of listYamlFiles(dir).filter(x => x.endsWith('.meta'))) {
        const m = loadYaml(path.join(dir, n));
        if (m && m.share) out.push({ userId: u, id: m.id, title: m.title, tags: m.tags || [] });
      }
    }
    return out;
  }

  #roster() {
    const users = this.#configService.getHouseholdUsers?.(this.#configService.getDefaultHouseholdId?.());
    return Array.isArray(users) ? users : [];
  }
}

export default YamlComposerSongStore;
