#!/usr/bin/env node
/**
 * Stands in for the FreshRSS server a household would run for the Feed Reader.
 * It answers the few Google Reader requests the app makes, with the made-up
 * newspapers of the demo, and remembers what each reader has read.
 *
 * Only the demo image contains it, and it listens only inside the container.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAPERS, published } from './demo/articles.mjs';

const BASE = '/api/greader.php/reader/api/0';
const READ = 'user/-/state/com.google/read';
const label = (name) => `user/-/label/${name}`;
const NEWS = label('News');
const feedId = (source) => `feed/${source}`;

const localDate = (ms, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(ms);

function items(nowMs, timeZone) {
  return published({ today: localDate(nowMs, timeZone), timeZone, happened: (iso) => Date.parse(iso) <= nowMs })
    .filter((story) => story.listed)
    .map((story) => ({ ...story, seconds: Math.floor(Date.parse(story.timestamp) / 1000) }))
    .sort((a, b) => b.seconds - a.seconds || a.link.localeCompare(b.link));
}

export function createFeedServer({ stateFile, timeZone, now = Date.now }) {
  const load = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } };
  const readBy = load();
  const save = () => {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(readBy));
  };

  function stream(streamId, query, read) {
    const before = Number(query.get('c')) / 1e6 || Infinity;
    const count = Math.min(Number(query.get('n')) || 50, 500);
    const found = items(now(), timeZone)
      .filter((story) => !streamId.startsWith('feed/') || feedId(story.source) === streamId)
      .filter((story) => story.seconds < before)
      .filter((story) => query.get('xt') !== READ || !read.has(story.link));
    const page = found.slice(0, count);
    return {
      id: streamId,
      items: page.map((story) => ({
        id: story.link, title: story.title, published: story.seconds,
        canonical: [{ href: story.link }], alternate: [{ href: story.link }],
        summary: { content: story.html }, categories: [NEWS, ...(read.has(story.link) ? [READ] : [])],
        origin: { streamId: feedId(story.source), title: PAPERS[story.source].label },
      })),
      ...(found.length > page.length ? { continuation: String(page.at(-1).seconds * 1e6) } : {}),
    };
  }

  return http.createServer(async (req, res) => {
    const answer = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const who = /^GoogleLogin auth=demo-([a-z0-9-]+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!who) return answer(401, { error: 'Unknown reader' });
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname.startsWith(BASE) ? url.pathname.slice(BASE.length) : '';
    const read = new Set(Object.hasOwn(readBy, who) ? readBy[who] : []);

    if (route === '/tag/list') return answer(200, { tags: [{ id: NEWS, type: 'folder' }] });
    if (route === '/subscription/list') {
      return answer(200, { subscriptions: Object.entries(PAPERS).map(([id, paper]) => ({
        id: feedId(id), title: paper.label, categories: [{ id: NEWS, label: 'News' }],
        url: `https://${paper.host}/feed`, htmlUrl: `https://${paper.host}/`,
      })) });
    }
    if (route.startsWith('/stream/contents/')) {
      return answer(200, stream(decodeURIComponent(route.slice('/stream/contents/'.length)), url.searchParams, read));
    }
    if (route === '/edit-tag' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1e6) return answer(413, { error: 'Too long' });
      }
      const form = new URLSearchParams(body);
      const known = new Set(items(now(), timeZone).map((story) => story.link));
      for (const id of form.getAll('i')) {
        if (form.get('a') === READ && known.has(id)) read.add(id);
        if (form.get('r') === READ) read.delete(id);
      }
      readBy[who] = [...read];
      save();
      // Plain text, as FreshRSS acknowledges an edit; the reader accepts nothing else.
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('OK');
    }
    return answer(404, { error: 'Not found' });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dataDir = process.argv[2] ?? 'data';
  createFeedServer({
    stateFile: path.join(dataDir, 'demo-seed', 'feed-reader.json'),
    timeZone: process.env.DEMO_TIMEZONE || 'America/New_York',
  }).listen(3180, '127.0.0.1');
}
