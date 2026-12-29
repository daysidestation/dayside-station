import { safeFetch } from '#system/http/publicUrl.mjs';
import { PageUnreadable } from '../domain/Note.mjs';

const LIMITS = { timeoutMs: 12_000, maxBytes: 5 * 1024 * 1024 };
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; DaysideStation/1.0)', Accept: 'text/html,application/xhtml+xml' };

/**
 * A page of the public web as it is sent: `{ html }`. Addresses inside the
 * household are refused by safeFetch. Nothing is parsed here: the browser that
 * asked finds the article in it, so a large page cannot hold the station up.
 */
export const publicWebPage = ({ fetchPage = safeFetch } = {}) => async (url) => {
  let answer;
  try { answer = await fetchPage(url, { ...LIMITS, headers: HEADERS }); } catch { throw new PageUnreadable(); }
  const type = String(answer.headers?.['content-type'] ?? '');
  if (!answer.ok || !/^\s*(text\/html|application\/xhtml\+xml)\b/i.test(type)) throw new PageUnreadable();
  const named = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(answer.data.subarray(0, 2048).toString('latin1'))?.[1];
  let decoder;
  try { decoder = new TextDecoder(named ?? 'utf-8'); } catch { decoder = new TextDecoder(); }
  return { html: decoder.decode(answer.data) };
};
