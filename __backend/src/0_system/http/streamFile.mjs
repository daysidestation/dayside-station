/**
 * Range-request aware file streaming helper.
 *
 * Handles the standard HTTP range-request dance (RFC 7233) for
 * audio/video seeking and sends the appropriate 206 / 200 response.
 *
 * @module infrastructure/http/streamFile
 */

import fs from 'node:fs';
import { fingerprint } from '../utils/canonicalJson.mjs';
import { isPrivateMediaPath } from '../utils/privateMediaPath.mjs';

const localFilePaths = new WeakMap();

/**
 * Create an opaque local-file resource.
 *
 * The absolute path stays inside the system layer. Adapters may return the
 * resource through an application port, while HTTP adapters retain access to
 * Express' native `sendFile` semantics through `sendLocalFileResource`.
 *
 * @param {string} filePath
 * @param {object} [options]
 * @param {string} [options.mimeType]
 * File existence is deliberately left to the eventual consumer. In particular,
 * Express `sendFile` must retain ownership of its original asynchronous error
 * and callback behavior if a file disappears between resolution and delivery.
 *
 * @returns {{size: number, mimeType: string, open: Function}}
 */
export function createLocalFileResource(filePath, { mimeType = 'application/octet-stream' } = {}) {
  const resource = Object.freeze({
    get size() { return fs.statSync(filePath).size; },
    mimeType,
    open(options) {
      return options === undefined
        ? fs.createReadStream(filePath)
        : fs.createReadStream(filePath, options);
    },
  });
  localFilePaths.set(resource, filePath);
  return resource;
}

/**
 * A local-file resource with its size and mtime read now (one stat), so
 * `streamMediaResourceWithRanges` emits ETag and Last-Modified for it and a
 * replaced file gets a new validator. Throws the stat error (ENOENT, EACCES).
 *
 * @param {string} filePath
 * @param {object} [options]
 * @param {string} [options.mimeType]
 * @returns {{size: number, mtimeMs: number, mimeType: string, open: Function}}
 */
export function statLocalFileResource(filePath, { mimeType = 'application/octet-stream' } = {}) {
  const { size, mtimeMs } = fs.statSync(filePath);
  const resource = Object.freeze({
    size,
    mtimeMs,
    mimeType,
    open(options) {
      return options === undefined
        ? fs.createReadStream(filePath)
        : fs.createReadStream(filePath, options);
    },
  });
  localFilePaths.set(resource, filePath);
  return resource;
}

