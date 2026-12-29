import { useCallback } from 'react';
import { IconChevronRight } from '@tabler/icons-react';
import { Link, useLocation } from 'react-router-dom';
import { EmptyState } from '@/lib/ui';
import { ReadingPosition, SchoolRead } from './SchoolRead.jsx';
import { teacherLink } from './teacherLocation.js';
import { Cover, Identity, Progress, Status } from './Progress.jsx';

export function Courses({ api }) {
  const location = useLocation();
  const load = useCallback(async signal => {
    const result = await api.courses(signal);
    if (result === null) return null;
    if (!Array.isArray(result?.courses) || result.courses.some(row => !row?.courseId || !Array.isArray(row.learners))) {
      throw new Error('Unexpected School courses');
    }
    return result;
  }, [api]);
  return <SchoolRead load={load}>{({ courses }) => <ReadingPosition>
    <header>
      <h2 tabIndex={-1}>Courses</h2>
      <Link to={teacherLink(location, { section: 'curriculum' })}>Manage curriculum<IconChevronRight size={16} aria-hidden /></Link>
    </header>
    {!courses.length ? <EmptyState title="No courses published yet" hint="Manage curriculum to review School’s catalog." />
      : <ul className="instruct-courses">{courses.map(({ courseId, title, subject, posterUrl, learners }) =>
        <li className="instruct-course" key={courseId}>
          <Link className="instruct-title" to={teacherLink(location, { courseId })}>
            <Cover src={posterUrl} />
            <span>
              {subject && <span className="instruct-subject">{subject.replaceAll('-', ' ')}</span>}
              <strong>{title}</strong>
            </span>
          </Link>
          {learners.length ? <ul aria-label={title + ' learners'}>{learners.map(({ id, name, completed, total }) =>
            <li key={id}>
              <Link className="instruct-enrollment" to={teacherLink(location, { learnerId: id, courseId })}>
                <Identity id={id} name={name} />
                {completed == null || !total ? <Status>Progress unavailable</Status>
                  : <Progress completed={completed} total={total} unit="lesson" />}
                <IconChevronRight size={16} aria-hidden />
              </Link>
            </li>)}</ul>
            : <Status>No learners enrolled</Status>}
        </li>)}</ul>}
  </ReadingPosition>}</SchoolRead>;
}
