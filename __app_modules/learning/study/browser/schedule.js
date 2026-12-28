export const watchlistPath = '/api/v1/content/study/watchlists';

export function editionName(version) {
  return ({ nirv: 'NIrV', readers: 'Readers' })[version] ?? version?.toUpperCase();
}

export function dateLabel(value) {
  if (!value) return '';
  return new Date(value + 'T12:00:00Z').toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

// Count chapters once, even where the curriculum revisits them in a later week.
function unique(items) {
  const seen = new Set();
  return items.filter(item => {
    const id = item.verseId ?? item.uid;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function studyGroups({ items, queue, today }) {
  const index = new Map(items.map(item => [item.uid, item]));
  const started = items.filter(item => !item.hold && item.waitUntil <= today);
  const current = started.filter(item => item.skipAfter >= today);
  const due = unique(started);
  const finished = due.filter(item => item.complete);
  const upcoming = items.filter(item => !item.hold && item.waitUntil > today)
    .sort((a, b) => a.waitUntil.localeCompare(b.waitUntil));
  const currentIds = new Set(current.map(item => item.verseId ?? item.uid));
  const missed = unique(started.filter(item => !item.complete && item.skipAfter < today
    && !currentIds.has(item.verseId ?? item.uid)).reverse());
  const end = current.map(item => item.skipAfter).sort()[0];
  const days = end ? 1 + (Date.parse(end) - Date.parse(today)) / 86400000 : 0;
  return {
    index, current, due, finished, upcoming, missed, end, days,
    next: queue.map(uid => index.get(uid)).find(item => item && !item.complete && !item.hold),
  };
}

export function readingFor(item, requested) {
  const edition = item?.editions.find(entry => entry.version === (requested || item.version));
  return edition ?? item?.editions.find(entry => !entry.complete) ?? item?.editions[0];
}

export function audioFor(item, edition, strategy, explicit) {
  if (edition?.playable) return edition;
  if (!explicit && strategy === 'fallback') return item?.editions.find(entry => entry.playable);
  return null;
}

export function playbackInput(name, item, edition) {
  return {
    listId: name, contentId: edition.storageKey ?? edition.contentId, title: item.title + ' · ' + editionName(edition.version),
    type: 'scripture', format: 'readalong', mediaType: 'audio',
    duration: edition.duration, seconds: edition.complete ? 0 : (edition.playhead ?? 0), resume: false,
  };
}
