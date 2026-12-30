import express from 'express';
import { sendInternalError } from '#api/utils/internalError.mjs';

const STATIC_ASSET_EXTENSION = /\.(js|mjs|cjs|css|map|json|png|jpe?g|gif|svg|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp[34]|m4a|ogg|oga|wav|webm|mov|pdf|wasm|txt|zip)$/i;
// Pages whose address ends in the content they show, which may be a file name.
const CONTENT_PAGE = /^\/(?:fitness\/play|library)\//;
const ACCESS_DETAIL = /^\/admin\/access\/(?:permission|operation|role)\/[^/]+$/;

// An identifier can end in a file extension, for example nfc.tags.map.
// Static files have already had priority. Only serve documents for these routes.
function isAccessDetailPage(req) {
  if (!/^(GET|HEAD)$/.test(req.method) || !ACCESS_DETAIL.test(req.path)) return false;
  const destination = req.get('Sec-Fetch-Dest');
  return (!destination || ['document', 'iframe', 'frame'].includes(destination)) && Boolean(req.accepts('html'));
}

export function crossOriginIsolationHeaders(_req, res, next) {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  next();
}

export function skipWebSocketPaths(req, _res, next) {
  return req.path.startsWith('/ws') ? next('route') : next();
}

export function createMissingConfigRouter() {
  const router = express.Router();
  router.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/ws/')) return next();
    return sendInternalError(res, { error: 'Application not configured. Ensure system.yml exists.' });
  });
  return router;
}

/**
 * `Content-Security-Policy: frame-ancestors` for the app's pages: only the app
 * itself (and `http.allowed_origins`) may frame them, so another site cannot
 * put the household's screens in a frame and click through them.
 * __docs/reference/core/network-exposure.md (Cross-site requests).
 * @param {object} [options]
 * @param {boolean} [options.enabled=true] - `http.frame_ancestors: false` turns it off
 * @param {Iterable<string>} [options.allowedOrigins] - normalized origins
 * @returns {string|null}
 */
export function frameAncestorsPolicy({ enabled = true, allowedOrigins = [] } = {}) {
  if (enabled === false) return null;
  return ["frame-ancestors 'self'", ...allowedOrigins].join(' ');
}

/** Headers for the SPA's HTML document (index.html and every SPA route). */
export function setFrontendDocumentHeaders(res, { frameAncestors = null } = {}) {
  // index.html must never be cached so location.reload() gets fresh script tags
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  // window.Profiler (JS Self-Profiling API) for on-device renderer profiling
  res.setHeader('Document-Policy', 'js-profiling');
  if (frameAncestors) res.setHeader('Content-Security-Policy', frameAncestors);
}

/**
 * @param {Map<string, string>} [options.pages] - The demo's own copy of every HTML page, by path
 *   (demoFence.mjs). Without it, pages are sent as the files they are.
 * @param {string|null} [options.previousAssetsPath] - `/assets` files of earlier builds. A page keeps the build
 *   it loaded, and asks for that build's files when it opens something new (the deploy script keeps them).
 */
export function createFrontendStaticRouter({ frontendPath, frameAncestors = null, pages = null, previousAssetsPath = null }) {
  if (!frontendPath) throw new Error('createFrontendStaticRouter requires frontendPath');
  const router = express.Router();
  const sendPage = (res, name) => {
    setFrontendDocumentHeaders(res, { frameAncestors });
    return res.type('html').send(pages.get(name));
  };
  if (pages) {
    router.use((req, res, next) => (/^(GET|HEAD)$/.test(req.method) && pages.has(req.path) ? sendPage(res, req.path) : next()));
  }
  // Hashed asset filenames are immutable; only the document gets these headers.
  router.use(express.static(frontendPath, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html')) setFrontendDocumentHeaders(res, { frameAncestors });
      // Every other static page (sim panel, arcade film, probes, labs) gets the
      // same framing rule; 'self' keeps the app's own frames of them working.
      else if (frameAncestors && /\.html?$/i.test(filePath)) res.setHeader('Content-Security-Policy', frameAncestors);
    },
  }));
  if (previousAssetsPath) router.use('/assets', express.static(previousAssetsPath, { index: false, redirect: false }));
  router.use((req, res, next) => {
    if (req.path.startsWith('/api/v1') || req.path.startsWith('/ws')) return next();
    const lastSegment = req.path.slice(req.path.lastIndexOf('/') + 1);
    if (/^\/share(?:\/|$)/.test(req.path)) res.set('Referrer-Policy', 'no-referrer');
    else if (!CONTENT_PAGE.test(req.path) && STATIC_ASSET_EXTENSION.test(lastSegment) && !isAccessDetailPage(req)) return next();
    if (pages) return sendPage(res, '/index.html');
    setFrontendDocumentHeaders(res, { frameAncestors });
    // With `root`, an installation inside a dot-folder still gets its pages.
    return res.sendFile('index.html', { root: frontendPath });
  });
  return router;
}

export function conciergeContextFromRequest(req) {
  return {
    satellite: req.satellite,
    conversationId: req.body?.conversation_id ?? req.body?.conversationId ?? null,
  };
}
