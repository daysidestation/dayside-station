import { MediaControls } from './MediaControls.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconChevronRight } from '@tabler/icons-react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';
import { Button, EmptyState, ErrorState, Select } from '@/lib/ui';
import { ReadingPosition, SchoolRead, Waiting } from './SchoolRead.jsx';
import { AssignedCatalogShape, CatalogShape } from './shapes.jsx';
import { instructLocation, teacherLink } from './teacherLocation.js';
import { Cover, Identity, Progress, Status } from './Progress.jsx';

export function Courses({ api, assigned = false }) {
  if (!assigned) return <CourseList api={api} />;
  return <AssignedCourses api={api} />;
}

// Establish the invalidation path before asking for a private projection.
// Losing that path drops the whole tree, including unresolved HTTP requests.
function AssignedCourses({ api }) {
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('opening');
  useEffect(() => {
    const socket = api.activitySocket();
    let active = true;
    const watch = () => socket.send(JSON.stringify({ type: 'watch' }));
    socket.onopen = () => {
      if (active) { watch(); setStatus('ready'); }
    };
    socket.onclose = () => { if (active) setStatus('ended'); };
    const timer = setInterval(() => { if (socket.readyState === 1) watch(); }, 10000);
    return () => { active = false; clearInterval(timer); socket.close(); };
  }, [api, attempt]);
  if (status === 'opening') return <Waiting componentId="Courses.AssignedCourses" regionId="AssignedCatalog" label="courses" placeholder={AssignedCatalogShape} />;
  if (status === 'ended') return <ErrorState title="Course access ended." retryLabel="Try again"
    onRetry={() => { setStatus('opening'); setAttempt(attempt + 1); }} />;
  return <CourseList api={api} assigned />;
}

function CourseList({ api, assigned = false }) {
  const load = useCallback(async signal => {
    const result = assigned ? await api.assigned(signal) : await api.courses(signal);
    if (assigned && result) return { courses: result.courses.map(row => ({
      ...row, courseId: row.runId, learners: [{ id: row.participantId, name: row.name }],
    })) };
    if (result === null) return null;
    if (!Array.isArray(result?.courses) || result.courses.some(row => !row?.courseId || !Array.isArray(row.learners))) {
      throw new Error('Unexpected School courses');
    }
    return result;
  }, [api, assigned]);
  return <SchoolRead componentId="Courses.CourseList" regionId="content" load={load} placeholder={assigned ? AssignedCatalogShape : CatalogShape} deniedTitle={assigned ? 'Course access ended.' : undefined}>{({ courses }, deny) =>
    <Catalog courses={courses} api={api} assigned={assigned} onDenied={deny} />}
  </SchoolRead>;
}

function ReviewLink({ api, onDenied, learnerId }) {
  const location = useLocation();
  const [roster, setRoster] = useState(null);
  const read = useCallback(async (current, signal) => {
    try {
      const data = await api.today(signal);
      if (!current()) return;
      if (data === null) return onDenied();
      const roster = data?.roster;
      if (Array.isArray(roster) && roster.every(row => Number.isSafeInteger(row?.reviewCount) && row.reviewCount >= 0)) {
        setRoster(roster);
      }
    } catch {
      // A failed digest leaves the queue accessible without a count.
    }
  }, [api, onDenied]);
  const { reload } = useRefreshableRead(read, { timeoutMs: 15000 });
  useEffect(() => { if (api.today) void reload(); }, [api, reload]);

  // The count follows the learner filter. The queue itself lists everyone.
  const count = roster && roster.filter(row => !learnerId || row.id === learnerId).reduce((sum, row) => sum + row.reviewCount, 0);
  return <Link className="instruct-review" to={teacherLink(location, { section: 'queue' })}>
    Needs review<span className={count == null ? 'instruct-count--pending' : undefined}>{count}</span>
  </Link>;
}

