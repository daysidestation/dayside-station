/**
 * Intake Router (v1)
 * @module api/v1/routers/intake
 *
 * Thin Express router for /api/v1/intake: phones streaming to the playback
 * hub as a Bluetooth speaker. Each route runs one intake use case.
 *
 *   GET  /               → { ok, sessions }
 *   GET  /:id            → { ok, session }
 *   POST /:id/command    body { command } → { ok }
 *   POST /:id/move       body { screen } → { ok, screen, previous }
 *                        (a screen that refuses the load → 502)
 *   POST /:id/stop       → { ok, paused, screen }  (pause the phone, stop its screen)
 *   GET  /:id/stream     → the phone's audio, proxied from the hub (endless)
 *
 * Error mapping (by `err.name`; `4_api` may not import domain classes):
 *   - ValidationError                         → 400
 *   - EntityNotFoundError                     → 404
 *   - InfrastructureError INTAKE_TIMEOUT       → 504
 *   - InfrastructureError INTAKE_UNKNOWN_SOURCE → 404
 *   - InfrastructureError INTAKE_NO_AUDIO      → 503
 *   - InfrastructureError (other)             → 502
 *   - unhandled                               → 500
 */

import { Router } from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

const ID_PATTERN = /^[a-z0-9-]+$/;

const INFRA_STATUS = {
  INTAKE_TIMEOUT: 504,
  INTAKE_UNKNOWN_SOURCE: 404,
  INTAKE_NO_AUDIO: 503,
};

/**
 * Map a thrown error to an HTTP status code.
 * @param {Error} err
 * @returns {number}
 */
export function statusForError(err) {
  if (err?.name === 'ValidationError') return 400;
  if (err?.name === 'EntityNotFoundError') return 404;
  if (err?.name === 'InfrastructureError') return INFRA_STATUS[err?.code] ?? 502;
  return 500;
}

/**
 * Create the intake Express router.
 *
 * @param {Object} deps
 * @param {Object} deps.operations - { listIntakeSessions, getIntakeSession, sendIntakeCommand, openIntakeStream,
 *   moveIntakeSession?, stopIntakeSession?, screenOf?(sourceId) } — move/stop answer 503 when absent
 * @param {Object} [deps.logger]
 * @returns {import('express').Router}
 */
export function createIntakeRouter({ operations, logger = console } = {}) {
  if (!operations) {
    throw new Error('createIntakeRouter: operations required');
  }

  const router = Router();

  router.param('id', (req, res, next, id) => {
    if (typeof id === 'string' && ID_PATTERN.test(id)) return next();
    res.status(400).json({ ok: false, error: `invalid intake id: ${id}`, code: 'INVALID_ID' });
  });

  // -- GET / ---------------------------------------------------------------
  router.get('/', asyncHandler(async (_req, res) => {
    const sessions = operations.listIntakeSessions.execute();
    res.json({ ok: true, sessions });
  }));

  // -- GET /:id -------------------------------------------------------------
  router.get('/:id', asyncHandler(async (req, res) => {
    const session = operations.getIntakeSession.execute(req.params.id);
    const screen = operations.screenOf?.(req.params.id) ?? null;
    res.json({ ok: true, session: { ...session, screen } });
  }));

  // -- POST /:id/command ----------------------------------------------------
  router.post('/:id/command', asyncHandler(async (req, res) => {
    await operations.sendIntakeCommand.execute(req.params.id, req.body?.command);
    res.json({ ok: true });
  }));

  const unavailable = (res) => res.status(503).json({
    ok: false, error: 'intake screens are not configured', code: 'INTAKE_NO_SCREENS',
  });

  // -- POST /:id/move -------------------------------------------------------
  router.post('/:id/move', asyncHandler(async (req, res) => {
    if (!operations.moveIntakeSession) return unavailable(res);
    const result = await operations.moveIntakeSession.execute(req.params.id, req.body?.screen);
    if (!result.ok) {
      res.status(502).json({ ok: false, screen: result.screen, error: result.error, code: 'INTAKE_SCREEN_LOAD_FAILED' });
      return;
    }
    res.json({ ok: true, screen: result.screen, previous: result.previous });
  }));

  // -- POST /:id/stop -------------------------------------------------------
  router.post('/:id/stop', asyncHandler(async (req, res) => {
    if (!operations.stopIntakeSession) return unavailable(res);
    const result = await operations.stopIntakeSession.execute(req.params.id);
    res.json({ ok: true, paused: result.paused, screen: result.screen });
  }));

  // -- GET /:id/stream ------------------------------------------------------
  // The hub's stream never ends on its own. A client that goes away aborts
  // the signal (which ends the hub request); an upstream failure after the
  // headers ends this response. Neither may surface as an unhandled 'error'.
  router.get('/:id/stream', asyncHandler(async (req, res) => {
    const sourceId = req.params.id;
    const controller = new AbortController();
    const abort = () => { if (!controller.signal.aborted) controller.abort(); };
    // `res` 'close' fires when the response finishes or the connection drops.
    // `req` 'close' only counts when the socket itself is gone: since Node 16
    // it also fires once the request body has been consumed, which must not
    // end a live response.
    res.on('close', abort);
    req.on('close', () => { if (req.socket?.destroyed) abort(); });

    const { stream, contentType } = await operations.openIntakeStream.execute(sourceId, {
      signal: controller.signal,
    });

    if (controller.signal.aborted || res.destroyed) {
      stream.on('error', () => {});
      stream.destroy();
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', contentType || 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    // Piped by hand: `4_api` may not import node:stream (audit
    // api-no-node-infrastructure). Every exit runs `finish` once; the
    // upstream always has an 'error' listener, so a hub reset mid-stream
    // ends this response instead of crashing the process.
    let ended = false;
    const finish = (reason) => {
      if (ended) return;
      ended = true;
      abort();
      stream.unpipe?.(res);
      if (!stream.destroyed) stream.destroy();
      logger.debug?.('intake.stream.ended', { sourceId, reason });
    };
    stream.on('error', (err) => {
      finish(err?.message || err?.code || String(err));
      if (!res.destroyed) res.destroy();
    });
    res.on('error', (err) => finish(err?.message || 'response-error'));
    // A clean upstream end reaches here too, once pipe() has ended `res`.
    res.on('close', () => finish(res.writableFinished ? 'upstream-ended' : 'client-closed'));
    stream.pipe(res);
  }));

  // Error handler (must be mounted last).
  router.use((err, req, res, _next) => {
    const status = statusForError(err);
    const detail = {
      method: req.method,
      path: req.path,
      message: err?.message,
      code: err?.code,
      status,
    };
    if (status >= 500) logger.error?.('intake.api.error', { ...detail, stack: err?.stack });
    else logger.warn?.('intake.api.error', detail);

    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.status(status).json({
      ok: false,
      error: err?.message ?? 'unknown error',
      code: err?.code ?? null,
    });
  });

  return router;
}

export default createIntakeRouter;
