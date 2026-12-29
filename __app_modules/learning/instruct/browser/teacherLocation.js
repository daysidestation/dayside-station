import { teacherCoursePath, teacherLearnerPath, teacherDayPath, teacherSectionPath, teacherSessionPath } from '../../school/browser/teacher-location.mjs';

export { teacherLocation } from '../../school/browser/teacher-location.mjs';

// Keep unrelated query fields verbatim, including nested return links.
export function instructLocation({ search, hash }, fields) {
  const kept = search.slice(1).split('&').filter(part => part && !Object.hasOwn(fields, new URLSearchParams(part).keys().next().value));
  for (const [key, value] of Object.entries(fields)) {
    if (value) kept.push(key + '=' + encodeURIComponent(value));
  }
  return { pathname: '/instruct', search: kept.length ? '?' + kept.join('&') : '', hash };
}

export function teacherLink(location, { learnerId, courseId, day, sessionId, section } = {}) {
  const pathname = section && learnerId ? teacherLearnerPath(learnerId, section)
    : section ? teacherSectionPath(section)
    : sessionId ? teacherSessionPath(learnerId, sessionId)
    : courseId && learnerId ? teacherLearnerPath(learnerId, 'courses', courseId)
    : courseId ? teacherCoursePath(courseId)
    : teacherDayPath(learnerId, day);
  const { search, hash } = instructLocation(location, {
    view: null, ...(section && learnerId && day && { studyDay: day }),
  });
  return { pathname, search, hash };
}
