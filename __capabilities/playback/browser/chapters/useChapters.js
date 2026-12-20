import { useEffect, useState } from 'react';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';

const empty = [];
const requests = new Map();

// Decode the track endpoint here, keeping wire units out of playback and views.
export function decodeTimeline(reply) {
  const marks = reply?.chapters;
  if (!Array.isArray(marks) || marks.length < 2 || marks[0]?.startMs !== 0) return empty;
  const timeline = marks.map((mark, i) => ({
    start: mark?.startMs / 1000,
    end: (marks[i + 1]?.startMs ?? reply.durationMs) / 1000,
    title: mark?.title?.trim() || '',
  }));
  return timeline.every(c => Number.isFinite(c.end) && c.end > c.start) ? timeline : empty;
}

function requestTimeline(id) {
  const colon = id.indexOf(':');
  const path = [id.slice(0, colon), id.slice(colon + 1)].map(encodeURIComponent).join('/');
  const cached = requests.get(id);
  if (cached && cached.until > Date.now()) return cached.promise;
  const promise = Promise.resolve().then(() => DaysideAPI('api/v1/track/chapters/' + path)).then(decodeTimeline).catch(() => {
    requests.delete(id);
    return empty;
  });
  if (requests.size >= 128) requests.delete(requests.keys().next().value);
  requests.set(id, { promise, until: Date.now() + 300000 });
  return promise;
}

export function useChapters(item) {
  const id = item?.contentId ?? item?.id;
  const kinds = [item?.mediaType, item?.type, item?.kind, item?.format];
  const eligible = typeof id === 'string' && id.indexOf(':') > 0 && !item.isLive &&
    !kinds.some(k => ['video', 'movie', 'episode', 'show', 'series', 'live'].includes(k)) &&
    (kinds.some(k => k === 'book' || k === 'audiobook') || item.duration >= 1200);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!eligible) return;
    let active = true;
    requestTimeline(id).then(chapters => {
      if (active) setResult({ id, chapters });
    });
    return () => { active = false; };
  }, [id, eligible]);
  if (!eligible || result?.id !== id) return empty;
  const end = result.chapters.at(-1)?.end;
  return item.duration > 0 && Math.abs(end - item.duration) > 2 ? empty : result.chapters;
}
