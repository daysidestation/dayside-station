import { useSchoolApi } from '../runtime/useSchoolApi.js';
import { SchoolSurfaceProvider } from '../portal/SchoolSurface.jsx';
import { useLocation, useNavigate } from 'react-router-dom';
import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
import { SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import { ErrorState } from '#frontend/lib/ui/states.jsx';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import ConsoleShape from './ConsoleShape.jsx';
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
import { localDay } from "./teacherDates.js";
import TabErrorBoundary from "./TabErrorBoundary.jsx";
import { LEARNER_FOLDS } from './LearnerPage.jsx';
import { InstructPanels } from './instructPanels.jsx';
const FOLD_SECTIONS = new Set(LEARNER_FOLDS.map(fold => fold.id));
import "./Teacher.scss";

const GLOBAL_NAV = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'queue', label: 'Queue' },
  { id: 'curriculum', label: 'Manage' },
  { id: 'coins', label: 'Coins' },
  { id: 'operations', label: 'Fix' },
];

function BacklogShape() {
  return <span aria-hidden="true"><SkeletonText width="12em" /></span>;
}

function SchoolPanels({ panelKey, actor, PianoProgramsPanel, onDenied, renderAssignments }) {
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

  const admission = rosterFailed ? 'failed' : status !== 'ready' || !kids ? 'loading' : 'loaded';
  const timing = useLoadingRegion('SchoolPanels', 'Console', admission);
  const totals = backlog.pending ? 'loading' : backlog.failed ? 'failed' : backlog.total ? 'loaded' : 'empty';
  const backlogTiming = useLoadingRegion('SchoolPanels', 'Backlog', backlog.settled && backlog.pending ? null : totals);
  useLoadingRegion('SchoolPanels', 'Backlog', backlog.settled ? totals : null, 'refresh');

  if (rosterFailed) return <ErrorState title="Student roster unavailable." onRetry={() => {
    setRosterFailed(false);
    setAttempt(value => value + 1);
  }} />;
  if (admission === 'loading') return <DataSlot timing={timing} componentId="SchoolPanels" regionId="Console" name="School workspace" outcome="loading" placeholder={ConsoleShape} />;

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
  return (
    <div className="teacher-workspace" data-ime="off" onClick={onLinkClick}>
      <div className="teacher-tools">
        <nav aria-label="Workspace">
          {GLOBAL_NAV.map(({ id, label }) => <SchoolButton key={id} variant="plain" type="button"
            aria-current={route.kind === 'section' && route.section === id ? 'page' : undefined}
            onClick={() => goGlobal(id)}>
            {label}{id === 'queue' && <span className="teacher-queue-count">
              {backlog.total > 0 && <b aria-label={backlog.total + ' items waiting'}>{backlog.total}</b>}
            </span>}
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
        <div className="teacher-queue-status">
          {backlog.pending && !backlog.settled
            ? <DataSlot componentId="SchoolPanels" regionId="Backlog" timing={backlogTiming}
                name="action queue totals" outcome="loading" placeholder={BacklogShape} />
            : backlog.failed && <div role="status">Action-queue totals unavailable.
              <SchoolButton variant="plain" disabled={backlog.pending} onClick={backlog.refresh}>Retry</SchoolButton>
            </div>}
        </div>
        {notSetUp && (
          <section className="teacher-panel" role="status">
            <h2 className="teacher-panel__title">School is not set up yet</h2>
            <p className="teacher-panel__empty">Choose the teachers and learners in School’s settings, then come back here to assign courses and review work.</p>
          </section>
        )}
        {!learner && route.kind === 'learner' ? (
          <section className="teacher-panel"><h2 className="teacher-panel__title">Student not found</h2><p className="teacher-panel__empty">This bookmark names a learner who is no longer on the roster.</p><SchoolButton variant="plain" type="button" onClick={() => goGlobal('dashboard')}>Return to dashboard</SchoolButton></section>
        ) : (
          <TabErrorBoundary key={panelKey} tab={route.section} resetKey={`${route.learnerId ?? ''}:${route.sessionId ?? ''}`}>
            <InstructPanels route={route} actor={actor} actions={{ kids, learner, backlog, studyDay, goDay,
              goGlobal, goLearner, goSession, navigate, PianoProgramsPanel, renderAssignments }} />
          </TabErrorBoundary>
        )}
      </div>
      <LogBookSheet open={logBookOpen} onClose={() => setLogBookOpen(false)} returnFocusRef={logBookOpenerRef} />
      <ProfilePicker open={pickerOpen} users={teachers} activeId={currentTeacher?.id} onPick={claim} onDismiss={closePicker} timeoutMs={600000} title="Who’s teaching?" />
    </div>
  );
}

export default function TeacherConsole({ verifyActor, ...props } = {}) {
  return <SchoolSurfaceProvider surfaceId="teacher" density="compact" embedded>
    <TeacherProfileProvider verifyActor={verifyActor}><SchoolPanels {...props} /></TeacherProfileProvider>
  </SchoolSurfaceProvider>;
}
