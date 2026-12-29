import { teacherDayPath, teacherSectionPath, teacherSessionPath } from '../../school/browser/teacher-location.mjs';

export { teacherLocation } from '../../school/browser/teacher-location.mjs';

// Keep unrelated query fields verbatim, including nested return links.
export function instructLocation({ search, hash }, fields) {
  const kept = search.slice(1).split('&').filter(part => part && !Object.hasOwn(fields, new URLSearchParams(part).keys().next().value));
  for (const [key, value] of Object.entries(fields)) {
    if (value) kept.push(key + '=' + encodeURIComponent(value));
  }
  return { pathname: '/instruct', search: kept.length ? '?' + kept.join('&') : '', hash };
}

export function teacherLink(location, { learnerId, day, sessionId, queue } = {}) {
  const pathname = queue ? teacherSectionPath('queue')
    : sessionId ? teacherSessionPath(learnerId, sessionId)
    : learnerId ? teacherDayPath(learnerId, day) : '/school/teacher';
  const { search, hash } = instructLocation(location, { view: null, participantId: null });
  return { pathname, search, hash };
}
