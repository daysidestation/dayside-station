/**
 * What a client sends beside a link: the ids to try before its address, and the title, cover, author
 * and length it read from the page. All of it is a stranger's text. A value that will not do is
 * dropped by itself; none of them can make a share fail.
 */
const PLAY_MAX = 5;
const CONTENT_ID = /^[a-z][a-z0-9-]{1,40}:[^\s]{1,2048}$/;

function words(value) {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, 300) || null;
}

/** "1:02:03", "4:05" or seconds, as seconds. */
function seconds(value) {
  const text = String(value ?? '').trim();
  const total = /^\d{1,3}(:\d{1,2}){1,2}$/.test(text) ? text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
    : /^\d{1,7}(\.\d+)?$/.test(text) ? Math.round(Number(text)) : 0;
  return total > 0 ? total : null;
}

function cover(value) {
  try {
    const url = new URL(value);
    return typeof value === 'string' && url.protocol === 'https:' && !url.username && url.href.length <= 2048 ? url.href : null;
  } catch { return null; }
}

/** Where in it to start, in seconds: a number a player could be at, or nothing. */
const startOf = (value) => (typeof value === 'number' && value >= 1 && value < 360_000 ? Math.floor(value) : null);

/** @returns {{ play: string[], startSeconds?: number, details: { title?: string, author?: string, cover?: string, durationSec?: number, tabTitle?: string }|null }} */
export function sharedExtras(body) {
  const play = (Array.isArray(body?.play) ? body.play : []).filter((id) => typeof id === 'string' && CONTENT_ID.test(id)).slice(0, PLAY_MAX);
  const sent = body?.details && typeof body.details === 'object' ? body.details : {};
  const details = Object.fromEntries(Object.entries({
    title: words(sent.title), author: words(sent.author), cover: cover(sent.cover), durationSec: seconds(sent.length),
    // The browser tab's title. It counts after what the page itself says.
    tabTitle: words(sent.tabTitle),
  }).filter(([, value]) => value));
  const startSeconds = startOf(body?.startSeconds);
  return { play, ...(startSeconds && { startSeconds }), details: Object.keys(details).length ? details : null };
}
