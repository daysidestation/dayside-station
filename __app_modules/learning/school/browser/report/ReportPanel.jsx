import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { dataOutcome } from '#frontend/lib/ui/dataOutcome.js';
import { SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import { createSchoolResourceStore } from '../runtime/schoolResources.js';
import { useSchoolResource } from '../runtime/useSchoolResource.js';
import { useSchoolSurface } from '../portal/SchoolSurface.jsx';
import { SchoolActivityFrame } from '../portal/SchoolActivityFrame.jsx';
import { useSchoolApi } from '../runtime/useSchoolApi.js';
import { SchoolSelect } from '../portal/SchoolSelect.jsx';
import { SchoolButton } from '../portal/SchoolButton.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';


import MetricTile from "./MetricTile.jsx";
import CurriculumHistoryOverview from "../progress/CurriculumHistoryOverview.jsx";
import InstructionalInsightsOverview from "../progress/InstructionalInsightsOverview.jsx";
import { useTeacherToday } from "./useTeacherToday.js";
import { labelize } from "../teacher/labelize.js";
import { recentScoreTitle } from "../progress/scoreLabel.js";

/**
 * The aggregate board: every program × every learner, in one shape.
 *
 * Renders entirely from the closed report contract, so it has no knowledge of
 * quizzes, courses or sentence ladders and gains no branch when a program is
 * added. Both scopes live on one screen because that is how the Portal is
 * actually used — an admin glances at everyone, a child taps their own face.
 *
 * `next` is the field this view exists for, so it is the loudest thing on each
 * card. A blocked step always names its remedy; the contract guarantees the
 * string is there.
 */

const STATE_LABEL = {
  blocked: 'Blocked',
  active: 'In progress',
  idle: 'Paused',
  'not-started': 'Not started',
  complete: 'Complete',
};

function relativeDay(iso) {
  if (!iso) return null;
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  if (!Number.isFinite(days)) return null;
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  const years = Math.floor(days / 365);
  return `${years} ${years === 1 ? 'year' : 'years'} ago`;
}

const SESSION_STATE_LABEL = {
  blocked: 'Blocked',
  active: 'Active',
  idle: 'Paused',
  'not-started': 'Not started',
  complete: 'Complete',
};

/**
 * "Today" strip — attempts, sessions in flight, and anything waiting on a
 * grown-up, for ONE learner (Task 6's `GetTeacherToday`). Rendered beside that
 * learner's program cards so the household teacher sees today before the
 * historical board underneath it.
 *
 * The pending-review badge is the only navigation this view has ever needed
 * to a DIFFERENT app: the review queue lives in Admin (`/admin/school/review`,
 * behind its own auth gate), not on this kiosk board, so it is a real link —
 * a broken/dead link would be worse than the count alone, but a link that
 * goes nowhere is worse than either.
 */
function TodayStrip({ digest, kidMode = false }) {
  // An absent digest can mean the daily lifecycle is not wired. Only a
  // returned row can establish that its attempt and session counts are zero.
  if (!digest) return <p className="school-report__today school-report__today-empty">Daily activity summary unavailable</p>;

  const { attemptsToday = 0, correctToday = 0, sessionsToday = [], pendingReview = 0 } = digest;
  const hasWork = attemptsToday > 0 || sessionsToday.length > 0;

  return (
    <div className="school-report__today">
      {hasWork ? (
        <>
          <span className="school-report__today-stat">
            {attemptsToday} {attemptsToday === 1 ? 'attempt' : 'attempts'} today
            {attemptsToday > 0 && ` · ${correctToday} correct`}
          </span>
          {sessionsToday.length > 0 && (
            <span className="school-report__today-sessions">
              {sessionsToday.map((s, i) => (
                 
                <span key={`${s.unitId ?? 'unit'}-${i}`} className="school-report__today-session">
                  {s.unitId ?? 'Unnamed unit'} · {SESSION_STATE_LABEL[s.state] ?? s.state ?? 'in progress'}
                </span>
              ))}
            </span>
          )}
        </>
      ) : (
        <span className="school-report__today-empty">No attempts or sessions logged today</span>
      )}

      {pendingReview > 0 && (kidMode ? (
        // A kid's board never links into the admin app; the same fact in
        // their terms — waiting is normal, not their problem to fix.
        <span className="school-report__today-badge">
          {pendingReview} waiting for a grown-up to check
        </span>
      ) : (
        <a href="/admin/school/review" className="school-report__today-badge">
          {pendingReview} {pendingReview === 1 ? 'item needs' : 'items need'} marking
        </a>
      ))}
    </div>
  );
}

function ProgramCard({ report }) {
  return (
    <article className={`school-report__card is-${report.state}`}>
      <header className="school-report__card-head">
        {/* Human words, never slugs, on a child's board (M9 fix 1). */}
        <h4 className="school-report__program">{labelize(report.label)}</h4>
        <span className={`school-report__state is-${report.state}`}>
          {STATE_LABEL[report.state] ?? labelize(report.state)}
        </span>
      </header>

      {report.headline && <p className="school-report__headline">{report.headline}</p>}

      {report.next && (
        <p className={`school-report__next${report.next.blocked ? ' is-blocked' : ''}`}>
          <span className="school-report__next-label">
            {report.next.blocked ? report.next.blockedReason : report.next.label}
          </span>
          {!report.next.blocked && report.next.detail && (
            <span className="school-report__next-detail">{report.next.detail}</span>
          )}
        </p>
      )}

      {report.metrics.length > 0 && (
        <div className="school-report__metrics">
          {report.metrics.map((m) => <MetricTile key={m.id} metric={m} />)}
        </div>
      )}

      {report.lastActivity && (
        <p className="school-report__seen">Last studied {relativeDay(report.lastActivity)}</p>
      )}
    </article>
  );
}

function FlashcardProgress({ report }) {
  const decks = report?.decks ?? [];
  if (!decks.length) return null;
  return <section className="school-report__flashcards" aria-label="Flashcard progress"><h3>Flashcards</h3><div className="school-report__cards">{decks.map((deck) => {
    const counts = deck.summary?.counts ?? {};
    return <article className="school-report__card" key={deck.id}><h4 className="school-report__program">{deck.title}</h4><p className="school-report__headline">{counts.due ?? 0} due · {counts.new ?? 0} new · {counts.mastered ?? 0} mastered</p><p className="school-report__seen">{counts.reviewed ?? 0} reviews · {Math.floor((counts.activeSeconds ?? 0) / 60)} active min</p></article>;
  })}</div></section>;
}

function ProgressOverview({ setFocus, progress, optionRead, subjects, periodId, setPeriodId, subjectId, setSubjectId, coreOnly, setCoreOnly, focus, learnerName, kidMode = false }) {
  const periodRef = useRef(null);
  const options = optionRead.data;
  const snapshot = progress.data;
  const summary = snapshot?.summary;
  const filtered = Boolean(periodId || subjectId || coreOnly);
  const subjectIds = [...new Set([...subjects, ...(subjectId ? [subjectId] : [])])];
  return (
    <section className="school-progress" aria-label="Learning progress">
      <div className="school-progress__title">
        <h2 className="school-progress__heading">{focus ? (learnerName ? `${learnerName}’s progress` : 'Learner progress') : 'Household progress'}</h2>
        {focus && !kidMode && (
          <SchoolButton variant="secondary" density="compact" type="button" className="school-report__all" onClick={() => setFocus(null)}>
            ‹ Everyone
          </SchoolButton>
        )}
      </div>
      <div className="school-progress__filters">
        <DataSlot componentId="ReportContent" regionId="periods" name="periods"
          outcome={dataOutcome(optionRead)} onRetry={optionRead.retry} placeholder={PeriodShape}
          className="school-progress__period"
          header={
            <label>
              Period
              <SchoolSelect ref={periodRef} aria-label="Academic period" disabled={!options}
                value={periodId} onChange={event => setPeriodId(event.target.value)}>
                <option value="">{options ? 'All time' : ''}</option>
                {(options?.periods ?? []).map(period => (
                  <option key={period.periodId} value={period.periodId}>{period.label}</option>
                ))}
              </SchoolSelect>
            </label>
          } />
        <label>
          Subject
          <SchoolSelect aria-label="Subject" value={subjectId} onChange={(event) => setSubjectId(event.target.value)}>
            <option value="">All subjects</option>
            {subjectIds.map(id => <option key={id} value={id}>{labelize(id)}</option>)}
          </SchoolSelect>
        </label>
        <label className="school-progress__check">
          <input type="checkbox" checked={coreOnly} onChange={(event) => setCoreOnly(event.target.checked)} />
          Hide electives
        </label>
        {filtered && <SchoolButton className="school-progress__clear" variant="plain" density="compact" onClick={() => {
          setPeriodId('');
          setSubjectId('');
          setCoreOnly(false);
          periodRef.current?.focus();
        }}>Clear filters</SchoolButton>}
      </div>

      <DataSlot key={JSON.stringify([focus, periodId, subjectId, coreOnly])} componentId="ReportContent" regionId="progress" name="progress"
        className="school-progress__results"
        outcome={dataOutcome({ ...progress, isEmpty: () => filtered && summary?.evidenceCount === 0 })}
        placeholder={ProgressShape} count={kidMode ? 3 : 4} onRetry={progress.retry}
        refreshing={progress.refreshing} refreshFailed={Boolean(progress.data && progress.error && !progress.refreshing)}
        empty={<div className="school-progress__no-match">
          <div className="ds-slot__held"><ProgressShape count={kidMode ? 3 : 4} /></div>
          <p role="status">No progress matches these filters.</p>
        </div>}>
        {summary && (
          <div className="school-progress__summary">
            <ProgressFigure label="Questions" value={summary.responseCount.toLocaleString()} />
            <ProgressFigure label={summary.pendingCount > 0 && summary.scorePercent != null ? 'Provisional accuracy' : 'Accuracy'} value={summary.scorePercent == null ? '—' : `${summary.scorePercent}%`} />
            <ProgressFigure label="Activity completions" value={summary.completionCount.toLocaleString()} />
            {/* "Pending sync" is infrastructure gossip on a child's dashboard
                (design audit) — teachers keep it, kids don't. */}
            {!kidMode && <ProgressFigure label="Pending sync" value={summary.pendingCount.toLocaleString()} pending={summary.pendingCount > 0} />}
          </div>
        )}
      </DataSlot>
    </section>
  );
}

// The summary has a predictable size. Lists and history can grow without
// moving the learner controls when they follow the program cards.
function ProgressDetails({ snapshot, options, focus, onFollowUp, kidMode }) {
  const learnerNames = new Map((options?.learners ?? []).map((learner) => [learner.id, learner.name]));
  return (
    <section className="school-progress" aria-label="Progress details">
      {snapshot.followUps.length > 0 && (
        <section className="school-progress__follow-ups" aria-label="Follow-up practice">
          <h3>Follow-up practice</h3>
          <ul className="school-progress__actions" role="list">
            {snapshot.followUps.map((action) => {
              const canStart = action.availability === 'ready' && focus && action.learnerId === focus && onFollowUp;
              const learner = learnerNames.get(action.learnerId);
              const reason = action.availability !== 'ready'
                ? action.reason || 'This practice is unavailable right now.'
                : !focus ? (learner ? `Open ${learner}’s progress to start.` : 'Open the learner’s progress to start.')
                  : 'This practice cannot be started here.';
              return (
                <li key={action.actionId}>
                  {canStart ? (
                    <SchoolButton variant="secondary" density="compact" onClick={() => onFollowUp(action)}>
                      {action.label}
                    </SchoolButton>
                  ) : (
                    <div className="school-progress__unavailable">
                      <strong>{action.label}</strong>
                      <p>{reason}</p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <CurriculumHistoryOverview history={snapshot.curriculumHistory} />

      {snapshot.recentScores.length > 0 && (
        <div className="school-progress__recent">
          <h3>Recent scores</h3>
          <div className="school-progress__score-list">
            {snapshot.recentScores.map((score) => (
              <article key={`${score.learnerId}:${score.assessmentId}`} className="school-progress__score">
                <strong>{recentScoreTitle(score)}</strong>
                {!focus && <span className="school-progress__score-learner">{learnerNames.get(score.learnerId) ?? score.learnerId}</span>}
                <div className="school-progress__score-details">
                  <span className="school-progress__score-value">{score.score.correct}/{score.score.total}{Number.isFinite(score.score.percent) && ` · ${score.score.percent}%`}</span>
                  <span className="school-progress__score-when">{relativeDay(score.occurredAt)}</span>
                  {score.verification === 'pending' && <span className="school-progress__pending">{kidMode ? 'Score not yet confirmed' : 'Pending sync'}</span>}
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function ProgressFigure({ label, value, pending = false }) {
  return (
    <div className={`school-progress__figure${pending ? ' is-pending' : ''}`}>
      <span>{label}</span>
      <strong style={{ minHeight: '1lh' }}>{value}</strong>
    </div>
  );
}

export default function ReportPanel(props) {
  const { surfaceId, deviceId } = useSchoolSurface();
  return (
    <SchoolActivityFrame className="school-report-workspace" title={props.kidMode ? 'My progress' : 'Progress reports'}>
      <ReportContent key={JSON.stringify([surfaceId, deviceId])} {...props} />
    </SchoolActivityFrame>
  );
}

function ReportContent({ userId = null, onFollowUp = null, kidMode = false }) {
  const schoolApi = useSchoolApi();
  const { surfaceId, deviceId } = useSchoolSurface();
  // Update drill-down during render so that no commit can pair a new
  // signed-in user with a previous learner's programs or practice actions.
  const [account, setAccount] = useState(userId);
  const [focus, setFocus] = useState(userId);
  if (account !== userId) {
    setAccount(userId);
    setFocus(userId);
  }
  const [subjectHistory, setSubjectHistory] = useState(null);
  const [periodId, setPeriodId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [coreOnly, setCoreOnly] = useState(false);
  const scope = [surfaceId, deviceId, userId, focus];
  // Switching views remounts the deck slot, but its request is still for
  // the same learner. Discard the shared snapshots on account changes.
  const deckStore = useMemo(() => createSchoolResourceStore(), [userId]);
  const today = useTeacherToday();
  const options = useSchoolResource({
    key: [surfaceId, deviceId, 'progress-options'],
    load: async () => {
      const response = await schoolApi.progressOptions();
      return response?.data ? response : { ok: false };
    },
  });
  const report = useSchoolResource({
    key: [...scope, 'report'],
    load: async () => {
      const response = await schoolApi.report(focus);
      return Array.isArray(response?.data?.learners) ? response : { ok: false };
    },
  });
  const progress = useSchoolResource({
    key: [...scope, 'progress', periodId, subjectId, coreOnly],
    load: async () => {
      const response = await schoolApi.progress({
        ...(focus ? { learnerId: focus } : { scopeType: 'household', scopeId: 'household' }),
        ...(periodId ? { periodId } : {}),
        ...(subjectId ? { subjectIds: [subjectId] } : {}),
        ...(coreOnly ? { excludeClassifications: ['elective'] } : {}),
        groupBy: ['subject'], recentLimit: 12,
      });
      return response?.data?.summary ? response : { ok: false };
    },
  });
  const insights = useSchoolResource({
    key: [...scope, 'insights'], enabled: !focus,
    load: () => schoolApi.instructionalInsights({ scopeType: 'household', scopeId: 'household' }),
  });
  const learners = (report.data?.learners ?? []).filter(learner => !focus || learner.id === focus);
  useEffect(() => {
    const subjects = progress.data?.facets?.subjects;
    if (!subjects) return;
    setSubjectHistory(previous => ({ focus, ids: [...new Set([
      ...(previous?.focus === focus ? previous.ids : []), ...subjects.map(subject => subject.id),
    ])] }));
  }, [focus, progress.data]);

  const filtered = Boolean(periodId || subjectId || coreOnly);
  const hasDetails = (!filtered || progress.data?.summary?.evidenceCount > 0) &&
    [progress.data?.followUps, progress.data?.recentScores, progress.data?.curriculumHistory?.roots].some(rows => rows?.length);
  const noActivity = !filtered && report.data && !report.error && !report.refreshing &&
    learners.every(learner => !learner.reports.length) && !progress.error && !progress.refreshing &&
    progress.data?.summary?.evidenceCount === 0;

  return (
    <div className="school-report">
      <ProgressOverview
        setFocus={setFocus}
        progress={progress}
        subjects={subjectHistory?.focus === focus ? subjectHistory.ids : []}
        optionRead={options}
        periodId={periodId}
        setPeriodId={setPeriodId}
        subjectId={subjectId}
        setSubjectId={setSubjectId}
        coreOnly={coreOnly}
        setCoreOnly={setCoreOnly}
        focus={focus}
        learnerName={learners.find(learner => learner.id === focus)?.name ?? options.data?.learners?.find(learner => learner.id === focus)?.name}
        kidMode={kidMode}
      />

      {/* Keep the learner and their deck details together in both scopes. */}
      <div>
        <DataSlot key={JSON.stringify([focus])} componentId="ReportContent" regionId="programs" name="program reports"
          outcome={dataOutcome({ ...report, isEmpty: () => !learners.length })}
          refreshing={report.refreshing} refreshFailed={Boolean(report.data && report.error && !report.refreshing)}
          className="school-report__programs" placeholder={ProgramsShape}
          count={!focus && schoolApi.flashcardReport ? 1 : 0} onRetry={report.retry}
          empty={!focus && noActivity ? (
            <div className="school-report__no-activity">
              <div className="ds-slot__held"><ProgramsShape count={schoolApi.flashcardReport ? 1 : 0} /></div>
              <p role="status">Nobody has started anything yet.</p>
            </div>
          ) : 'reserve'}>
          {learners.map(learner => (
            <section key={learner.id} className="school-report__learner">
              <header className="school-report__learner-head">
                {kidMode
                  ? <h2 className="school-report__learner-name">{learner.name}</h2>
                  : (
                    <SchoolButton variant="secondary" density="compact" type="button" onClick={() => setFocus(focus ? null : learner.id)}>
                      {learner.name}
                    </SchoolButton>
                  )}
                {learner.needsAttention && !kidMode && (
                  <span className="school-report__flag">Needs attention</span>
                )}
              </header>
              <div className="school-report__cards">
                {learner.reports.map((r) => <ProgramCard key={`${r.program}:${r.label}`} report={r} />)}
              </div>
              <DataSlot componentId="ReportContent" regionId="today" className="school-report__digest" name="today’s activity"
                outcome={dataOutcome({ ...today, isEmpty: () => false })} placeholder={TodayShape}
                onRetry={today.retry} refreshing={today.refreshing}
                refreshFailed={Boolean(today.data && today.error && !today.refreshing)}>
                <TodayStrip digest={today.byLearner.get(learner.id)} kidMode={kidMode} />
              </DataSlot>
              {/* Only server-returned learners initiate household deck reads. */}
              {!focus && <LearnerDecks store={deckStore} learnerId={learner.id} empty="reserve" />}
            </section>
          ))}
        </DataSlot>
        {focus && <LearnerDecks store={deckStore} key={focus} learnerId={focus}
          empty={noActivity ? <p role="status">No activity yet.</p> : hasDetails ? 'reserve' : null} />}
      </div>
      {!focus && <DataSlot componentId="ReportContent" regionId="insights" name="instructional insights"
        outcome={dataOutcome({ ...insights, data: insights.state === 'empty' ? {} : insights.data, isEmpty: body => ![body.concepts, body.items, body.pacing].some(rows => rows?.length) })}
        empty={hasDetails ? 'reserve' : null}
        placeholder={InsightsShape} onRetry={insights.retry} refreshing={insights.refreshing}
        refreshFailed={Boolean(insights.data && insights.error && !insights.refreshing)}>
        <InstructionalInsightsOverview insights={insights.data} />
      </DataSlot>}
      {hasDetails && (
        <ProgressDetails snapshot={progress.data} options={options.data}
          focus={focus} onFollowUp={onFollowUp} kidMode={kidMode} />
      )}
    </div>
  );
}

function LearnerDecks({ store, learnerId, empty }) {
  const api = useSchoolApi();
  const { surfaceId, deviceId } = useSchoolSurface();
  const decks = useSchoolResource({
    store, key: [surfaceId, deviceId, 'flashcards', learnerId], enabled: Boolean(api.flashcardReport),
    load: () => api.flashcardReport(learnerId),
  });
  if (!api.flashcardReport) return empty === 'reserve' ? null : empty;
  return (
    <DataSlot componentId="ReportContent" regionId="flashcards" name="flashcard progress" className="school-report__decks"
      outcome={dataOutcome({ ...decks, data: decks.state === 'empty' ? [] : decks.data, isEmpty: body => !body.decks?.length })}
      placeholder={DecksShape} empty={empty} onRetry={decks.retry} refreshing={decks.refreshing}
      refreshFailed={Boolean(decks.data && decks.error && !decks.refreshing)}>
      <FlashcardProgress report={decks.data} />
    </DataSlot>
  );
}

function PeriodShape() {
  return <span aria-hidden="true">
    <SkeletonText width="8ch" />
  </span>;
}

function ProgressShape({ count }) {
  return <div className="school-progress__summary" aria-hidden="true">
    {['Questions', 'Accuracy', 'Activity completions', 'Pending sync'].slice(0, count).map(label =>
      <ProgressFigure key={label} label={label} value={<SkeletonText width="35%" />} />)}
  </div>;
}

function ProgramsShape({ count: deckCount }) {
  return <section className="school-report__learner" aria-hidden="true">
    <header className="school-report__learner-head">
      <span className="ds-touch ds-touch--secondary" data-density="compact"><SkeletonText width="8ch" /></span>
    </header>
    <div className="school-report__cards">
      <article className="school-report__card">
        <header className="school-report__card-head">
          <h4 className="school-report__program"><SkeletonText width="12ch" /></h4>
          <span className="school-report__state"><SkeletonText width="8ch" /></span>
        </header>
        <p className="school-report__next">
          <span className="school-report__next-label"><SkeletonText width="75%" /></span>
        </p>
      </article>
    </div>
    <div className="school-report__digest"><TodayShape /></div>
    {deckCount > 0 && <div className="school-report__decks"><DecksShape /></div>}
  </section>;
}

function TodayShape() {
  return <p className="school-report__today" aria-hidden="true"><SkeletonText width="18ch" /></p>;
}

function DecksShape() {
  return <section className="school-report__flashcards" aria-hidden="true">
    <h3>Flashcards</h3>
    <div className="school-report__cards">
      <article className="school-report__card">
        <h4 className="school-report__program"><SkeletonText width="65%" /></h4>
        <p className="school-report__headline"><SkeletonText width="85%" /></p>
        <p className="school-report__seen"><SkeletonText width="70%" /></p>
      </article>
    </div>
  </section>;
}

function InsightsShape() {
  return <section className="school-insights" aria-hidden="true">
    <header className="school-insights__head"><h3><SkeletonText width="16ch" /></h3></header>
    <div className="school-insights__group"><SkeletonText width="65%" /></div>
  </section>;
}