function Catalog({ courses, api, onDenied, assigned }) {
  const location = useLocation();
  const navigate = useNavigate();
  const learners = new Map();
  for (const { courseId, learners: enrolled } of courses) {
    for (const { id, name } of enrolled) {
      if (!learners.has(id)) learners.set(id, { id, name, courseIds: new Set() });
      learners.get(id).courseIds.add(courseId);
    }
  }
  const filters = new URLSearchParams(location.search).getAll('courseLearner');
  const selected = filters[0] || '';
  const target = courseLearner => instructLocation(location, { courseLearner });
  if (filters.length && (filters.length !== 1 || !learners.has(selected))) {
    return <Navigate replace to={target(null)} state={location.state} />;
  }
  const options = [{ id: '', name: 'All learners', count: courses.length },
    ...Array.from(learners.values(), ({ id, name, courseIds }) => ({ id, name, count: courseIds.size }))];
  const visible = selected ? courses.filter(course => learners.get(selected).courseIds.has(course.courseId)) : courses;

  return <ReadingPosition unfilteredSearch={target(null).search}>
    <header>
      <h2 tabIndex={-1}>Courses</h2>
      {!assigned && <nav aria-label="Course actions">
        <Link to={instructLocation(location, { view: 'library' })} state={location.state}>Library<IconChevronRight size={16} aria-hidden /></Link>
        <Link to={instructLocation(location, { view: 'schedule' })} state={location.state}>Schedule<IconChevronRight size={16} aria-hidden /></Link>
        <Link to={teacherLink(location, { section: 'curriculum' })}>Manage curriculum<IconChevronRight size={16} aria-hidden /></Link>
      </nav>}
    </header>
    <div className="instruct-catalog">
      <aside className="instruct-filters">
        <nav aria-label="Learners">
          <strong>Learners</strong>
          {options.map(({ id, name, count }) =>
            <Link key={id} to={target(id)} state={location.state} aria-current={selected === id ? 'true' : undefined}>
              {id ? <Identity id={id} name={name} /> : name}<span>{count}</span>
            </Link>)}
        </nav>
        <Select density="compact" aria-label="Learners" value={selected}
          onChange={event => navigate(target(event.target.value), { state: location.state })}>
          {options.map(({ id, name, count }) => <option key={id} value={id}>{name} ({count})</option>)}
        </Select>
        {!assigned && <ReviewLink api={api} onDenied={onDenied} learnerId={selected} />}
      </aside>
      {!courses.length ? <EmptyState title={assigned ? 'No assigned courses' : 'No courses published yet'} hint={assigned ? undefined : 'Manage curriculum to review School’s catalog.'} />
        : <ul className="instruct-courses">{visible.map(course =>
          assigned ? <AssignedCourse key={selected + ':' + course.courseId} course={course} api={api} onDenied={onDenied} />
            : <Course key={course.courseId} course={course} selected={selected} />)}</ul>}
    </div>
  </ReadingPosition>;
}

function Course({ course: { courseId, title, subject, posterUrl, learners }, selected }) {
  const location = useLocation();
  const enrolled = selected ? learners.filter(row => row.id === selected) : learners;
  return <li className="instruct-course">
    <Link className="instruct-title" to={teacherLink(location, { courseId })}>
      <Cover src={posterUrl} />
      <span>
        {subject && <span className="instruct-subject">{subject.replaceAll('-', ' ')}</span>}
        <strong>{title}</strong>
      </span>
    </Link>
    {enrolled.length ? <ul aria-label={title + ' learners'}>{enrolled.map(({ id, name, completed, total }) =>
      <li key={id}>
        <Link className="instruct-enrollment" to={teacherLink(location, { learnerId: id, courseId })}>
          <Identity id={id} name={name} />
          <Progress completed={completed} total={total} unit="lesson" fallback={<Status>Progress unavailable</Status>} />
          <IconChevronRight size={16} aria-hidden />
        </Link>
      </li>)}</ul>
      : <Status>No learners enrolled</Status>}
  </li>;
}

function AssignedCourse({ course, api, onDenied }) {
  const { name, title, discipline, progress, entries, sessionId, participantId, posterUrl } = course;
  return <li className="instruct-course">
    <div className="instruct-title">
      <Cover src={posterUrl} />
      <span><span className="instruct-subject">{discipline}</span><strong>{title}</strong></span>
    </div>
    <div className="instruct-line">
      <Identity id={participantId} name={name} />
      {progress && <Progress {...progress} unit="lesson" />}
    </div>
    {!!entries?.length && <details>
      <summary>Schedule</summary>
      <ul>{entries.map((entry, index) => <li className="instruct-line" key={index}>
        {entry.title}{entry.date && <time dateTime={entry.date}>{entry.date}</time>}
      </li>)}</ul>
    </details>}
    {sessionId && <ActivityStatus key={sessionId} {...{ api, sessionId, onDenied }} />}
  </li>;
}

