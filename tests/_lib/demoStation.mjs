/** The real edge, page router and event bus of the server on a random port, with a few routes that write into the data folder. */
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { HmacSchoolStudyGrantIssuer } from '../../__app_modules/learning/school/server/adapters/actions/HmacSchoolStudyGrantIssuer.mjs';
import { createRomTickets } from '../../__app_modules/games/emulator/server/application/romTickets.mjs';
import { openDemoFence } from '../../__backend/src/0_system/http/demoFence.mjs';
import { crossSiteGuard } from '../../__backend/src/0_system/http/middleware/crossSiteGuard.mjs';
import { WebSocketEventBus } from '../../__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs';
import { createFrontendStaticRouter } from '../../__backend/src/4_api/middleware/platformHttp.mjs';
import { createServerRequestHandler } from '../../__backend/src/4_api/serverRequestHandler.mjs';

const SECRET = 'a-signing-secret-that-a-retake-keeps';
const LEARNER = { learnerId: 'robin-hood', corpusId: 'french' };

export async function startStation({ dataDir, frontendPath, port = 0 }) {
  const logged = [];
  const log = (event, data) => logged.push([event, data]);
  const logger = { info: log, warn: log, error: log, debug: log };
  // From here on as in serverMain.mjs and app.mjs.
  const demo = openDemoFence({ dataDir, logger });
  const secret = demo ? demo.grantSecret(SECRET) : SECRET;

  const written = () => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'household/written.json'), 'utf8')); } catch { return []; } };
  const write = (what) => { fs.mkdirSync(path.join(dataDir, 'household'), { recursive: true }); fs.writeFileSync(path.join(dataDir, 'household/written.json'), JSON.stringify([...written(), what])); };
  const reached = [];
  const app = express();
  app.use(crossSiteGuard({ logger }));
  app.use(express.json(), express.text());
  app.use(createFrontendStaticRouter({ frontendPath, pages: demo?.pages(frontendPath) }));
  app.use((req, _res, next) => { reached.push(`${req.method} ${req.originalUrl}`); next(); });
  app.all('/api/v1/notes', (req, res) => { if (req.method !== 'GET') write({ method: req.method, body: req.body }); res.json({ ok: true, query: req.query }); });

  const server = createServer();
  const bus = new WebSocketEventBus({ logger, refuseUpgrade: demo?.refusesSocket });
  bus.onClientMessage((_client, message) => { if (message.topic === 'note') write({ socket: message.text }); });
  await bus.start(server);
  const handler = createServerRequestHandler({ app });
  server.on('request', demo ? demo.guard(handler) : handler);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const at = server.address().port;
  const grants = new HmacSchoolStudyGrantIssuer({ key: secret });
  const tickets = createRomTickets({ sign: (text) => createHmac('sha256', secret).update(text).digest('base64url') });
  return {
    demo, bus, port: at, url: `http://127.0.0.1:${at}`, socketUrl: `ws://127.0.0.1:${at}/ws`, written, reached, logged,
    grant: () => ({ study: grants.issue(LEARNER), ticket: tickets.issue('gb', 'whistle-cruise') }),
    accepts: ({ study, ticket }) => [grants.verify(study, LEARNER).ok, tickets.verify('gb', 'whistle-cruise', ticket)],
    async stop() { await bus.stop(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); },
  };
}
