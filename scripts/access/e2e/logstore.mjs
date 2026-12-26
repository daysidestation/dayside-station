// Loaded into the disposable server and its commands only. The server runs with
// outbound connections denied, so it has no log store to ask. This answers the
// log store's query address from the server's own captured output instead, in the
// shape the store gives back. While the switch file is absent the question goes
// out as usual, and fails as it would in a house whose store is down.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const { DAYSIDE_E2E_LOG: file, DAYSIDE_E2E_LOGSTORE_SWITCH: on, DAYSIDE_LOGSTORE: store, HOME, NODE_ENV, DAYSIDE_DATA_PATH } = process.env;
if (NODE_ENV !== 'test' || DAYSIDE_DATA_PATH !== join(HOME, 'base/data') || !file?.startsWith(HOME + '/') || !on?.startsWith(HOME + '/') || !store) {
  throw new Error('Expected disposable server');
}

/** One event as the store would return it: `_msg`, `_time`, and every field flattened with dots. */
export function storeRow(event) {
  const row = { _msg: event.event, _time: new Date(Date.parse(event.ts)).toISOString(), level: event.level };
  const flatten = (prefix, value) => {
    for (const [name, inner] of Object.entries(value ?? {})) {
      if (inner && typeof inner === 'object' && !Array.isArray(inner)) flatten(`${prefix}${name}.`, inner);
      else if (inner != null) row[prefix + name] = Array.isArray(inner) ? JSON.stringify(inner) : inner;
    }
  };
  flatten('context.', event.context);
  flatten('data.', event.data);
  return row;
}

/** The events a query asks for: a period, and any of the quoted event names. */
export function answer(query, text) {
  const period = query.match(/_time:\[([^,]+),([^)\]]+)[)\]]/);
  const names = new Set([...query.matchAll(/"([a-z_.]+)"/g)].map(match => match[1]));
  const [from, to] = period ? [Date.parse(period[1]), Date.parse(period[2])] : [-Infinity, Infinity];
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    const at = Date.parse(event?.ts);
    if (!names.has(event?.event) || !(at >= from && at < to)) continue;
    rows.push(JSON.stringify(storeRow(event)));
  }
  return rows.join('\n');
}

const origin = new URL(store).origin;
const outward = globalThis.fetch;
globalThis.fetch = async function fetch(input, init) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.origin !== origin || url.pathname !== '/select/logsql/query' || !existsSync(on)) return outward(input, init);
  const query = new URLSearchParams(init?.body).get('query') ?? '';
  return new Response(answer(query, readFileSync(file, 'utf8')), { status: 200 });
};
