import { webLink } from '../shared/webLink.mjs';

// Notes turns the first line into the draft title. The person chooses where to file it.
export function noteDraftUrl(item, excerpt) {
  const source = item.feedTitle || item.meta?.sourceName || item.sourceInfo?.label || item.source;
  const body = [item.title, source, webLink(item.link || item.url), typeof excerpt === 'string' && excerpt.trim().slice(0, 200)]
    .filter(Boolean).join('\n');
  return '/notes?' + new URLSearchParams({ new: body });
}