// Pin a catalog selection to a particular regular file. Revalidate the
// descriptor used to stream each range so even a rename during the grant
// check cannot substitute another file. Omit validators for private reads.
export function pinnedMediaResource(filePath, { id, mimeType }) {
  const version = stat => fingerprint([id, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]);
  const unavailable = () => Object.assign(new Error('Media unavailable'), { code: 'media_unavailable' });
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || isPrivateMediaPath(filePath)) throw unavailable();
  const revision = version(stat);
  function checked(open) {
    let fd;
    try {
      if (isPrivateMediaPath(filePath)) throw unavailable();
      fd = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      const actual = fs.fstatSync(fd);
      if (!actual.isFile() || version(actual) !== revision) throw unavailable();
      if (open) {
        const stream = open(fd);
        fd = undefined; // The stream now owns the descriptor.
        return stream;
      }
    } catch {
      throw unavailable();
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  return Object.freeze({
    revision, size: stat.size, mimeType,
    assertAvailable: () => checked(),
    open: bounds => checked(fd => fs.createReadStream(filePath, { ...bounds, fd, autoClose: true })),
  });
}

/**
 * Send an opaque local-file resource with Express' exact `sendFile` behavior.
 *
 * This deliberately delegates range parsing, conditional requests, ETags,
 * Last-Modified, HEAD handling, and callback errors to Express rather than
 * approximating those wire semantics in application code.
 */
export function sendLocalFileResource(_req, res, resource, callback = undefined) {
  const filePath = localFilePaths.get(resource);
  if (!filePath) throw new TypeError('sendLocalFileResource requires an opaque local-file resource');
  if (isPrivateMediaPath(filePath)) {
    const error = Object.assign(new Error('File not found'), { status: 404 });
    if (callback) return callback(error);
    return res.status(404).end();
  }
  return callback === undefined ? res.sendFile(filePath) : res.sendFile(filePath, callback);
}

/**
 * Stream an opaque media resource to an Express response, honouring Range headers.
 *
 * @param {import('express').Request}  req          - Express request (reads `range` header)
 * @param {import('express').Response} res          - Express response
 * @param {{size: number, mimeType: string, open: Function}} resource
 *   Storage-agnostic resource. `open({ start, end })` returns a readable stream.
 * @param {Object}                     [extraHeaders={}] - Additional headers merged into every response
 */
export function streamMediaResourceWithRanges(req, res, resource, extraHeaders = {}) {
  if (!resource || !Number.isFinite(resource.size) || typeof resource.open !== 'function') {
    throw new TypeError('streamMediaResourceWithRanges requires an opaque media resource');
  }

  resource.assertAvailable?.();

  // An SVG opened directly (not through <img>) is a document that would run its
  // scripts same-origin. Sandbox it: no scripts, nothing loaded from elsewhere.
  // And name its charset, so no byte-order mark or XML declaration can pick another.
  let contentType = resource.mimeType;
  if (isSvgMimeType(resource.mimeType)) {
    extraHeaders = { ...extraHeaders, 'Content-Security-Policy': SVG_CSP };
    contentType = 'image/svg+xml; charset=utf-8';
  }

  // A resource that knows its mtime gets validators, and a matching conditional
  // request is answered 304 with no body. Without these, a revalidating cache
  // policy would re-download the whole file every time.
  if (Number.isFinite(resource.mtimeMs)) {
    const etag = mediaResourceEtag(resource);
    const lastModified = new Date(Math.floor(resource.mtimeMs / 1000) * 1000);
    extraHeaders = { ...extraHeaders, ETag: etag, 'Last-Modified': lastModified.toUTCString() };
    if (isNotModified(req, etag, lastModified)) {
      res.writeHead(304, extraHeaders);
      res.end();
      return;
    }
  }

  const range = req.headers.range;
  const bounds = range && parseSingleRange(range, resource.size);
  if (bounds === false) {
    res.writeHead(416, { ...extraHeaders, 'Content-Range': 'bytes */' + resource.size, 'Accept-Ranges': 'bytes' });
    res.end();
    return;
  }
  const responseHeaders = {
    ...extraHeaders, 'Accept-Ranges': 'bytes', 'Content-Type': contentType,
    'Content-Length': bounds ? bounds.end - bounds.start + 1 : resource.size,
    ...(bounds && { 'Content-Range': 'bytes ' + bounds.start + '-' + bounds.end + '/' + resource.size }),
  };
  // Open before committing response headers so a failed access check can answer 404.
  const sendBody = req.method !== 'HEAD' && !res.destroyed;
  const stream = sendBody ? (bounds ? resource.open(bounds) : resource.open()) : null;
  res.writeHead(bounds ? 206 : 200, responseHeaders);
  if (!stream) return res.end();
  res.once('close', () => stream.destroy());
  stream.once('error', error => res.destroy(error));
  return stream.pipe(res);
}

function parseSingleRange(header, size) {
  // Multiple ranges may be ignored by a server that sends only one range.
  if (!header.startsWith('bytes=') || header.includes(',')) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || size === 0) return false;
  const [, first, last] = match;
  if (!first) {
    const suffix = Number(last);
    return suffix > 0 ? { start: Math.max(0, size - suffix), end: size - 1 } : false;
  }
  const start = Number(first);
  const end = last ? Math.min(size - 1, Number(last)) : size - 1;
  return start < size && end >= start ? { start, end } : false;
}

/** CSP for every streamed SVG (generated sheet music posters among them). */
export const SVG_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";

function isSvgMimeType(mimeType) {
  return typeof mimeType === 'string' && mimeType.trim().toLowerCase().startsWith('image/svg+xml');
}

/** Weak ETag from size + mtime: changes whenever the file is replaced. */
function mediaResourceEtag(resource) {
  return `W/"${resource.size.toString(16)}-${Math.floor(resource.mtimeMs).toString(16)}"`;
}

/** RFC 7232: If-None-Match wins; If-Modified-Since only when it is absent. */
function isNotModified(req, etag, lastModified) {
  const ifNoneMatch = req.headers['if-none-match'];
  if (ifNoneMatch) {
    return ifNoneMatch.split(',').map((tag) => tag.trim()).some((tag) => tag === '*' || tag === etag);
  }
  const ifModifiedSince = Date.parse(req.headers['if-modified-since'] || '');
  return Number.isFinite(ifModifiedSince) && lastModified.getTime() <= ifModifiedSince;
}

/**
 * Legacy path-based entry point retained for existing API slices. New code
 * should resolve storage behind an application port and call
 * `streamMediaResourceWithRanges` with an opaque resource instead.
 */
export function streamFileWithRanges(req, res, filePath, contentType, extraHeaders = {}) {
  const stat = fs.statSync(filePath);
  return streamMediaResourceWithRanges(req, res, {
    size: stat.size,
    mimeType: contentType,
    open(options) {
      return options === undefined
        ? fs.createReadStream(filePath)
        : fs.createReadStream(filePath, options);
    },
  }, extraHeaders);
}
