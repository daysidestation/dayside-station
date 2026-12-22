import { invalid, SetupProblem } from '../../../../shared/contracts/setupProblems.mjs';
import { fingerprint, isRecord } from '#system/utils/canonicalJson.mjs';
import { isId, packKey, resolvePackClosure } from '../domain/StarterCatalog.mjs';

function requireFields(value, allowed, field) {
  if (!isRecord(value) || Object.keys(value).some(key => !allowed.includes(key))) invalid(field);
}

const maxPacks = 100;
const unavailable = () => new SetupProblem(503, 'pack_catalog_unavailable', 'The local Starter Library catalog is unavailable.');
const changed = () => new SetupProblem(409, 'pack_review_changed', 'The pack review changed. Preview the selection again before installing.');
const space = () => new SetupProblem(507, 'insufficient_space', 'There is not enough space to stage the selected packs.');

function checkedIds(ids) {
  if (!Array.isArray(ids) || ids.length > maxPacks || !ids.every(isId) || new Set(ids).size !== ids.length) invalid('ids');
  return [...ids].sort();
}

function choices(catalog) {
  // Recommendations offer the first reviewed version for each ID.
  const versions = new Map();
  for (const pack of catalog.packs) if (!versions.has(pack.id)) versions.set(pack.id, pack);
  return versions;
}

function selection(catalog, ids, version) {
  if (!catalog.catalogVersion) throw unavailable();
  const byId = choices(catalog);
  const targets = ids.map(id => {
    const pack = version ? catalog.packs.find(pack => pack.id === id && pack.version === version) : byId.get(id);
    if (!pack) throw new SetupProblem(404, 'pack_unavailable', 'A selected pack is unavailable in this catalog.', 'ids');
    return { packId: id, version: pack.version };
  });
  try { return resolvePackClosure(catalog, targets); }
  catch (error) {
    if (error.code !== 'dependency_conflict') throw error;
    throw new SetupProblem(409, 'dependency_conflict', 'The selected packs require different versions of a dependency.');
  }
}

function activationState(index, packId) {
  return [index.active.get(packId)?.version ?? null, index.disabled.has(packId)];
}

function isInstalled(pack, index) {
  const pending = [{ packId: pack.id, version: pack.version }];
  const visited = new Set();
  while (pending.length) {
    const { packId, version } = pending.pop();
    const active = index.active.get(packId);
    if (index.disabled.has(packId) || active?.version !== version) return false;
    if (visited.has(packId)) continue;
    visited.add(packId);
    pending.push(...(active.requires ?? []));
  }
  return true;
}

function summarize(pack, installed, recommendations) {
  const { id: packId, version, category, bytes } = pack;
  return { packId, version, category, bytes, installed: isInstalled(pack, installed),
    reason: recommendations.get(packId)?.reason ?? null };
}

function stagingProofBytes(packs, closure, installed) {
  if (!installed.stageProofBytes) return 0;
  const byKey = new Map(closure.map(pack => [packKey(pack.id, pack.version), pack]));
  const considered = new Set();
  let bytes = 0;
  // Each independently installed root writes one proof when its closure adds
  // media. Dependencies staged for an earlier successful root are reused.
  for (const pack of packs) {
    const pending = [packKey(pack.packId, pack.version)];
    let stagesMedia = false;
    while (pending.length) {
      const key = pending.pop();
      if (considered.has(key)) continue;
      considered.add(key);
      if (!installed.reusable.has(key)) stagesMedia = true;
      for (const dep of byKey.get(key).requires) pending.push(packKey(dep.packId, dep.version));
    }
    if (stagesMedia) bytes += installed.stageProofBytes;
  }
  return bytes;
}

