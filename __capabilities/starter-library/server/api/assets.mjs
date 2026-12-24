import express from 'express';
import { streamMediaResourceWithRanges } from '#system/http/streamFile.mjs';
import { markAddressHandoff } from '#system/http/terminalHttpMount.mjs';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { splatPath } from '#api/utils/wildcard.mjs';

const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "sandbox; default-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Access-Control-Allow-Origin': '*',
};

export function serveStarterAsset(req, res, resource) {
  res.set(headers);
  if (resource) {
    try {
      return streamMediaResourceWithRanges(req, res, resource, headers);
    } catch (error) {
      if (res.headersSent) throw error;
      // A consolidated gate may close, or storage may disappear, before open.
    }
  }
  return res.status(404).json({ code: 'starter_asset_unavailable' });
}

/** A station without a library: the list is empty, and no item or file exists. */
export function createEmptyStarterLibraryRouter() {
  const router = express.Router();
  router.get('/items', (_req, res) => { res.set('Cache-Control', 'no-store').json({ items: [] }); });
  return router;
}

export function createStarterAssetsRouter({ library }) {
  const router = express.Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.get('/items', asyncHandler(async (req, res) => {
    const kind = typeof req.query.kind === 'string' ? req.query.kind : undefined;
    return res.json({ items: await library.listInstalledItems(kind) });
  }));
  router.get('/items/*splat', asyncHandler(async (req, res) => {
    const item = await library.resolveItem(splatPath(req));
    return item ? res.json(item) : res.status(404).json({ code: 'starter_item_unavailable' });
  }));
  router.get('/books/:digest/*splat', asyncHandler(async (req, res) => {
    const manifest = await library.readBookManifest(splatPath(req), req.params.digest);
    return manifest ? res.json(manifest) : res.status(404).json({ code: 'starter_book_unavailable' });
  }));
  router.get('/assets/:assetId{/:digest}', asyncHandler(async (req, res) =>
    serveStarterAsset(req, res, await library.readAsset(req.params.assetId, req.params.digest))));
  return router;
}

/** Deprecated paths that previously named a native item through a file interface. */
export function createStarterAssetAliasesRouter({ routes, readAlias }) {
  const router = express.Router();
  for (const [pattern, role] of routes) router.get(pattern, asyncHandler(async (req, res, next) => {
    const id = splatPath(req);
    if (!id.startsWith('starter:')) return next();
    return serveStarterAsset(req, res, await readAlias(id, role));
  }));
  return markAddressHandoff(router);
}
