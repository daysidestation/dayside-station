/**
 * Keeps pages that were open before a retake out of the demo's new household.
 *
 * A retake replaces the whole data folder. Every demo household has a random
 * id (demoHousehold.mjs). The server puts it in each page it serves
 * (demoPage.mjs), and the page sends it back. A page from an earlier household
 * sends another id, or none if it is older than this fence.
 *
 *   another id, on any request   refused. Some reads start something, and a
 *                                refused read is how an old page finds out.
 *   no id, from a page           refused when it would change something.
 *                                Pictures and films cannot carry an id.
 *   no id, not from a page       let through: device programs, sensor bridges
 *                                and command line tools hold no household.
 *
 * Browsers name the page in `Origin` on every change and every WebSocket, and
 * page scripts cannot leave it out. That is how a page is told from a program.
 *
 * Every other household has no fence at all: openDemoFence() gives null.
 */
import { createHmac } from 'node:crypto';
import path from 'node:path';
import { demoHouseholdId, isDemoHousehold } from '../config/demoHousehold.mjs';
import { readDirectory, readTextFromPath } from '../utils/FileIO.mjs';
import { DEMO_HEADER, DEMO_QUERY, demoPageScript } from './demoPage.mjs';
import { normalizeOrigin } from './middleware/crossSiteGuard.mjs';

const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PAGE_SITES = new Set(['same-origin', 'same-site', 'cross-site']);
/** Beacons and WebSockets take no headers, so they carry the id in the address. */
const IN_ADDRESS = new RegExp(`([?&])${DEMO_QUERY}=([^&#]*)&?`);

const fromPage = ({ headers }) => headers.origin === 'null' || normalizeOrigin(headers.origin) !== null
  || PAGE_SITES.has(headers['sec-fetch-site']);
const idIn = ({ headers, url }) => headers[DEMO_HEADER.toLowerCase()] ?? IN_ADDRESS.exec(url)?.[2];

function withScript(html, script) {
  const head = /<head[^>]*>|<!doctype[^>]*>/gi;
  const places = [...html.matchAll(head)];
  const place = places.find(([tag]) => /^<head/i.test(tag)) ?? places[0];
  const at = place ? place.index + place[0].length : 0;
  return html.slice(0, at) + script + html.slice(at);
}

export function openDemoFence({ dataDir, logger = console }) {
  if (!isDemoHousehold(dataDir)) return null;
  const id = demoHouseholdId(dataDir);
  if (!id) {
    logger.warn?.('demo.household_id_missing', { effect: 'pages from before a retake are not refused' });
    return null;
  }
  const refuses = (req, needsId) => {
    const sent = idIn(req);
    return sent === undefined ? needsId && fromPage(req) : sent !== id;
  };

  return Object.freeze({
    id,
    refusesSocket: (req) => refuses(req, true),

    /** Stands in front of the whole server, so nothing has read a refused request. */
    guard: (handler) => (req, res) => {
      if (refuses(req, CHANGES.has(req.method))) {
        const refused = { method: req.method, path: req.url.split('?')[0] };
        if (logger.sampled) logger.sampled('demo.old_page_refused', refused, { maxPerMinute: 20, aggregate: true });
        else logger.info?.('demo.old_page_refused', refused);
        res.writeHead(409, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', [DEMO_HEADER]: 'restarted' });
        res.end(JSON.stringify({ code: 'demo_restarted', error: 'The demo was started again. Reload this page.' }));
        return;
      }
      if (IN_ADDRESS.test(req.url)) req.url = req.url.replace(IN_ADDRESS, '$1').replace(/[?&]$/, '');
      handler(req, res);
    },

    /** Every HTML page of the app with the id in it, by the paths it is asked for. */
    pages(frontendPath) {
      const script = demoPageScript(id);
      const pages = new Map();
      for (const file of readDirectory(frontendPath, { recursive: true })) {
        if (!/\.html?$/i.test(file)) continue;
        const name = `/${file.split(path.sep).join('/')}`;
        const html = withScript(readTextFromPath(path.join(frontendPath, file)), script);
        pages.set(name, html);
        if (name.endsWith('/index.html')) pages.set(name.slice(0, -'index.html'.length), html);
      }
      return pages;
    },

    /** The key for signed links and tickets. Another household's do not verify with it. */
    grantSecret: (secret) => secret && createHmac('sha256', secret).update(`demo household ${id}`).digest('hex'),
  });
}