/** Review a verified local catalog against a snapshot of the locally verified pack index. */
export function reviewSelection(ids, catalog, installed, { recommendations = [], readCredits = () => [], version } = {}) {
  const selected = new Set(checkedIds(ids));
  const closure = selection(catalog, [...selected], version);
  const reasons = new Map(recommendations.map(item => [item.packId, item]));
  const packs = [];
  const requires = [];
  const credits = new Map();
  let downloadBytes = 0;
  for (const pack of closure) {
    const summary = { ...summarize(pack, installed, reasons),
      requires: pack.requires.map(({ packId, version }) => ({ packId, version })) };
    (selected.has(pack.id) ? packs : requires).push(summary);
    if (!installed.reusable.has(packKey(pack.id, pack.version))) downloadBytes += pack.bytes;
    for (const item of pack.items) for (const asset of item.assets) {
      for (const credit of readCredits(asset.id)) credits.set(credit.assetId, credit);
    }
  }
  const stagingBytes = downloadBytes + stagingProofBytes(packs, closure, installed);
  if (!Number.isSafeInteger(stagingBytes)) throw unavailable();
  return { revision: catalog.catalogVersion, packs, requires, downloadBytes, stagingBytes, credits: [...credits.values()] };
}

export function createPackReview({
  readCatalog, readCurrentCatalog, readPinnedCatalog, readState, readPackState, installPack, readCredits,
  readRecommendations = async () => [],
}) {
  // Retained physical pointers fence installs even when the installed reader
  // cannot serve them. Filter a separate view for everything the owner sees.
  async function servingView(local, ids) {
    const { index } = local;
    const active = new Map();
    for (const id of ids) {
      const ref = index.active.get(id);
      if (!ref || index.disabled.has(id) || !readPackState) continue;
      try {
        const state = await readPackState(id);
        if (state.activeVersion === ref.version) active.set(id, ref);
      } catch {
        // A retained edition with an unreadable proof is unavailable.
      }
    }
    if (local.isCurrent && !local.isCurrent()) throw changed();
    return { ...index, active };
  }

  async function prepare(ids, check, catalog, version) {
    const pinnedCatalog = readPinnedCatalog?.() ?? catalog;
    const checkCatalog = () => {
      // A refreshed policy replaces the eligible snapshot, including when it
      // changes credits while the signed packs stay eligible.
      if ((readCurrentCatalog && readCurrentCatalog() !== catalog)
        || (readPinnedCatalog && readPinnedCatalog() !== pinnedCatalog)) throw changed();
    };
    const closure = selection(catalog, ids, version);
    const selected = new Set(ids);
    const roots = closure.filter(pack => selected.has(pack.id)).map(({ id: packId, version }) => ({
      packId, version, packs: resolvePackClosure(catalog, [{ packId, version }]),
    }));
    let local;
    try { local = await readState(closure, roots); }
    catch (error) {
      if (error.code === 'reader_incompatible') {
        throw new SetupProblem(409, 'reader_incompatible', 'This station cannot read one or more selected packs.');
      }
      if (error.code === 'pack_disabled') {
        throw new SetupProblem(409, 'pack_disabled',
          `Required pack ${error.packId} is disabled. Select it explicitly and preview again.`, `ids.${error.packId}`);
      }
      if (error.code === 'dependency_conflict') {
        throw new SetupProblem(409, 'dependency_conflict', 'The selection conflicts with an active pack dependency.');
      }
      if (error.code === 'version_conflict') {
        throw new SetupProblem(409, 'version_conflict', 'An installed pack of the same version has a different signed manifest.');
      }
      throw new SetupProblem(503, 'pack_review_unavailable', 'The local pack index or available media space could not be checked.');
    }
    const { index, availableBytes } = local;
    const recommendations = await readRecommendations(check);
    const serving = await servingView(local, closure.map(pack => pack.id));
    const review = reviewSelection(ids, catalog, serving, { recommendations, readCredits, version });
    const downloadable = closure.filter(pack => !index.reusable.has(packKey(pack.id, pack.version)))
      .map(pack => packKey(pack.id, pack.version));
    const activation = new Map(closure.map(({ id }) => [id, activationState(index, id)]));
    const reviewId = review.revision + '.' + fingerprint({
      pinnedCatalog, eligibleCatalog: catalog, review, downloadable, activation: [...activation],
      serving: [...serving.active].map(([id, ref]) => [id, ref.version]),
    });
    checkCatalog();
    const activeVersion = id => serving.active.get(id)?.version ?? null;
    return {
      review: { ...review, reviewId, availableBytes: String(availableBytes),
        canInstall: BigInt(availableBytes) >= BigInt(review.stagingBytes) },
      downloadable, activeVersion, activation, roots, checkCatalog,
    };
  }

  const authorize = check => async () => {
    try { await check(); return true; }
    catch (error) {
      if ([401, 403].includes(error.status)) return false;
      throw error;
    }
  };

  async function confirmSelection(ids, reviewId, check, version) {
    if (!ids.length) invalid('ids');
    if (typeof reviewId !== 'string' || !/^\d+\.[a-f0-9]{64}$/.test(reviewId)) invalid('reviewId');
    const catalog = await readCatalog();
    if (!reviewId.startsWith(catalog.catalogVersion + '.')) throw changed();
    let current;
    try { current = await prepare(ids, check, catalog, version); }
    catch (error) {
      if (['pack_unavailable', 'pack_disabled', 'dependency_conflict', 'version_conflict'].includes(error.code)) throw changed();
      throw error;
    }
    const { review, downloadable, activation, roots, checkCatalog } = current;
    if (review.reviewId !== reviewId) throw changed();
    if (!review.canInstall) throw space();
    const results = [];
    const remainingDownloads = new Set(downloadable);
    for (const { packId, version, packs } of roots) {
      await check();
      const result = await installPack(packId, version, {
        authorize: authorize(check),
        reviewedDownloadPacks: remainingDownloads,
        checkReview: checkCatalog,
        checkReviewedIndex(index) {
          for (const { id } of packs) {
            const [expectedVersion, expectedDisabled] = activation.get(id);
            const [currentVersion, currentDisabled] = activationState(index, id);
            if (currentVersion !== expectedVersion || currentDisabled !== expectedDisabled) throw changed();
          }
        },
      });
      await check();
      results.push(result);
      if (result.status !== 'failed') {
        for (const { id, version } of packs) {
          activation.set(id, [version, false]);
          remainingDownloads.delete(packKey(id, version));
        }
      }
    }
    const failed = results.filter(item => item.status === 'failed').length;
    return { status: failed === 0 ? 'installed' : failed === results.length ? 'failed' : 'partial', results };
  }

  return {
    async browse(check) {
      await check();
      const catalog = await readCatalog();
      if (!catalog.catalogVersion || !catalog.packs.length) return { revision: catalog.catalogVersion || null, packs: [] };
      const recommendations = new Map((await readRecommendations(check)).map(item => [item.packId, item]));
      const local = await readState([]);
      const index = await servingView(local, local.index.active.keys());
      await check();
      if (readCurrentCatalog && readCurrentCatalog() !== catalog) throw changed();
      return { revision: catalog.catalogVersion || null,
        packs: [...choices(catalog).values()].map(pack => summarize(pack, index, recommendations)) };
    },

    async preview(input, check) {
      await check();
      requireFields(input, ['ids'], 'body');
      const ids = checkedIds(input.ids);
      if (!ids.length) return { status: 'declined' };
      const { review } = await prepare(ids, check, await readCatalog());
      await check();
      return review;
    },

    async confirm(input, check) {
      await check();
      requireFields(input, ['ids', 'reviewId'], 'body');
      return confirmSelection(checkedIds(input.ids), input.reviewId, check);
    },

    async previewPack(packId, version, check) {
      await check();
      if (!isId(packId) || !isId(version)) invalid('version');
      const { review, activeVersion } = await prepare([packId], check, await readCatalog(), version);
      await check();
      const packBytes = review.packs[0].bytes;
      const dependencies = review.requires.map(({ packId, version, bytes }) => ({ packId, version, bytes }));
      const bytes = dependencies.reduce((sum, dependency) => sum + dependency.bytes, packBytes);
      if (!Number.isSafeInteger(bytes)) throw unavailable();
      return { status: 'planned', packId, version, activeVersion: activeVersion(packId),
        bytes, packBytes, dependencies, ...review };
    },

    async confirmPack(packId, version, reviewId, check) {
      await check();
      if (!isId(packId) || !isId(version)) invalid('version');
      const { results } = await confirmSelection([packId], reviewId, check, version);
      return results[0];
    },
  };
}
