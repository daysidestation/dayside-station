import { Fragment } from 'react';
import { useLocation } from 'react-router-dom';
import { SchoolButton } from '../portal/SchoolButton.jsx';
import { teacherDayPath, teacherSectionPath } from './teacherUrl.js';
import { humanDate } from './teacherDates.js';
import {
  CurriculumView, DashboardView, OperationsView, QueueView, SessionInspector, CoinsRosterView,
} from "./WorkspaceViews.jsx";
import LearnerPage, { LEARNER_FOLDS } from "./LearnerPage.jsx";

/** Old learner tab sections that are folds now; their path becomes the day. */
const FOLD_SECTIONS = new Set(LEARNER_FOLDS.map((fold) => fold.id));

// The native views retain their own commands, projections and error boundaries.
// Only a change of verified account should discard an in-progress draft.
export function InstructPanels({ route, actor, actions }) {
  const location = useLocation();
  const { kids, learner, backlog, studyDay, goDay, goGlobal, goLearner, goSession,
    navigate, PianoProgramsPanel, renderAssignments } = actions;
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
      operations: <>
        <nav className="teacher-fix-nav" aria-label="Admin repair">
          <a href="/admin/school/sessions">Work sessions</a>
          <a href="/admin/school/planning">School planning</a>
          <a href="/admin/school/virtual-console">Virtual console</a>
        </nav>
        <OperationsView key={new URLSearchParams(location.search).get('unit') ?? ''} kids={kids} />
      </>,
    };
    view = route.kind === 'learner' ? null : views[route.section];
  }

  return <Fragment key={actor}>{view}</Fragment>;
}
