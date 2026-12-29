// The share routes Media's search uses for a pasted link (share.md).
// Through daysideApiResponse, not DaysideAPI: DaysideAPI logs a failed
// request's path, and the preview's path carries the link in its query.
import { daysideApiResponse } from "../../../../../../frontend/src/lib/api.mjs";

/** What the link is, or null (404 no_handler, 400, any failure). Throws AbortError when aborted. */
export async function fetchLinkPreview(url, { signal, fetcher } = {}) {
  const res = await daysideApiResponse(`api/v1/share/preview?url=${encodeURIComponent(url)}`, { signal, withContentType: false }, fetcher);
  if (!res.ok) return null;
  return res.json().catch(() => null);
}

/** What came with the link: a site mapping's findings, and the browser tab's title for when nothing better is found. */
const besides = (sent, tabTitle) => sent || tabTitle ? { ...(sent && { play: sent.play }), details: { ...sent?.details, ...(tabTitle && { tabTitle }) } } : {};

// The dedicated share surface accepts arbitrary URLs, including private ones.
// Keep them out of the request path and ask the source for queue identity.
export async function describeShare(url, { signal, sent, tabTitle } = {}) {
  const res = await daysideApiResponse('api/v1/share/preview', {
    method: 'POST', signal, data: { url, ...besides(sent, tabTitle) }, headers: { 'X-Dayside-Share-Features': 'playlist,queue,choices' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Preview unavailable');
  return res.json();
}

/** `{ defaultTarget, targets: [{ id, label, device }] }`, or null. */
export async function fetchShareTargets({ signal, fetcher } = {}) {
  const res = await daysideApiResponse('api/v1/share/targets', { signal, withContentType: false }, fetcher);
  if (!res.ok) return null;
  return res.json().catch(() => null);
}

/**
 * Play the link on one share target, as a share: `POST /api/v1/share/link`.
 * @returns {Promise<{ ok: true, jobId: string } | { ok: false, status: number, error: string|null }>}
 */
export async function playLinkOn(url, target, { from = null, sent = null, tabTitle = null, startSeconds = null, fetcher } = {}) {
  const res = await daysideApiResponse('api/v1/share/link', {
    method: 'POST',
    data: { url, target, ...(from ? { from } : {}), ...(startSeconds ? { startSeconds } : {}), ...besides(sent, tabTitle) },
  }, fetcher);
  const body = await res.json().catch(() => null);
  if (!res.ok) return { ok: false, status: res.status, error: body?.error ?? null };
  return { ok: true, jobId: body?.jobId ?? null };
}
