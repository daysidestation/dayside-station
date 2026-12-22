import { createServer } from 'node:http';
import express from 'express';
import { createOperatorRouter } from '#api/v1/routers/operator.mjs';
import { NodeLocalOperatorKey } from '#adapters/auth/NodeLocalOperatorKey.mjs';

const loopbacks = new Set(['127.0.0.1', '::1']);

export function configureLocalOperator({ env, syncedRoots, uid, logger }) {
  if (env.DAYSIDE_LOCAL_OPERATOR_ENABLED !== '1') return null;
  const invalid = () => new Error('The local operator needs an explicit numeric loopback origin and port');
  let origin;
  try { origin = new URL(env.DAYSIDE_OPERATOR_URL); }
  catch { throw invalid(); }
  const host = origin.hostname === '[::1]' ? '::1' : origin.hostname;
  const port = Number(origin.port);
  if (origin.protocol !== 'http:' || !loopbacks.has(host) || !port || origin.origin !== env.DAYSIDE_OPERATOR_URL) throw invalid();
  const credentials = new NodeLocalOperatorKey({ keyFile: env.DAYSIDE_OPERATOR_KEY_FILE, syncedRoots, uid });
  return {
    enrollment: { verifyOperator: credentials.verify, rotateOperator: credentials.rotate,
      verifyRecovery: proof => {
        if (!env.DAYSIDE_RECOVERY_KEY_FILE) return null;
        const recovery = new NodeLocalOperatorKey({ keyFile: env.DAYSIDE_RECOVERY_KEY_FILE, syncedRoots, uid });
        const key = recovery.verify(proof);
        return key && { recovery, key };
      },
      consumeRecovery: ({ recovery, key }) => recovery.rotate(key),
      notifyRecovery: event => logger.warn('access.operator.emergency_recovery', event),
    },
    listen: (authority, allowOperation) => listenForLocalOperator({ authority, allowOperation, host, port, logger }),
  };
}

export async function listenForLocalOperator({ authority, allowOperation, host, port, logger }) {
  if (!authority || !loopbacks.has(host) || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('Invalid local operator listener configuration');
  }
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const originHost = host === '::1' ? '[::1]' : host;
    const boundPort = req.socket.localPort;
    res.set('Cache-Control', 'no-store');
    if (req.socket.remoteAddress !== host || req.get('Host') !== `${originHost}:${boundPort}` || req.get('Origin') !== undefined
      || Object.keys(req.headers).some(header => header === 'forwarded' || header.startsWith('x-forwarded-'))) {
      return res.status(401).json({ code: 'unauthenticated' });
    }
    return next();
  });
  app.use(createOperatorRouter({ authority, allowOperation, extractProof: req => req.get('X-Dayside-Operator-Key') }));
  app.use((_req, res) => res.status(404).json({ code: 'not_found' }));
  app.use((error, _req, res, _next) => {
    if (error.status === 400 || error.status === 413) return res.status(error.status).json({ code: 'invalid_binding' });
    logger?.error?.('access.operator.request_failed');
    return res.status(503).json({ code: 'policy_adapter_unavailable' });
  });

  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 }, app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  server.on('error', () => logger?.error?.('access.operator.listener_failed'));
  return server;
}
