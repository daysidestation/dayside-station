import { daysideApiResponse } from '../../../../../frontend/src/lib/api.mjs';

const WAIT_MS = 2500;

/** Where the station thinks these words belong, or null: signed out, unsure, too slow, or not set up. */
export async function sortShare(text, { signal } = {}) {
  const abort = new AbortController();
  const stop = () => abort.abort();
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, WAIT_MS);
  try {
    const response = await daysideApiResponse('/api/v1/share/sort', { method: 'POST', data: { text }, signal: abort.signal });
    return response.ok ? (await response.json()).destination ?? null : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}
