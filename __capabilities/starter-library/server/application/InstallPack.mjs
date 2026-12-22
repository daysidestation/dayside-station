import { isId, packKey, resolvePackClosure } from '../domain/StarterCatalog.mjs';
import { validateBookPack } from './BookManifest.mjs';

const deny = code => Object.assign(new Error('Starter Library installation declined'), { code });
const publicReasons = new Set([
  'authority_required', 'catalog_unavailable', 'pack_unavailable', 'reader_incompatible', 'policy_unavailable',
  'withdrawn', 'dependency_conflict', 'version_conflict', 'insufficient_space', 'artifact_source_unconfigured',
  'download_unavailable', 'download_interrupted', 'length_mismatch', 'hash_mismatch', 'unsafe_path',
  'index_invalid', 'install_busy', 'content_missing', 'rollback_unavailable', 'invalid_selection', 'publication_uncertain',
  'pack_review_changed', 'pack_disabled', 'catalog_trust_unconfigured', 'invalid_catalog_signature', 'invalid_catalog', 'noncanonical_catalog',
  'invalid_book_manifest',
]);
const reasonFor = error => error?.code === 'ENOSPC' || error?.code === 'EDQUOT' ? 'insufficient_space'
  : publicReasons.has(error?.code) ? error.code : 'install_unavailable';
const unauthorized = async () => false;
const packIds = (packId, version) => isId(packId) && isId(version);
const assetsIn = pack => pack.items.flatMap(item => item.assets);
const enabledIndexVersion = (index, packId) => index.disabled.has(packId) ? null : index.active.get(packId)?.version ?? null;

