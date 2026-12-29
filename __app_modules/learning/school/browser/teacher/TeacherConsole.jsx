import { useSchoolApi } from '../runtime/useSchoolApi.js';
import { SchoolSurfaceProvider } from '../portal/SchoolSurface.jsx';
import { useLocation, useNavigate } from 'react-router-dom';
import { ErrorState, LoadingState, StateMessage } from '#frontend/lib/ui/states.jsx';
import { SchoolButton } from '../portal/SchoolButton.jsx';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import ProfilePicker from "../../../../../frontend/src/lib/identity/ProfilePicker.jsx";
import ProfileAvatar from "../../../../../frontend/src/lib/identity/ProfileAvatar.jsx";
import LogBookSheet from "./panels/LogBookSheet.jsx";
import { TeacherProfileProvider, useTeacherProfile } from "./TeacherProfileContext.jsx";

import { teacherLog } from "./teacherLog.js";
import { useBacklog } from "./useBacklog.js";
import {
  consoleLinkTarget, teacherDayPath, teacherLearnerPath, teacherSectionPath, teacherSessionPath,
} from "./teacherUrl.js";
import { teacherLocation } from '../teacher-location.mjs';
import { humanDate, localDay } from "./teacherDates.js";
import TabErrorBoundary from "./TabErrorBoundary.jsx";
import {
  CurriculumView, DashboardView, OperationsView, QueueView, SessionInspector, CoinsRosterView,
} from "./WorkspaceViews.jsx";
import LearnerPage, { LEARNER_FOLDS } from "./LearnerPage.jsx";

/** Old learner tab sections that are folds now; their path becomes the day. */
const FOLD_SECTIONS = new Set(LEARNER_FOLDS.map((fold) => fold.id));
import "./Teacher.scss";

const GLOBAL_NAV = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'queue', label: 'Queue' },
  { id: 'curriculum', label: 'Manage' },
  { id: 'coins', label: 'Coins' },
  { id: 'operations', label: 'Fix' },
];

