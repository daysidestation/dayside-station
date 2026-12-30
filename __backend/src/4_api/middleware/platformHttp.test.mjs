import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import {
  createFrontendStaticRouter,
  frameAncestorsPolicy,
  setFrontendDocumentHeaders,
  conciergeContextFromRequest,
  crossOriginIsolationHeaders,
  skipWebSocketPaths,
} from './platformHttp.mjs';

describe('platform HTTP middleware', () => {
  it('sets the established cross-origin isolation headers', () => {
    const res = { setHeader: vi.fn() };
    const next = vi.fn();
    crossOriginIsolationHeaders({}, res, next);
    expect(res.setHeader.mock.calls).toEqual([
      ['Cross-Origin-Opener-Policy', 'same-origin'],
      ['Cross-Origin-Embedder-Policy', 'credentialless'],
    ]);
    expect(next).toHaveBeenCalledOnce();
  });

  it('preserves websocket bypass behavior', () => {
    const next = vi.fn();
    skipWebSocketPaths({ path: '/ws/device' }, {}, next);
    expect(next).toHaveBeenCalledWith('route');
  });

  it('preserves the concierge request context shape', () => {
    expect(conciergeContextFromRequest({
      satellite: { id: 'kitchen' },
      body: { conversation_id: 'thread-1' },
    })).toEqual({ satellite: { id: 'kitchen' }, conversationId: 'thread-1' });
  });

  describe('frame-ancestors: only the app (and listed origins) may frame its pages', () => {
    it('builds the policy from the allow-list, and none when switched off', () => {
      expect(frameAncestorsPolicy()).toBe("frame-ancestors 'self'");
      expect(frameAncestorsPolicy({ allowedOrigins: new Set(['https://partner.example']) })).toBe("frame-ancestors 'self' https://partner.example");
      expect(frameAncestorsPolicy({ enabled: false })).toBeNull();
    });

    it('sets it on frontend documents with the existing headers', () => {
      const headers = {};
      setFrontendDocumentHeaders({ setHeader: (k, v) => { headers[k] = v; } }, { frameAncestors: "frame-ancestors 'self'" });
      expect(headers).toEqual({
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Document-Policy': 'js-profiling',
        'Content-Security-Policy': "frame-ancestors 'self'",
      });
      const off = {};
      setFrontendDocumentHeaders({ setHeader: (k, v) => { off[k] = v; } }, { frameAncestors: null });
      expect(off['Content-Security-Policy']).toBeUndefined();
    });

    it.each([false, true])('serves exact Admin Access detail links ending in an asset extension (demo %s)', async demo => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), '.frontend-'));
      try {
        const frameAncestors = "frame-ancestors 'self'";
        const index = '<!doctype html><title>Station</title>';
        const pages = demo ? new Map([['/index.html', '<!doctype html><title>Demo</title>']]) : null;
        fs.writeFileSync(path.join(dir, 'index.html'), index);
        const assets = path.join(dir, 'admin/access/permission');
        fs.mkdirSync(assets, { recursive: true });
        const sourceMap = { version: 3, sources: [], mappings: '' };
        fs.writeFileSync(path.join(assets, 'existing.map'), JSON.stringify(sourceMap));
        const app = express();
        app.use(createFrontendStaticRouter({ frontendPath: dir, frameAncestors, pages }));
        const details = [
          '/admin/access/permission/nfc.tags.map',
          '/admin/access/permission/nfc.tags%2Emap',
          '/admin/access/permission/nfc.tags.read',
          '/admin/access/operation/tags%2Fone%252F~wide.map',
          '/admin/access/role/reading.map?edit=1',
        ];
        for (const url of details) {
          const res = await request(app).get(url).set('Accept', 'text/html');
          expect(res.status, url).toBe(200);
          expect(res.text).toBe(pages?.get('/index.html') ?? index);
          expect(res.headers['content-type']).toMatch(/^text\/html/);
          expect(res.headers['content-security-policy']).toBe(frameAncestors);
          expect(res.headers['cache-control']).toBe('no-cache, no-store, must-revalidate');
          expect(res.headers['document-policy']).toBe('js-profiling');
          const head = await request(app).head(url).set('Accept', 'text/html');
          expect(head.status, url).toBe(200);
          expect(head.headers['content-type']).toMatch(/^text\/html/);
          expect(head.headers['content-security-policy']).toBe(frameAncestors);
          expect(head.text).toBeUndefined();
        }
        const existing = await request(app).get('/admin/access/permission/existing.map').set('Accept', 'text/html');
        expect(existing.status).toBe(200);
        expect(existing.body).toEqual(sourceMap);
        expect(existing.headers['content-security-policy']).toBeUndefined();
        for (const url of ['/admin/access/permission/nfc.tags.map/chunk.map', '/admin/access/permissions/nfc.tags.map',
          '/admin/access/person/nfc.tags.map', '/admin/access/actions/nfc.tags.map', '/assets/gone.map',
          '/api/v1/admin/access/permission/nfc.tags.map', '/ws/admin/access/permission/nfc.tags.map']) {
          expect((await request(app).get(url).set('Accept', 'text/html')).status, url).toBe(404);
        }
        const detail = '/admin/access/permission/nfc.tags.map';
        expect((await request(app).post(detail).set('Accept', 'text/html')).status).toBe(404);
        expect((await request(app).get(detail).set('Accept', 'application/json')).status).toBe(404);
        expect((await request(app).get(detail).set('Sec-Fetch-Dest', 'script')).status).toBe(404);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it('the static router sends it for index.html and SPA routes, not for assets', async () => {
      // An installation may sit inside a dot-folder.
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), '.frontend-'));
      fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html>');
      fs.writeFileSync(path.join(dir, 'app.js'), '1');
      const app = express();
      app.use(createFrontendStaticRouter({ frontendPath: dir, frameAncestors: "frame-ancestors 'self'" }));
      for (const url of ['/', '/index.html', '/fitness', '/fitness/play/video/workouts/cycling/Hill%20Ride.mp4', '/share/https://example.org/file.pdf',
        '/library', '/library/history', '/library/item/files:a/song.mp3', '/library/item/files:a%20b/100%25.mp3', '/library/catalog/files/video/clip.mp4']) {
        const res = await request(app).get(url);
        expect(res.status, url).toBe(200);
        expect(res.headers['content-security-policy'], url).toBe("frame-ancestors 'self'");
      }
      expect((await request(app).get('/app.js')).headers['content-security-policy']).toBeUndefined();
      // A file that is not there stays missing; it never turns into the page.
      for (const url of ['/assets/gone.js', '/fitness/gone.png', '/library.js', '/library-gone/a.js', '/api/v1/library/a.mp3', '/ws/library/a.mp3']) expect((await request(app).get(url)).status, url).toBe(404);
      // A page from before an update still gets the files of its own build; the live build's come first.
      const previous = fs.mkdtempSync(path.join(os.tmpdir(), '.previous-'));
      fs.mkdirSync(path.join(dir, 'assets'));
      fs.writeFileSync(path.join(dir, 'assets', 'both.js'), 'live');
      fs.writeFileSync(path.join(previous, 'both.js'), 'old');
      fs.writeFileSync(path.join(previous, 'gone.js'), 'old');
      const kept = express();
      kept.use(createFrontendStaticRouter({ frontendPath: dir, previousAssetsPath: previous }));
      const old = await request(kept).get('/assets/gone.js');
      expect(old.status).toBe(200);
      expect(old.headers['content-type']).toMatch(/javascript/);
      expect((await request(kept).get('/assets/both.js')).text).toBe('live');
      expect((await request(kept).get('/assets/never.js')).status).toBe(404);
      expect((await request(kept).get('/gone.js')).status).toBe(404);
      fs.rmSync(previous, { recursive: true, force: true });
      // Every static HTML page, not only index.html (sim panel, arcade film, probes, labs).
      fs.writeFileSync(path.join(dir, 'sim-panel.html'), '<!doctype html>');
      fs.mkdirSync(path.join(dir, 'crt-lab'));
      fs.writeFileSync(path.join(dir, 'crt-lab', 'verify.HTM'), '<!doctype html>');
      for (const url of ['/sim-panel.html', '/crt-lab/verify.HTM']) {
        const res = await request(app).get(url);
        expect(res.status, url).toBe(200);
        expect(res.headers['content-security-policy'], url).toBe("frame-ancestors 'self'");
      }
      fs.rmSync(dir, { recursive: true, force: true });
    });
  });
});
