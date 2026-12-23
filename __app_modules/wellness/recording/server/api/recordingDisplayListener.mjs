import { createServer } from 'node:http';
import express from 'express';

/**
 * Serve the display router, and nothing else, on its own address. A separate
 * port is a separate browser origin, so no page or script of the station can
 * read this one.
 */
export async function listenForRecordingDisplay({ router, host, port, onError }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(router);

  const server = createServer({ requestTimeout: 5_000, headersTimeout: 5_000 }, app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  server.on('error', onError);

  return Object.freeze({
    close: () => new Promise(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  });
}
