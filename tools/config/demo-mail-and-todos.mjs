#!/usr/bin/env node
/**
 * Stands in for Gmail and Todoist, so answering a Triage card does something:
 * mail can be archived, drafted and "sent", and to-dos moved, finished and added.
 * Nothing leaves the container. It serves what the demo generator wrote and keeps
 * visitors' changes in a file of its own.
 *
 * Only the demo image contains it, and it listens only inside the container.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as loadYaml } from 'js-yaml';
import { CHANGES_FILE, MAILBOX_FILE, PROJECT, readJson, todoRow } from './demo/mailAndTodos.mjs';

const MAX_BODY = 1e6;
const TODO_FIELDS = Object.keys(todoRow({}));

async function bodyOf(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > MAX_BODY) return null;
  }
  return text;
}

/** The headers of a mail as Gmail receives it: base64url, headers, blank line, text. */
const headersOf = (raw) => Buffer.from(raw ?? '', 'base64url').toString('utf8').split('\r\n\r\n')[0].split('\r\n').filter(Boolean)
  .map((line) => ({ name: line.slice(0, line.indexOf(':')), value: line.slice(line.indexOf(':') + 1).trim() }));

export function createMailAndTodos({ dataDir, now = Date.now }) {
  const changesFile = path.join(dataDir, CHANGES_FILE);
  const changes = readJson(changesFile);
  const save = () => {
    fs.mkdirSync(path.dirname(changesFile), { recursive: true });
    fs.writeFileSync(changesFile, JSON.stringify(changes));
  };
  const newId = (mine, kind) => { mine.count += 1; return `visitor-${kind}-${mine.count}`; };

  function mail(req, route, query, body, who, mine) {
    const inbox = Object.fromEntries((readJson(path.join(dataDir, MAILBOX_FILE))[who] ?? []).map((row) => [row.id, row]));
    const message = (id) => (Object.hasOwn(inbox, id) ? { ...inbox[id], labelIds: mine.labels[id] ?? inbox[id].labelIds } : null);
    const threadOf = (id) => [message(id), ...mine.sent.filter((row) => row.threadId === id)].filter(Boolean);
    const [family, id, action] = route.split('/').slice(1).map(decodeURIComponent);

    if (family === 'messages' && !id) {
      const q = query.get('q') ?? '';
      const found = q.includes('in:inbox') && !q.includes('has:attachment') ? Object.keys(inbox).map(message).filter((row) => row.labelIds.includes('INBOX')) : [];
      return [200, { messages: found.map((row) => ({ id: row.id, threadId: row.threadId })) }];
    }
    if (family === 'messages' && message(id)) {
      if (action !== 'modify') return [200, message(id)];
      const labels = new Set(message(id).labelIds);
      for (const label of body.addLabelIds ?? []) labels.add(label);
      for (const label of body.removeLabelIds ?? []) labels.delete(label);
      mine.labels[id] = [...labels];
      save();
      return [200, message(id)];
    }
    if (family === 'threads' && threadOf(id).length) return [200, { id, messages: threadOf(id) }];
    if (family === 'drafts' && id === 'send') {
      if (!Object.hasOwn(mine.drafts, body.id)) return null;
      const { raw, threadId } = mine.drafts[body.id];
      delete mine.drafts[body.id];
      const sent = { id: newId(mine, 'mail'), threadId: threadId ?? null, labelIds: ['SENT'], payload: { headers: headersOf(raw) } };
      mine.sent.push(sent);
      save();
      return [200, sent];
    }
    if (family === 'drafts' && req.method !== 'GET') {
      if (id && !Object.hasOwn(mine.drafts, id)) return null;
      const draftId = id ?? newId(mine, 'draft');
      mine.drafts[draftId] = { raw: String(body.message?.raw ?? ''), threadId: body.message?.threadId };
      save();
      return [200, { id: draftId }];
    }
    if (family === 'drafts' && Object.hasOwn(mine.drafts, id ?? '')) {
      const { raw, threadId } = mine.drafts[id];
      return [200, { id, message: { threadId, payload: { headers: headersOf(raw) } } }];
    }
    return null;
  }

  function todos(req, route, body, who, mine) {
    const file = path.join(dataDir, 'users', who, 'current/todoist.yml');
    const listed = fs.existsSync(file) ? loadYaml(fs.readFileSync(file, 'utf8'))?.tasks ?? [] : [];
    const all = { ...Object.fromEntries(listed.map((row) => [row.id, Object.fromEntries(TODO_FIELDS.map((key) => [key, row[key] ?? null]))])), ...mine.todos };
    const open = () => Object.values(all).filter((row) => !row.checked && !row.is_deleted);
    const [family, id, action] = route.split('/').slice(1).map(decodeURIComponent);

    if (family === 'projects') {
      if (req.method !== 'GET') return null;
      if (!id) return [200, { results: [PROJECT], next_cursor: null }];
      return id === PROJECT.id ? [200, PROJECT] : null;
    }
    if (family !== 'tasks') return null;
    if (id === 'completed') return [200, { items: Object.values(all).filter((row) => row.checked), next_cursor: null }];
    if (!id && req.method === 'GET') return [200, { results: open(), next_cursor: null }];
    const at = new Date(now()).toISOString();
    const row = id ? (Object.hasOwn(all, id) && !all[id].is_deleted ? { ...all[id] } : null) : todoRow({ id: newId(mine, 'todo'), content: '', createdAt: at });
    if (!row) return null;
    if (req.method === 'GET') return [200, row];
    if (req.method === 'DELETE') row.is_deleted = true;
    else if (action === 'close') Object.assign(row, { checked: true, completed_at: at });
    else if (action === 'reopen') Object.assign(row, { checked: false, completed_at: null });
    else {
      for (const key of ['content', 'description']) if (typeof body[key] === 'string') row[key] = body[key];
      if (body.due_date) row.due = { date: body.due_date, is_recurring: false };
      if (body.due_string === 'no date') row.due = null;
    }
    row.updated_at = at;
    mine.todos[row.id] = row;
    save();
    return [200, row];
  }

  return http.createServer(async (req, res) => {
    const answer = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const url = new URL(req.url, 'http://localhost');
    const text = await bodyOf(req);
    if (text === null) return answer(413, { error: 'Too long' });
    if (url.pathname === '/token') {
      return answer(200, { access_token: new URLSearchParams(text).get('refresh_token'), token_type: 'Bearer', expires_in: 3600 });
    }
    const who = /^Bearer demo-([a-z0-9-]+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!who) return answer(401, { error: 'Unknown person' });
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { return answer(400, { error: 'Not JSON' }); }
    if (!Object.hasOwn(changes, who)) changes[who] = { count: 0, labels: {}, drafts: {}, sent: [], todos: {} };
    const [, gmail, todoist] = /^(?:\/gmail\/v1\/users\/me(\/.*)|\/api\/v1(\/.*))$/.exec(url.pathname) ?? [];
    const found = gmail ? mail(req, gmail, url.searchParams, body, who, changes[who])
      : todoist ? todos(req, todoist, body, who, changes[who]) : null;
    return found ? answer(...found) : answer(404, { error: { code: 404, message: 'Not found' } });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createMailAndTodos({ dataDir: path.resolve(process.argv[2] ?? 'data') }).listen(3181, '127.0.0.1');
}
