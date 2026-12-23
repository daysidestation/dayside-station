import { createServer } from 'node:http';
import express from 'express';

export const loopbacks = new Set(['127.0.0.1', '::1']);

/** A server for programs on this machine: it refuses browsers, proxies and other hosts. */
export async function listenOnLoopback({ router, host, port, onRequestError, onListenerError }) {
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
  app.use(router);
  app.use((_req, res) => res.status(404).json({ code: 'not_found' }));
  app.use((error, _req, res, _next) => {
    if (error.status === 400 || error.status === 413) return res.status(error.status).json({ code: 'invalid_binding' });
    onRequestError?.(error);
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
  server.on('error', error => onListenerError?.(error));
  return server;
}