export function createPackInstaller({
  store, openRelease, checkCurrentAsset, withCurrentPolicy, fetchArtifact, freeBytes, supportsReader, digestPack,
  authorize: defaultAuthorize = unauthorized, readPackState, onChange = () => {},
}) {
  const progress = new Map();

  async function openPlan(packId, version, options) {
    if (!packIds(packId, version)) throw deny('invalid_selection');
    const { library, release } = await openRelease(options.pinnedRelease);
    const packs = resolvePackClosure(library.readPinnedCatalog(), [{ packId, version }]);
    const entries = packs.map(pack => ({
      pack, key: packKey(pack.id, pack.version), manifest: digestPack(pack),
    }));
    checkPlan({ library, entries });
    const bytes = packs.reduce((sum, pack) => sum + pack.bytes, 0);
    if (!Number.isSafeInteger(bytes)) throw deny('invalid_catalog');
    return { library, release, packs, entries, bytes };
  }

  function checkAsset(library, asset) {
    const { allowed, reason } = checkCurrentAsset(asset.id, asset.sha256, library);
    if (!allowed) throw deny(['withdrawn', 'policy_unavailable'].includes(reason) ? reason : 'pack_unavailable');
  }

  function checkPlan({ library, entries }) {
    for (const { pack } of entries) {
      if (pack.items.some(item => !supportsReader(item.reader, item.readerVersion))) throw deny('reader_incompatible');
      for (const asset of assetsIn(pack)) checkAsset(library, asset);
    }
  }

  function checkVersions(index, plan, reenable) {
    const disabledDependency = plan.packs.find(pack => index.disabled.has(pack.id) && pack.id !== reenable);
    if (disabledDependency) throw Object.assign(deny('pack_disabled'), { packId: disabledDependency.id });
    for (const { key, manifest } of plan.entries) {
      const installed = index.versions.get(key);
      if (installed && installed.manifest !== manifest) throw deny('version_conflict');
    }
    const active = new Map(index.active);
    for (const { pack } of plan.entries) {
      active.set(pack.id, { version: pack.version, requires: pack.requires });
    }
    for (const ref of active.values()) {
      for (const dep of ref.requires) {
        if (active.get(dep.packId)?.version !== dep.version) throw deny('dependency_conflict');
      }
    }
    return active;
  }

  async function inspectCache(index, plan) {
    const stagedPacks = [];
    const verified = [];
    let bytes = 0;
    for (const { pack, key } of plan.entries) {
      const previous = index.versions.get(key);
      if (previous) {
        try {
          verified.push(await store.verifyPack(previous, pack, validateBookPack));
          continue;
        } catch (error) {
          if (!['content_missing', 'hash_mismatch', 'length_mismatch'].includes(error.code)) throw error;
        }
      }
      stagedPacks.push(pack);
      bytes += pack.bytes;
    }
    return { stagedPacks, verified, bytes };
  }

  function nextIndex(index, plan, generation, staged = new Set(), reenable) {
    const next = {
      versions: new Map(index.versions), active: new Map(index.active), previous: new Map(index.previous),
      disabled: new Set(index.disabled),
    };
    if (reenable) next.disabled.delete(reenable);
    for (const { pack, key, manifest } of plan.entries) {
      const old = next.active.get(pack.id);
      const ref = staged.has(key)
        ? { packId: pack.id, version: pack.version, requires: pack.requires, manifest, generation }
        : next.versions.get(key);
      if (old && old.version !== ref.version) next.previous.set(pack.id, old);
      next.active.set(pack.id, ref);
      next.versions.set(key, ref);
    }
    return next;
  }

  async function requireAuthority(options) {
    const authorize = options.authorize ?? defaultAuthorize;
    try {
      if (await authorize()) return;
    } catch { /* A failed authority lookup is a denial. */ }
    throw deny('authority_required');
  }

  async function readAuthorizedPackState(packId, options) {
    await requireAuthority(options);
    if (!isId(packId)) throw deny('invalid_selection');
    try {
      return await readPackState(packId);
    } finally {
      await requireAuthority(options);
    }
  }

  // Index pointers drive transactions. Report availability from the installed reader.
  async function reportedActiveVersion(packId, options) {
    try {
      return (await readAuthorizedPackState(packId, options)).activeVersion ?? null;
    } catch (error) {
      if (error?.code === 'authority_required') throw error;
      return null;
    }
  }

  async function packResult(status, packId, version, options, reason) {
    let activeVersion = null;
    if (reason !== 'authority_required') {
      try {
        activeVersion = await reportedActiveVersion(packId, options);
      } catch (error) {
        reason = reasonFor(error);
      }
    }
    return { status, packId, version, activeVersion, ...(reason && { reason }) };
  }

  return Object.freeze({
    /** Read-only inventory for a selection already resolved from the verified catalog. */
    async readReviewState(packs, roots = []) {
      const index = store.readIndex();
      const entries = packs.map(pack => ({ pack, key: packKey(pack.id, pack.version), manifest: digestPack(pack) }));
      for (const { pack } of entries) {
        if (pack.items.some(item => !supportsReader(item.reader, item.readerVersion))) throw deny('reader_incompatible');
      }
      const entryFor = new Map(entries.map(entry => [entry.pack, entry]));
      let projected = index;
      // The installer publishes each reviewed root in order. A dependency
      // disabled by the owner can only be enabled by its own selected root.
      for (const root of roots) {
        const active = checkVersions(projected, { packs: root.packs, entries: root.packs.map(pack => entryFor.get(pack)) }, root.packId);
        const disabled = new Set(projected.disabled);
        disabled.delete(root.packId);
        projected = { ...projected, active, disabled };
      }
      const { stagedPacks } = await inspectCache(index, { entries });
      const staged = new Set(stagedPacks);
      const stageProofBytes = staged.size ? store.releaseProofBytes((await openRelease()).release) : 0;
      return {
        isCurrent() {
          try { return store.readIndex().identity === index.identity; }
          catch { return false; }
        },
        index: { active: index.active, disabled: index.disabled, stageProofBytes,
          reusable: new Set(entries.filter(({ pack }) => !staged.has(pack)).map(({ key }) => key)) },
        availableBytes: entries.length ? await freeBytes(store.mediaPath()) : null,
      };
    },

    async planPack(packId, version, options = {}) {
      try {
        await requireAuthority(options);
        const plan = await openPlan(packId, version, options);
        const index = store.readIndex();
        checkVersions(index, plan, packId);
        const { bytes: downloadBytes } = await inspectCache(index, plan);
        const activeVersion = await reportedActiveVersion(packId, options);
        checkPlan(plan);
        const selected = plan.packs.at(-1);
        return {
          status: 'planned', packId, version, activeVersion,
          bytes: plan.bytes, packBytes: selected.bytes,
          downloadBytes,
          dependencies: plan.packs.slice(0, -1).map(({ id, version, bytes }) => ({ packId: id, version, bytes })),
        };
      } catch (error) {
        return packResult('failed', packId, version, options, reasonFor(error));
      }
    },

    async packStatus(packId, options = {}) {
      try {
        const state = await readAuthorizedPackState(packId, options);
        return { packId, ...state, progress: progress.get(packId) ?? null };
      } catch (error) {
        return { packId, reason: reasonFor(error) };
      }
    },

    async disablePack(packId, options = {}) {
      try {
        await requireAuthority(options);
        if (!isId(packId)) throw deny('invalid_selection');
        return await store.transact(async (index, { publish }) => {
          await requireAuthority(options);
          if (index.disabled.has(packId)) return { disabled: true };
          if (!index.active.has(packId)) return { disabled: false };
          const disabled = new Set(index.disabled).add(packId);
          publish({ ...index, disabled });
          onChange();
          return { disabled: true };
        });
      } catch (error) {
        return { disabled: false, reason: reasonFor(error) };
      }
    },

    async installPack(packId, version, options = {}) {
      let installation;
      try {
        await requireAuthority(options);
        const plan = await openPlan(packId, version, options);
        const status = await store.transact(async (index, transaction) => {
          await requireAuthority(options);
          options.checkReviewedIndex?.(index);
          options.checkReview?.();
          checkPlan(plan);
          checkVersions(index, plan, packId);
          const { stagedPacks, verified, bytes } = await inspectCache(index, plan);
          options.checkReview?.();
          if (options.reviewedDownloadPacks && stagedPacks.some(pack =>
            !options.reviewedDownloadPacks.has(packKey(pack.id, pack.version)))) throw deny('pack_review_changed');
          if (!stagedPacks.length && enabledIndexVersion(index, packId) === version
            && plan.packs.every(pack => enabledIndexVersion(index, pack.id) === pack.version)) {
            await requireAuthority(options);
            return withCurrentPolicy(assertPolicy => {
              assertPolicy();
              options.checkReview?.();
              checkPlan(plan);
              for (const check of verified) check();
              return 'already_installed';
            });
          }
          installation = { version, status: 'installing', bytes, downloadedBytes: 0 };
          progress.set(packId, installation);
          let stage;
          try {
            if (stagedPacks.length) {
              if (!fetchArtifact) throw deny('artifact_source_unconfigured');
              const available = BigInt(await freeBytes(store.mediaPath()));
              const proofBytes = options.reviewedDownloadPacks ? store.releaseProofBytes(plan.release) : 0;
              if (available < BigInt(bytes) + BigInt(proofBytes)) throw deny('insufficient_space');
              stage = transaction.stage(plan.release);
              for (const pack of stagedPacks) {
                // Reserve this pack's signed bytes once per confirmation,
                // even when its stage later fails and is discarded.
                options.reviewedDownloadPacks?.delete(packKey(pack.id, pack.version));
                for (const asset of assetsIn(pack)) {
                  await requireAuthority(options);
                  checkAsset(plan.library, asset);
                  options.checkReview?.();
                  const response = await fetchArtifact(pack, asset);
                  try {
                    await stage.writeAsset(pack, asset, response, chunkBytes => { installation.downloadedBytes += chunkBytes; });
                  } finally {
                    if (!response.body.locked) {
                      try { await response.body.cancel(); } catch { /* keep the original transfer error */ }
                    }
                  }
                }
              }
              await stage.validate(stagedPacks, validateBookPack);
            }
            await requireAuthority(options);
            await withCurrentPolicy(async assertPolicy => {
              await requireAuthority(options);
              assertPolicy();
              options.checkReview?.();
              checkPlan(plan);
              for (const check of verified) check();
              stage?.seal();
              const stagedKeys = new Set(stagedPacks.map(pack => packKey(pack.id, pack.version)));
              transaction.publish(nextIndex(index, plan, stage?.generation, stagedKeys, packId));
              onChange();
            });
            installation.status = 'installed';
            return 'installed';
          } finally {
            // The next writer recovers any stage abandoned by a process crash.
            if (stage) {
              try { stage.discard(); } catch { /* leave recovery to the next writer */ }
            }
          }
        });
        return packResult(status, packId, version, options);
      } catch (error) {
        const reason = reasonFor(error);
        if (installation) Object.assign(installation, { status: 'failed', reason });
        return packResult('failed', packId, version, options, reason);
      }
    },

    async rollbackPack(packId, options = {}) {
      let version;
      try {
        await requireAuthority(options);
        if (!isId(packId)) throw deny('invalid_selection');
        await store.transact(async (index, { publish }) => {
          const previous = index.previous.get(packId);
          if (!previous) throw deny('rollback_unavailable');
          version = previous.version;
          const plan = await openPlan(packId, version, { pinnedRelease: store.readRelease(previous) });
          checkVersions(index, plan);
          const verified = [];
          for (const { pack, key } of plan.entries) {
            const cached = index.versions.get(key);
            if (!cached) throw deny('content_missing');
            verified.push(await store.verifyPack(cached, pack, validateBookPack));
          }
          await requireAuthority(options);
          await withCurrentPolicy(async assertPolicy => {
            await requireAuthority(options);
            assertPolicy();
            checkPlan(plan);
            for (const check of verified) check();
            publish(nextIndex(index, plan));
            onChange();
          });
        });
        return packResult('installed', packId, version, options);
      } catch (error) {
        return packResult('failed', packId, version ?? null, options, reasonFor(error));
      }
    },
  });
}