const guideLabels = { ready: 'Start lesson', active: 'Pause lesson', paused: 'Resume lesson' };
const guideActions = { ready: 'start', active: 'hold', paused: 'resume' };

function ActivityStatus({ api, sessionId, onDenied }) {
  const [watching, setWatching] = useState(false);
  const [text, setText] = useState('');
  const [media, setMedia] = useState();
  const [guide, setGuide] = useState(null);
  // A sent tap waits here for its reply, so the control stays and reports the outcome.
  const [sent, setSent] = useState(null);
  const [problem, setProblem] = useState('');
  const link = useRef();
  const tap = useRef(null);
  useEffect(() => {
    if (!watching) return;
    let active = true;
    const socket = api.activitySocket();
    link.current = socket;
    const settle = message => { tap.current = null; setSent(null); setProblem(message); };
    const send = type => socket.send(JSON.stringify({ type, sessionId }));
    socket.onopen = () => send('observe');
    socket.onmessage = event => {
      const frame = JSON.parse(event.data);
      if (!active) return;
      if (frame.type === 'guide' && tap.current) {
        if (frame.status === 'accepted') return settle('');
        // The reply carries no reason. The next snapshot tells the two apart.
        tap.current.refused = true;
        return send('refresh');
      }
      if (frame.type === 'snapshot' && frame.sessionId === sessionId) {
        setMedia(frame.media);
        setGuide(frame.guidance ? frame : null);
        setText('Activity ' + frame.activity + ' of ' + frame.total + ' · ' + frame.state
          + (frame.guardianPresent ? ' · Guardian present' : ''));
        if (tap.current?.refused) {
          settle(!frame.guidance ? 'Guidance is no longer available for this lesson. Nothing happened.'
            : frame.revision !== tap.current.revision ? 'The lesson changed before your tap arrived. Nothing happened. Check the status and try again.'
              : 'Someone else is directing this lesson right now. Nothing happened. Try again in a moment.');
        }
      }
    };
    socket.onclose = event => {
      if (!active) return;
      if (event.code === 1008) return onDenied();
      setGuide(null);
      setText('Connection lost.');
      settle(tap.current ? 'Connection lost before the lesson answered. Observe the lesson again to see whether your tap went through.' : '');
      setWatching(false);
    };
    const timer = setInterval(() => {
      if (tap.current && Date.now() - tap.current.at >= 15000) {
        settle('The lesson did not answer. Check the status and try again.');
      }
      if (socket.readyState === 1) send('refresh');
    }, 10000);
    return () => { active = false; clearInterval(timer); socket.close(); tap.current = null; };
  }, [watching, api, sessionId, onDenied]);
  function direct() {
    const action = guideActions[guide.state];
    if (!action || tap.current) return;
    if (link.current?.readyState !== 1) return setProblem('Not connected to the lesson. Nothing was sent. Try again in a moment.');
    tap.current = { revision: guide.revision, at: Date.now() };
    setSent(guide.state);
    setProblem('');
    link.current.send(JSON.stringify({ type: 'guide', id: crypto.randomUUID(), sessionId, action, revision: guide.revision }));
  }
  return <div className="instruct-line">
    <Button density="compact" variant="secondary" onClick={() => {
      setMedia(null);
      setGuide(null);
      setSent(null);
      setProblem('');
      setText(watching ? '' : 'Connecting…');
      setWatching(!watching);
    }}>{watching ? 'Stop observing' : 'Observe lesson'}</Button>
    <span role="status">{text}</span>
    {watching && media && <MediaControls api={api} key={media} token={media} />}
    {guide && guideLabels[guide.state] && <Button density="compact" disabled={Boolean(sent)} onClick={direct}>{guideLabels[guide.state]}</Button>}
    {sent && <span role="status">Sending…</span>}
    {problem && <p role="alert">{problem}</p>}
  </div>;
}
