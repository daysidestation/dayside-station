import express from 'express';

const securityHeaders = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=()',
};

// Every refusal looks the same, so a caller learns nothing about a take.
const unavailable = res => res.set('Cache-Control', 'no-store').status(404).json({ code: 'recording_unavailable' });

function guarded(handler) {
  return async (req, res) => {
    try {
      const result = await handler(req, res);
      if (!res.headersSent) res.set('Cache-Control', 'no-store').json(result);
    } catch (error) {
      if (error.code === 'RECORDING_HANDBACK_INPUT_UNAVAILABLE') {
        res.set('Cache-Control', 'no-store').status(409).json({ code: 'recording_handback_input_unavailable', receivers: error.receivers });
      } else unavailable(res);
    }
  };
}

function closed(router) {
  router.use((_req, res) => unavailable(res));
  router.use((_error, _req, res, _next) => unavailable(res));
  return router;
}

/**
 * Operator actions. `authorizeOperator(req)` returns the signed-in operator
 * with `authenticated` and `admin`, or null. Nothing here is reachable
 * without the admin permission.
 */
export function createRecordingOperatorRouter({ runtime, authorizeOperator }) {
  if (typeof authorizeOperator !== 'function') throw new Error('Recording operator authorization required');
  const router = express.Router();
  router.use(async (req, res, next) => {
    try {
      res.locals.recordingScope = runtime.openOperatorScope(await authorizeOperator(req));
      next();
    } catch { unavailable(res); }
  });
  router.use(express.json({ limit: '12kb' }));

  const post = (route, operation) => router.post(route, guarded((req, res) => operation(res.locals.recordingScope, req.body, res)));
  router.get('/status', guarded((_req, res) => runtime.recordingHandbackStatus(res.locals.recordingScope)));
  router.get('/overview', guarded((_req, res) => runtime.readRecordingOverview(res.locals.recordingScope)));
  post('/presentation', runtime.reviewPresentation);
  post('/takes', async (scope, body, res) => {
    const grant = await runtime.beginTake(scope, body);
    res.status(201);
    return grant;
  });
  post('/acquire', async (scope, ref) => {
    const receipt = await runtime.acquireRecordingSources(scope, ref);
    const { state } = await runtime.armRecording(scope, ref, receipt);
    const { grantId, stoppedReceivers, blockedSources } = receipt;
    return { state, grantId, stoppedReceivers, blockedSources };
  });
  post('/display/bind', runtime.bindRecordingDisplay);
  post('/start', async (scope, body) => ({ state: (await runtime.startBoundRecording(scope, body)).state }));
  post('/renew', runtime.renewRecording);
  post('/end', runtime.endTake);
  post('/handback', runtime.handbackToHome);
  post('/generation', scope => runtime.advanceGeneration(scope));
  return closed(router);
}

/** Playback control for the one assigned controller. Its token does nothing else. */
export function createRecordingControlRouter({ runtime }) {
  const router = express.Router();
  router.post('/control', express.json({ limit: '1kb' }), guarded((req, res) => {
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.get('authorization') || '')?.[1];
    return token ? runtime.submitRecordingControl(token, req.body) : unavailable(res);
  }));
  return closed(router);
}

/** The page for one screen. Serve it alone on its own origin. */
export function createRecordingDisplayRouter({ runtime, instanceId, screenId, assets }) {
  const router = express.Router();
  router.use((_req, res, next) => { res.set(securityHeaders); next(); });
  router.get('/', (_req, res) => res.type('html').send(assets.page));
  router.get('/display.js', (_req, res) => res.type('js').send(assets.script));
  router.get('/display.css', (_req, res) => res.type('css').send(assets.style));

  const body = express.json({ limit: '1kb' });
  const channels = [
    ['attach', ['token'], ({ token }) => runtime.attachRecordingDisplay(token, { instanceId, screenId })],
    ...[['read', runtime.readRecordingDisplay], ['detach', runtime.detachRecordingDisplay]].map(([name, operation]) =>
      [name, ['sessionToken', 'generation', 'takeId'], ({ sessionToken, generation, takeId }) =>
        operation(sessionToken, { instanceId, screenId, generation, takeId })]),
  ];
  for (const [name, fields, operation] of channels) {
    router.post('/display/' + name, body, guarded((req, res) => {
      const origin = req.get('origin');
      const sameOrigin = [`http://${req.get('host')}`, `https://${req.get('host')}`].includes(origin);
      const exact = req.body && Object.keys(req.body).length === fields.length && fields.every(field => typeof req.body[field] === 'string');
      return sameOrigin && exact ? operation(req.body) : unavailable(res);
    }));
  }
  return closed(router);
}
