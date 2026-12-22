import { createHash, randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  closeFileDescriptor, createReadStream, deleteFileStrict, dirExists, getAvailableBytes, getFileDescriptorStats, getLinkStats, getLinkStatsIfPresent,
  makeDirStrict, openFileReadOnlyNoFollow,
  openFileExclusive, readBinaryFromPath, readDirectory, removeEmptyDirectory, renameFile, resolveRealPathStrict,
  syncDirectory, syncFileDescriptor, writeBinaryAtomic, writeBinaryExclusive, writeToFileDescriptor,
} from '#system/utils/FileIO.mjs';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import { isAssetPath, isId, isSha256, packKey } from '../domain/StarterCatalog.mjs';

/** A station that ever installed a pack keeps this folder. */
export const hasStarterLibraryStore = dataRoot => dirExists(join(dataRoot, 'system', 'starter-library'));

const generationId = /^[a-f0-9]{32}$/;
const pointerTemporary = /^installed\.json\.(?:pending\.)?tmp-(?:[a-f0-9]{32}|[0-9]+-[0-9]+-[a-f0-9]{1,16})$/;
const detachedRecoveryCopy = /^installed\.json\.rollback-[a-f0-9]{32}$/;
const indexName = 'installed.json';
const pendingName = indexName + '.pending';
const identitiesName = 'media-identities';
const opaqueIdentity = stat => [stat.dev, stat.ino, stat.birthtimeNs].map(value => value.toString(16)).join('-');
const emptyIndex = () => ({ revision: 0, identity: null, active: new Map(), previous: new Map(), versions: new Map(), disabled: new Set() });
const sameFile = (left, right) => left.dev === right.dev && left.ino === right.ino
  && left.size === right.size && left.ctimeNs === right.ctimeNs && left.mtimeNs === right.mtimeNs
  && left.mode === right.mode && left.nlink === right.nlink;
const fail = code => Object.assign(new Error('Starter Library storage operation failed'), { code });

