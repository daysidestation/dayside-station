/** Build and parse native workspace URLs without loading the panels. */
export { parseTeacherPath, teacherCoursePath, teacherLearnerPath, teacherDayPath, teacherSectionPath, teacherSessionPath } from './teacher/teacherUrl.js';
import { parseTeacherPath } from './teacher/teacherUrl.js';

export function teacherLocation({ pathname, search, hash }) {
  const path = pathname.replace(/^\/school\/teacher-next(?=\/|$)/, '/school/teacher');
  const route = /^\/school\/teacher(?:\/|$)/.test(path) ? parseTeacherPath(path) : { kind: 'not-found' };
  const query = new URLSearchParams(search);
  const day = query.get('studyDay') || query.get('day');
  if (route.kind === 'learner' && !route.studyDay && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return { route: { ...route, studyDay: day }, search, hash };
  }
  return { route, search, hash };
}