function SchoolPanels({ PianoProgramsPanel, onDenied, renderAssignments }) {
  const schoolApi = useSchoolApi();
  const {
    status, configured, notSetUp, teachers, currentTeacher, claim, release,
    pickerOpen, openPicker, closePicker,
  } = useTeacherProfile();
  const location = useLocation();
  const changeLocation = useNavigate();
  const route = teacherLocation(location).route;
  const [rosterFailed, setRosterFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [kids, setKids] = useState(null);
  const backlog = useBacklog();
  const [logBookOpen, setLogBookOpen] = useState(false);
  const logBookOpenerRef = useRef(null);
  const mainRef = useRef(null);
  // Origin fields survive across panels. Panel-local selectors (reading,
  // selected repair, open fold) are intentionally reset by fresh navigation.
  const navigate = useCallback((path, replace = false) => {
    if (!replace && !path.includes('#')) {
      const [pathname, search] = path.split('?');
      const current = new URLSearchParams(search);
      const retained = [];
      // The path wins over stale selectors when leaving a learner's record.
      // Keep day independent because it can identify repair evidence.
      if (route.kind === 'learner' && teacherLocation({ pathname }).route.kind === 'section') {
        for (const [key, value] of [['participantId', route.learnerId], ['studyDay', route.studyDay]]) {
          if (value && !current.has(key)) {
            retained.push(key + '=' + encodeURIComponent(value));
            current.set(key, value);
          }
        }
      }
      for (const part of location.search.slice(1).split('&')) {
        const key = new URLSearchParams(part).keys().next().value;
        if (key && !['fold', 'reading', 'learner', 'unit', 'reason', 'subject', 'bank', 'open', 'from'].includes(key)
          && !(route.kind === 'session' && key === 'studyDay') && !current.has(key)) retained.push(part);
      }
      if (retained.length) path += (path.includes('?') ? '&' : '?') + retained.join('&');
      path += location.hash;
    }
    if (location.pathname + location.search + location.hash === path) return;
    changeLocation(path, { replace, state: location.state });
  }, [changeLocation, location, route.kind, route.learnerId, route.studyDay]);

  useLayoutEffect(() => {
    const root = mainRef.current;
    if (!root) return;
    const main = root.closest('main');
    if (main) main.scrollTop = 0;
    root.focus({ preventScroll: true });
  }, [location.pathname, status, kids]);

  // One delegated handler for every console link (see `consoleLinkTarget`).
  const onLinkClick = useCallback((event) => {
    const path = consoleLinkTarget(event);
    if (!path) return;
    event.preventDefault();
    navigate(path);
  }, [navigate]);

  useEffect(() => {
    let alive = true;
    schoolApi.roster().then(({ ok, status, data }) => {
      if (!alive) return;
      if (status === 401 || status === 403) {
        setRosterFailed(true);
        onDenied?.();
      } else if (ok && Array.isArray(data)) {
        setKids(data);
      } else {
        setRosterFailed(true);
        teacherLog.fetch('roster-failed', { status: ok ? 200 : 'unavailable' });
      }
    }).catch(() => {
      if (alive) setRosterFailed(true);
    });
    return () => { alive = false; };
  }, [schoolApi, attempt, onDenied]);

  useEffect(() => {
    // `/students/:id/overview` is a retired alias of the Day record (trim
    // 5.6) — canonicalize the bookmark to the bare learner path (the Day
    // record) instead of rendering a second view at the old URL.
    if (route.kind === 'learner' && route.section === 'overview' && route.learnerId) {
      navigate(`${route.base}/students/${encodeURIComponent(route.learnerId)}${location.search}${location.hash}`, true);
    }
  }, [route, navigate]);

  if (rosterFailed) return <ErrorState title="Student roster unavailable." onRetry={() => {
    setRosterFailed(false);
    setAttempt(value => value + 1);
  }} />;
  if (status !== 'ready' || !kids) return <LoadingState label="School workspace" />;

  const learner = kids.find((kid) => kid.id === route.learnerId) ?? null;
  const goGlobal = (section) => navigate(teacherSectionPath(section, route.base));
  const goLearner = (learnerId, section = 'day', detail = null) => navigate(teacherLearnerPath(learnerId, section, detail, route.base));
  const goSession = (sessionId, origin = {}) => navigate(teacherSessionPath(route.learnerId, sessionId, route.base, origin));
  const studyDay = route.studyDay ?? localDay();
  const goDay = (nextDay, { repairOpen = false } = {}) => {
    // Fix owns day as its evidence date even if another fold was opened last.
    // The dated path and studyDay change the displayed record independently.
    const query = new URLSearchParams(location.search);
    const repairDay = repairOpen || route.section === 'operations' || query.get('fold') === 'operations'
      || ['reason', 'subject', 'unit'].some(key => query.has(key));
    // Keep unrelated fields byte-for-byte, including repeated and nested values.
    // A session's from/day origin is consumed when returning to the learner.
    const legacyFold = route.kind === 'learner' && FOLD_SECTIONS.has(route.section) ? route.section : null;
    const parts = location.search.slice(1).split('&').filter(Boolean);
    let hasFold = false;
    const kept = [];
    for (const part of parts) {
      const key = new URLSearchParams(part).keys().next().value;
      if (route.kind === 'session' && (key === 'from' || key === 'studyDay')) continue;
      if (key === 'fold') hasFold = true;
      if (key === 'studyDay' || (key === 'day' && !repairDay)) kept.push(key + '=' + encodeURIComponent(nextDay));
      else if (key === 'fold' && legacyFold) kept.push('fold=' + legacyFold);
      else kept.push(part);
    }
    if (legacyFold && !hasFold) kept.push('fold=' + legacyFold);
    const search = kept.length ? '?' + kept.join('&') : '';
    navigate(teacherDayPath(route.learnerId, nextDay, route.base) + search + location.hash);
  };

  const noTeachers = !configured || teachers.length === 0;
  let view;
  if (route.kind === 'not-found') {
    view = <section className="teacher-panel"><h2 className="teacher-panel__title">Page not found</h2><p className="teacher-panel__empty">This School address is unavailable.</p><SchoolButton variant="plain" type="button" onClick={() => goGlobal('dashboard')}>Return to dashboard</SchoolButton></section>;
  } else if (route.kind === 'session') {
    // Back returns to the view that opened the session (?from=today → the
    // dashboard digest), not always History. The dashboard return carries the
    // learner as `?open=`, so the roster card the lesson came from is open again.
    const origin = new URLSearchParams(location.search);
    const from = origin.get('from');
    const originDay = origin.get('studyDay');
    const dashboardBack = () => navigate(`${teacherSectionPath('dashboard', route.base)}${route.learnerId ? `?open=${encodeURIComponent(route.learnerId)}` : ''}`);
    // Where Back goes, by the view that opened the session (`?from=`).
    const ORIGINS = {
      day: /^\d{4}-\d{2}-\d{2}$/.test(originDay ?? '') ? [`Back to ${humanDate(originDay)}`, () => goDay(originDay)] : null,
      today: ['Back to dashboard', dashboardBack],
      queue: ['Back to action queue', () => goGlobal('queue')],
      operations: ['Back to Fix', () => goGlobal('operations')],
    };
    // Own keys only: `?from=constructor` must not reach Object.prototype.
    const [backLabel, onBack] = (Object.hasOwn(ORIGINS, from ?? '') ? ORIGINS[from] : null)
      ?? (route.learnerId ? ['Back to history', () => goLearner(route.learnerId, 'history')] : ['Back to dashboard', dashboardBack]);
    view = <SessionInspector key={route.sessionId} learnerId={route.learnerId} sessionId={route.sessionId} kids={kids}
      backLabel={backLabel} onBack={onBack} />;
  } else if (route.kind === 'learner' && learner) {
    // One page per child (owner ruling 2026-10-29): the day, then folds. A
    // section in the URL opens that fold; opening one writes it back.
    // Keyed by child: another child's page starts with every fold closed.
    // The fold rides in `?fold=` on the day's own path (see LearnerPage).
    view = <LearnerPage key={learner.id} learner={learner} route={route} kids={kids} studyDay={studyDay}
      onChangeStudyDay={goDay}
      onOpenSession={(sessionId) => goSession(sessionId, { from: 'day', studyDay })}
      onOpenSessionFrom={(sessionId, from) => goSession(sessionId, { from })}
      onReplaceUrl={(params) => {
        // A course drill-in (`/courses/:courseId`) keeps its path: rewriting
        // it to the day would drop the course the Courses fold is showing.
        const path = FOLD_SECTIONS.has(route.section) && !route.courseId
          ? teacherDayPath(learner.id, route.studyDay, route.base)
          : location.pathname;
        const search = params.toString();
        navigate(`${path}${search ? `?${search}` : ''}${location.hash}`, true);
      }}
      PianoProgramsPanel={PianoProgramsPanel} renderAssignments={renderAssignments} />;
  } else {
    const views = {
      dashboard: <DashboardView kids={kids} onSelectLearner={(id) => goLearner(id)} backlog={backlog} onOpenQueue={() => goGlobal('queue')} />,
      queue: <QueueView kids={kids} onChanged={backlog.refresh} />,
      curriculum: <CurriculumView kids={kids} courseId={route.courseId} lessonId={route.lessonId} />,
      coins: <CoinsRosterView onSelectLearner={(id) => goLearner(id, 'coins')} />,
      // Keyed by the preselected lesson only: a link with a different `?unit=`
      // is a fresh repair, but picking a child (`?learner=`) must not remount
      // the page and drop a half-filled form.
      operations: <OperationsView key={new URLSearchParams(location.search).get('unit') ?? ''} kids={kids} />,
    };
    view = route.kind === 'learner' ? null : views[route.section];
  }

  return (
    <div className="teacher-workspace" data-ime="off" onClick={onLinkClick}>
      <div className="teacher-tools">
        <nav aria-label="Workspace">
          {GLOBAL_NAV.map(({ id, label }) => <SchoolButton key={id} variant="plain" type="button"
            aria-current={route.kind === 'section' && route.section === id ? 'page' : undefined}
            onClick={() => goGlobal(id)}>
            {label}{id === 'queue' && backlog.total > 0 && <b aria-label={backlog.total + ' items waiting'}>{backlog.total}</b>}
          </SchoolButton>)}
          <SchoolButton variant="secondary" type="button" ref={logBookOpenerRef}
            onClick={() => setLogBookOpen(true)}>Log book</SchoolButton>
        </nav>
        {noTeachers ? (
          <div className="teacher-console__no-teachers">{configured ? 'Configured teachers do not resolve to the roster.' : 'No teachers yet'}</div>
        ) : (
          <div className="teacher-console__identity">
            <SchoolButton variant="secondary" type="button" className="teacher-console__chip" onClick={openPicker}
              data-claimed={Boolean(currentTeacher)} aria-label={currentTeacher ? `Switch instructor, currently ${currentTeacher.name}` : 'Choose instructor'}>
              {currentTeacher ? <><ProfileAvatar id={currentTeacher.id} name={currentTeacher.name} /><span>{currentTeacher.name}</span></> : <span>Choose instructor</span>}
            </SchoolButton>
            {currentTeacher && <SchoolButton variant="plain" type="button" className="teacher-console__sign-out" onClick={release}>Clear instructor</SchoolButton>}
          </div>
        )}
      </div>
      {kids.length > 0 && <nav className="teacher-students" aria-label="Students">
        <strong>Learners</strong>
        {kids.map(kid => <SchoolButton key={kid.id} variant="plain" type="button"
          aria-current={kid.id === route.learnerId ? 'page' : undefined} onClick={() => goLearner(kid.id)}>
          <span aria-hidden="true"><ProfileAvatar id={kid.id} name={kid.name} /></span>{kid.name}
        </SchoolButton>)}
      </nav>}
      <div ref={mainRef} className="teacher-workspace__main" tabIndex={-1}>
        {backlog.failed && <StateMessage role="status" state="unavailable">
          Action-queue totals unavailable. Open the queue for item-level status.
        </StateMessage>}
        {notSetUp && (
          <section className="teacher-panel" role="status">
            <h2 className="teacher-panel__title">School is not set up yet</h2>
            <p className="teacher-panel__empty">Choose the teachers and learners in School’s settings, then come back here to assign courses and review work.</p>
          </section>
        )}
        {!learner && route.kind === 'learner' ? (
          <section className="teacher-panel"><h2 className="teacher-panel__title">Student not found</h2><p className="teacher-panel__empty">This bookmark names a learner who is no longer on the roster.</p><SchoolButton variant="plain" type="button" onClick={() => goGlobal('dashboard')}>Return to dashboard</SchoolButton></section>
        ) : (
          <TabErrorBoundary tab={route.section} resetKey={`${route.learnerId ?? ''}:${route.sessionId ?? ''}`}>{view}</TabErrorBoundary>
        )}
      </div>
      <LogBookSheet open={logBookOpen} onClose={() => setLogBookOpen(false)} returnFocusRef={logBookOpenerRef} />
      <ProfilePicker open={pickerOpen} users={teachers} activeId={currentTeacher?.id} onPick={claim} onDismiss={closePicker} timeoutMs={600000} title="Who’s teaching?" />
    </div>
  );
}

export default function TeacherConsole({ PianoProgramsPanel, onDenied, renderAssignments } = {}) {
  return <SchoolSurfaceProvider surfaceId="teacher" density="compact" embedded><TeacherProfileProvider><SchoolPanels PianoProgramsPanel={PianoProgramsPanel} onDenied={onDenied} renderAssignments={renderAssignments} /></TeacherProfileProvider></SchoolSurfaceProvider>;
}