function checkedDirectory(path, { create, device, privateMode = true } = {}) {
  let stat = getLinkStatsIfPresent(path);
  if (!stat && create) {
    try {
      makeDirStrict(path, { mode: 0o700 });
      syncDirectory(dirname(path));
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    stat = getLinkStatsIfPresent(path);
  }
  if (!stat) return null;
  if (!stat.isDirectory() || (stat.mode & (privateMode ? 0o077 : 0o022))
    || (stat.uid !== 0 && stat.uid !== process.getuid?.())
    || (device !== undefined && stat.dev !== device)) throw fail('unsafe_path');
  return stat;
}

function checkedFile(path, device, privateMode = false) {
  const stat = getLinkStatsIfPresent(path);
  if (stat && (!stat.isFile() || stat.nlink !== 1 || (stat.mode & (privateMode ? 0o077 : 0o022))
    || (stat.uid !== 0 && stat.uid !== process.getuid?.()) || stat.dev !== device)) throw fail('unsafe_path');
  return stat;
}

function removePrivateFile(path, device) {
  try {
    if (!checkedFile(path, device, true)) return false;
  } catch (error) {
    // An unexpected entry in the private directory does not belong to this installer.
    if (error.code === 'unsafe_path') return false;
    throw error;
  }
  deleteFileStrict(path);
  return true;
}

function parseIndex(bytes) {
  const { schemaVersion, revision, versions, active, previous, disabled = [] } = JSON.parse(bytes);
  if (schemaVersion !== 1 || !Number.isSafeInteger(revision) || revision < 1
    || ![versions, active, previous, disabled].every(Array.isArray) || !disabled.every(isId)) throw fail('index_invalid');
  const indexed = emptyIndex();
  indexed.revision = revision;
  indexed.identity = createHash('sha256').update(bytes).digest('hex');
  indexed.disabled = new Set(disabled);
  for (const ref of versions) {
    if (!isId(ref?.packId) || !isId(ref.version) || typeof ref.generation !== 'string'
      || !generationId.test(ref.generation) || !isSha256(ref.manifest) || !Array.isArray(ref.requires)
      || ref.requires.some(dep => !isId(dep?.packId) || !isId(dep.version))) throw fail('index_invalid');
    const key = packKey(ref.packId, ref.version);
    if (indexed.versions.has(key)) throw fail('index_invalid');
    indexed.versions.set(key, ref);
  }
  for (const [raw, map] of [[active, indexed.active], [previous, indexed.previous]]) {
    for (const key of raw) {
      const ref = indexed.versions.get(key);
      if (!ref || map.has(ref.packId)) throw fail('index_invalid');
      map.set(ref.packId, ref);
    }
  }
  return indexed;
}

function releaseBytes(release) {
  return Buffer.from(JSON.stringify({
    catalogBytes: Buffer.from(release.catalogBytes).toString('base64'),
    signature: Buffer.from(release.signature).toString('base64'),
    review: release.review,
  }));
}

export class ManagedPackStore {
  #dataRoot;
  #mediaRoot;
  #verifiedAssets = new Map();
  #observedIdentities = new Set();
  #identityLookupPath;

  constructor({ dataRoot, mediaRoot }) {
    this.#dataRoot = dataRoot;
    this.#mediaRoot = mediaRoot;
    this.#identityLookupPath = resolve(dataRoot, 'system', 'starter-library', identitiesName);
  }

  #indexRoot(create) {
    const data = resolveRealPathStrict(this.#dataRoot);
    const system = join(data, 'system');
    const index = join(system, 'starter-library');
    const systemStat = checkedDirectory(system, { create, privateMode: false });
    const indexStat = systemStat && checkedDirectory(index, { create, device: systemStat.dev });
    return { index, indexStat };
  }

  #identityDirectory(create = false) {
    const { index, indexStat } = this.#indexRoot(create);
    const dir = join(index, identitiesName);
    const stat = indexStat && checkedDirectory(dir, { create, device: indexStat.dev });
    return stat ? { dir, device: stat.dev } : null;
  }

  #rememberMediaIdentity(stat) {
    const identity = opaqueIdentity(stat);
    this.#observedIdentities.add(identity);
    const { dir, device } = this.#identityDirectory(true);
    const marker = join(dir, identity);
    if (checkedFile(marker, device, true)) return;
    try {
      // A marker is immutable and empty. A concurrent writer of the same marker
      // has the same decision, and an interruption cannot leave a partial record.
      writeBinaryExclusive(marker, Buffer.alloc(0), { mode: 0o600, durable: true });
    } catch (error) {
      if (error.code !== 'EEXIST' || !checkedFile(marker, device, true)) throw error;
      syncDirectory(dir);
    }
  }

  hasPrivateMediaIdentity(stat) {
    const identity = opaqueIdentity(stat);
    if (this.#observedIdentities.has(identity)) return true;
    try {
      // A miss needs a single lookup. Validate the private ancestors of a hit.
      if (getLinkStatsIfPresent(join(this.#identityLookupPath, identity))) {
        const directory = this.#identityDirectory();
        if (directory && checkedFile(join(directory.dir, identity), directory.device, true)) return true;
      }
    } catch { /* A detached station root does not own the requested file. */ }
    return false;
  }

  /** Record the file identities of every retained version. */
  rememberRetainedMedia(openSignedCatalog, digestPack) {
    let index;
    try { index = this.readIndex(); }
    catch { return; }
    for (const ref of index.versions.values()) {
      try {
        const pack = openSignedCatalog(this.readRelease(ref)).packs.find(candidate =>
          candidate.id === ref.packId && candidate.version === ref.version);
        if (!pack || digestPack(pack) !== ref.manifest) continue;
        const { root, device } = this.#readGeneration(ref);
        const directory = this.#packDirectory(root, device, pack);
        for (const item of pack.items) {
          for (const asset of item.assets) {
            try {
              const path = this.#assetPath(directory, device, asset);
              const stat = getLinkStatsIfPresent(path, { bigint: true });
              if (stat?.isFile() && stat.dev === BigInt(device)) this.#rememberMediaIdentity(stat);
            } catch { /* Continue with the other known asset paths. */ }
          }
        }
      } catch { /* An unusable proof cannot name additional file identities. */ }
    }
  }

  #roots(create = false) {
    const { index, indexStat } = this.#indexRoot(create);
    const media = resolveRealPathStrict(this.#mediaRoot);
    const mediaStat = getLinkStatsIfPresent(media);
    const managed = join(media, '.daylight-starter');
    const managedStat = checkedDirectory(managed, { create, device: mediaStat.dev });
    const generations = join(managed, 'generations');
    const generationsStat = managedStat && checkedDirectory(generations, { create, device: mediaStat.dev });
    return { index, indexStat, managed, managedStat, generations, generationsStat, media, mediaStat };
  }

  #readPending({ index, indexStat }) {
    const file = join(index, pendingName);
    if (!indexStat || !checkedFile(file, indexStat.dev, true)) return null;
    let bytes;
    try { bytes = readBinaryFromPath(file); }
    catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      const { schemaVersion, revision, prior } = JSON.parse(bytes);
      if (schemaVersion !== 1 || !(prior === null || typeof prior === 'string')) throw fail('index_invalid');
      const priorBytes = prior === null ? null : Buffer.from(prior, 'base64');
      if (priorBytes && priorBytes.toString('base64') !== prior) throw fail('index_invalid');
      const priorIndex = priorBytes ? parseIndex(priorBytes) : emptyIndex();
      if (revision !== priorIndex.revision + 1) throw fail('index_invalid');
      return { file, priorBytes, priorIndex };
    } catch {
      throw fail('index_invalid');
    }
  }

  #readIndex(roots) {
    const { index, indexStat } = roots;
    if (!indexStat) return emptyIndex();
    // Earlier development builds could leave a prior copy without a commit record.
    // Keep the detached copy and hold the index because its outcome is ambiguous.
    if (readDirectory(index).some(name => detachedRecoveryCopy.test(name)
      && getLinkStatsIfPresent(join(index, name))?.isFile())) throw fail('publication_uncertain');
    const file = join(index, indexName);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const pending = this.#readPending(roots);
      if (pending) return pending.priorIndex;
      const entry = checkedFile(file, indexStat.dev, true);
      let bytes;
      try { if (entry) bytes = readBinaryFromPath(file); }
      catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      // A writer can announce or finish a transaction during a lock-free read.
      const announced = this.#readPending(roots);
      if (announced) return announced.priorIndex;
      const current = checkedFile(file, indexStat.dev, true);
      if (!entry && !current) return emptyIndex();
      if (!entry || !current || entry.ino !== current.ino || entry.ctimeMs !== current.ctimeMs) continue;
      try { return parseIndex(bytes); }
      catch { throw fail('index_invalid'); }
    }
    throw fail('install_busy');
  }

  readIndex() {
    return this.#readIndex(this.#roots());
  }

  // The compatibility decision needs the retained index even when a media mount is offline.
  hasRetainedPack(packId) {
    const { versions } = this.#readIndex(this.#indexRoot(false));
    return [...versions.values()].some(ref => ref.packId === packId);
  }

  availableBytes(path) { return getAvailableBytes(path); }

  releaseProofBytes(release) { return releaseBytes(release).byteLength; }

  mediaPath() {
    return this.#roots().media;
  }

  #verifyRoots(expected) {
    const actual = this.#roots();
    for (const key of ['index', 'managed', 'generations']) {
      if (actual[key] !== expected[key] || actual[key + 'Stat']?.dev !== expected[key + 'Stat'].dev
        || actual[key + 'Stat']?.ino !== expected[key + 'Stat'].ino) throw fail('unsafe_path');
    }
  }

  async transact(operation) {
    const roots = this.#roots(true);
    const lockFile = join(roots.index, 'install.lock');
    if (!checkedFile(lockFile, roots.indexStat.dev, true)) {
      try {
        writeBinaryExclusive(lockFile, Buffer.alloc(0), { mode: 0o600, durable: true });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    const lockIdentity = checkedFile(lockFile, roots.indexStat.dev, true)?.ino;
    const checkLock = () => {
      if (lockIdentity === undefined || checkedFile(lockFile, roots.indexStat.dev, true)?.ino !== lockIdentity) {
        throw fail('unsafe_path');
      }
    };
    let lock;
    for (let attempt = 0; !lock; attempt += 1) {
      this.#verifyRoots(roots);
      checkLock();
      try {
        lock = await acquireExclusiveFileLock(lockFile);
      } catch (error) {
        if (error.code !== 'FILE_LOCK_HELD') throw error;
        if (attempt === 240) throw fail('install_busy');
        await delay(25);
      }
    }
    let lost = false;
    lock.onLost(() => { lost = true; });
    const assertWriter = () => {
      if (lost) throw fail('install_busy');
      this.#verifyRoots(roots);
      checkLock();
    };

    try {
      assertWriter();
      try { this.#restorePending(roots, assertWriter); }
      catch { throw fail('publication_uncertain'); }
      const index = this.#readIndex(roots);
      this.#recover(roots, index);
      return await operation(index, {
        stage: release => {
          assertWriter();
          return this.#createStage(roots, assertWriter, release);
        },
        publish: next => this.#publishIndex(roots, assertWriter, index.revision + 1, next),
      });
    } finally {
      await lock.release();
    }
  }

  #finishPending({ index }, pendingFile) {
    deleteFileStrict(pendingFile);
    // The pointer was already synced. Should a power loss bring back the pending
    // entry before this cleanup sync completes, the prior pointer is still safe.
    try { syncDirectory(index); } catch { /* the synced pointer is unchanged */ }
  }

  #restorePending(roots, assertWriter) {
    const pending = this.#readPending(roots);
    if (!pending) return;
    assertWriter();
    const { index, indexStat } = roots;
    const file = join(index, indexName);
    const current = checkedFile(file, indexStat.dev, true) ? readBinaryFromPath(file) : null;
    if (pending.priorBytes && !current?.equals(pending.priorBytes)) {
      writeBinaryAtomic(file, pending.priorBytes, { durable: true, mode: 0o600, transactionId: randomUUID().replaceAll('-', '') });
    } else {
      if (!pending.priorBytes && current) deleteFileStrict(file);
      syncDirectory(index);
    }
    assertWriter();
    this.#finishPending(roots, pending.file);
  }

  #publishIndex(roots, assertWriter, revision, next) {
    assertWriter();
    const { index, indexStat } = roots;
    const file = join(index, indexName);
    const pending = join(index, pendingName);
    const transactionId = randomUUID().replaceAll('-', '');
    const staged = file + '.tmp-' + transactionId;
    if (getLinkStatsIfPresent(staged) || getLinkStatsIfPresent(pending)) throw fail('unsafe_path');
    const refs = map => [...map.values()].map(({ packId, version }) => packKey(packId, version));
    const bytes = Buffer.from(JSON.stringify({
      schemaVersion: 1, revision, versions: [...next.versions.values()],
      active: refs(next.active), previous: refs(next.previous), disabled: [...next.disabled],
    }));
    const prior = checkedFile(file, indexStat.dev, true) ? readBinaryFromPath(file).toString('base64') : null;
    const options = { durable: true, mode: 0o600 };

    try {
      writeBinaryExclusive(staged, bytes, options);
      writeBinaryAtomic(pending, Buffer.from(JSON.stringify({ schemaVersion: 1, revision, prior })), {
        ...options, transactionId,
      });
      assertWriter();
      renameFile(staged, file);
      syncDirectory(index);
      assertWriter();
      // Removing the durable pending entry confirms the already synced candidate.
      this.#finishPending(roots, pending);
    } catch (error) {
      try { this.#restorePending(roots, assertWriter); }
      catch { throw fail('publication_uncertain'); }
      throw error;
    } finally {
      try {
        assertWriter();
        removePrivateFile(staged, indexStat.dev);
      } catch { /* a subsequent writer recovers abandoned staged files */ }
    }
  }

  #removeStage(path, device) {
    if (!checkedDirectory(path, { device })) return;
    for (const name of readDirectory(path)) {
      const child = join(path, name);
      const stat = getLinkStatsIfPresent(child);
      if (stat?.isDirectory()) this.#removeStage(child, device);
      else if (stat) deleteFileStrict(child);
    }
    removeEmptyDirectory(path);
  }

  #recover(roots, index) {
    const temporary = readDirectory(roots.index).filter(name => pointerTemporary.test(name));
    let removed = false;
    for (const name of temporary) {
      if (removePrivateFile(join(roots.index, name), roots.indexStat.dev)) removed = true;
    }
    if (removed) syncDirectory(roots.index);

    const device = roots.mediaStat.dev;
    const retained = new Set([...index.versions.values()].map(ref => ref.generation));
    for (const name of readDirectory(roots.managed)) {
      if (name.startsWith('.stage-') && generationId.test(name.slice(7))) this.#removeStage(join(roots.managed, name), device);
    }
    for (const name of readDirectory(roots.generations)) {
      if (generationId.test(name) && !retained.has(name)) this.#removeStage(join(roots.generations, name), device);
    }
  }

  #assetPath(directory, device, asset, create = false) {
    if (!isAssetPath(asset.path)) throw fail('unsafe_path');
    const parts = asset.path.split('/');
    const basename = parts.pop();
    for (const segment of parts) {
      directory = join(directory, segment);
      if (!checkedDirectory(directory, { create, device })) throw fail('content_missing');
    }
    return join(directory, basename);
  }

  #packDirectory(root, device, { id, version }, create = false) {
    if (!isId(id) || !isId(version)) throw fail('unsafe_path');
    const pack = join(root, id);
    const directory = join(pack, version);
    if (!checkedDirectory(pack, { create, device }) || !checkedDirectory(directory, { create, device })) {
      throw fail('content_missing');
    }
    return directory;
  }

  #readGeneration(ref) {
    const { generations, generationsStat, mediaStat } = this.#roots();
    const root = join(generations, ref.generation);
    const device = mediaStat.dev;
    if (!generationId.test(ref.generation) || !generationsStat || !checkedDirectory(root, { device })) throw fail('content_missing');
    return { root, device };
  }

  readRelease(ref) {
    const { root, device } = this.#readGeneration(ref);
    const file = join(root, '.release.json');
    if (!checkedFile(file, device, true)) throw fail('content_missing');
    const { catalogBytes, signature, review } = JSON.parse(readBinaryFromPath(file));
    return { catalogBytes: Buffer.from(catalogBytes, 'base64'), signature: Buffer.from(signature, 'base64'), review };
  }

  async #verifyPackAssets(pack, device, locate, inspect) {
    const resources = new Map();
    for (const item of pack.items) {
      for (const asset of item.assets) {
        resources.set(asset.id, await this.#readVerifiedAsset(() => locate(asset), device, asset));
      }
    }
    await inspect?.(pack, resources);
    return () => { for (const resource of resources.values()) resource.assertAvailable(); };
  }

  async verifyPack(ref, pack, inspect) {
    const { device } = this.#readGeneration(ref);
    return this.#verifyPackAssets(pack, device, asset => {
      const { root } = this.#readGeneration(ref);
      return this.#assetPath(this.#packDirectory(root, device, pack), device, asset);
    }, inspect);
  }

  /** Return an opaque verified resource. File identity is checked again on open. */
  async readAsset(ref, pack, asset) {
    const { device } = this.#readGeneration(ref);
    return this.#readVerifiedAsset(() => {
      const { root } = this.#readGeneration(ref);
      return this.#assetPath(this.#packDirectory(root, device, pack), device, asset);
    }, device, asset);
  }

  async #readVerifiedAsset(locate, device, asset) {
    const path = locate();
    const stat = () => {
      if (!checkedFile(locate(), device)) throw fail('content_missing');
      return getLinkStats(path);
    };
    const identity = stat();
    if (identity.size !== BigInt(asset.bytes)) throw fail('length_mismatch');

    function open(options) {
      const fd = openFileReadOnlyNoFollow(path);
      try {
        if (!sameFile(getFileDescriptorStats(fd), identity) || !sameFile(stat(), identity)) throw fail('unsafe_path');
        return createReadStream(path, { ...options, fd });
      } catch (error) {
        closeFileDescriptor(fd);
        throw error;
      }
    }

    let cached = this.#verifiedAssets.get(path);
    if (!cached || cached.sha256 !== asset.sha256 || !sameFile(cached.identity, identity)) {
      const verify = async () => {
        const hash = createHash('sha256');
        let bytes = 0;
        for await (const chunk of open()) {
          bytes += chunk.length;
          if (bytes > asset.bytes) throw fail('length_mismatch');
          hash.update(chunk);
        }
        if (bytes !== asset.bytes) throw fail('length_mismatch');
        if (hash.digest('hex') !== asset.sha256) throw fail('hash_mismatch');
      };
      cached = { identity, sha256: asset.sha256, verification: verify() };
      this.#verifiedAssets.set(path, cached);
      if (this.#verifiedAssets.size > 2048) this.#verifiedAssets.delete(this.#verifiedAssets.keys().next().value);
    }
    try { await cached.verification; }
    catch (error) {
      if (error.code !== 'hash_mismatch' && this.#verifiedAssets.get(path) === cached) this.#verifiedAssets.delete(path);
      throw error;
    }
    const assertAvailable = () => {
      if (!sameFile(stat(), identity)) throw fail('unsafe_path');
    };
    assertAvailable();
    return Object.freeze({ size: asset.bytes, mimeType: asset.mime, open, assertAvailable });
  }

  #createStage(roots, assertWriter, release) {
    const generation = randomUUID().replaceAll('-', '');
    const stage = join(roots.managed, '.stage-' + generation);
    const device = roots.mediaStat.dev;
    makeDirStrict(stage, { mode: 0o700 });
    syncDirectory(roots.managed);
    const identity = checkedDirectory(stage, { device }).ino;
    const proof = join(stage, '.release.json');
    const expected = new Set([proof]);
    const directories = new Set([stage]);
    let sealed = false;
    let validated;
    const checkStage = () => {
      assertWriter();
      if (checkedDirectory(stage, { device })?.ino !== identity) throw fail('unsafe_path');
    };

    function inspectStructure() {
      for (const directory of directories) {
        if (!checkedDirectory(directory, { device })) throw fail('unsafe_path');
        for (const name of readDirectory(directory)) {
          const child = join(directory, name);
          if (!expected.has(child) && !directories.has(child)) throw fail('unsafe_path');
        }
      }
      if (!checkedFile(proof, device, true)) throw fail('content_missing');
    }

    return {
      generation,
      writeAsset: async (pack, asset, response, reportBytes) => {
        checkStage();
        const directory = this.#packDirectory(stage, device, pack, true);
        const file = this.#assetPath(directory, device, asset, true);
        if (getLinkStatsIfPresent(file)) throw fail('unsafe_path');
        for (let parent = dirname(file); parent !== stage; parent = dirname(parent)) directories.add(parent);
        expected.add(file);
        const fd = openFileExclusive(file, { mode: 0o600, createParents: false });
        const digest = createHash('sha256');
        const chunks = response.body[Symbol.asyncIterator]();
        let length = 0;
        try {
          for (;;) {
            let next;
            try { next = await chunks.next(); }
            catch { throw fail('download_interrupted'); }
            if (next.done) break;
            const chunk = next.value;
            length += chunk.byteLength;
            if (length > asset.bytes) throw fail('length_mismatch');
            writeToFileDescriptor(fd, chunk);
            digest.update(chunk);
            reportBytes(chunk.byteLength);
          }
          if (length !== asset.bytes) throw fail('length_mismatch');
          if (digest.digest('hex') !== asset.sha256) throw fail('hash_mismatch');
          syncFileDescriptor(fd);
          this.#rememberMediaIdentity(getFileDescriptorStats(fd));
        } finally {
          closeFileDescriptor(fd);
          try { await chunks.return?.(); } catch { /* retain the original validation failure */ }
        }
      },
      validate: async (packs, inspect) => {
        checkStage();
        writeBinaryAtomic(proof, releaseBytes(release), { mode: 0o600, durable: true });
        inspectStructure();
        const checks = [];
        for (const pack of packs) {
          checks.push(await this.#verifyPackAssets(pack, device, asset => {
            if (checkedDirectory(stage, { device })?.ino !== identity) throw fail('unsafe_path');
            return this.#assetPath(this.#packDirectory(stage, device, pack), device, asset);
          }, inspect));
        }
        validated = checks;
      },
      seal: () => {
        checkStage();
        if (!validated) throw fail('content_missing');
        inspectStructure();
        for (const check of validated) check();
        const target = join(roots.generations, generation);
        if (getLinkStatsIfPresent(target)) throw fail('unsafe_path');
        renameFile(stage, target, { durable: true });
        sealed = true;
      },
      discard: () => {
        if (sealed) return;
        checkStage();
        this.#removeStage(stage, device);
      },
    };
  }
}
