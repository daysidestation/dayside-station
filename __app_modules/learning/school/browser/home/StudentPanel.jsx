import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { dataOutcome } from '#frontend/lib/ui/dataOutcome.js';
import { SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import { useSchoolResource } from '../runtime/useSchoolResource.js';
import { useSchoolSurface } from '../portal/SchoolSurface.jsx';
import { useSchoolApi } from '../runtime/useSchoolApi.js';
import { SchoolButton } from '../portal/SchoolButton.jsx';
import { useMemo, useRef } from 'react';


import { sectionForReport } from "../programs.js";
import { useSchoolProfile } from "../identity/SchoolProfileContext.jsx";
import ProfileAvatar from "../../../../../frontend/src/lib/identity/ProfileAvatar.jsx";
import { useLearnerFeedback } from "./useLearnerFeedback.js";
import { labelize } from "../teacher/labelize.js";
import { useLearnerStanding } from "./useLearnerStanding.js";
import { derivePanelModel, deriveLatestScore } from "./studentPanelModel.js";
import TodaySections from "./TodaySections.jsx";

/**
 * The student panel — the top of the home's meta rail. This is where the old
 * primary/secondary "up next" cards went: the learner's identity, their next
 * step (tap = launch), their latest score and last activity, and the
 * done-for-today flip, all in one card. Tapping the identity row opens the
 * full progress board (ReportPanel).
 *
 * Unclaimed, the panel IS the claim affordance: a personal dashboard for
 * nobody is meaningless, so it asks who's learning instead.
 */

/** Kiosk house rule: inline SVG, never unicode glyphs (WebView renders
 * unrecognized unicode as tofu boxes). currentColor so it inherits the
 * item's is-correct/is-incorrect ink; sized to sit inline with the note
 * text like the glyph it replaces. */
function CorrectIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true">
      <path fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" d="M4 12.5l5.5 5.5L20 6" />
    </svg>
  );
}

function NoteIcon() {
  // A little envelope: a note is a message, not a verdict.
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <rect x="3" y="6" width="18" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M4 8l8 6 8-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function IncorrectIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true">
      <path fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" d="M5 5l14 14M19 5L5 19" />
    </svg>
  );
}

function relativeDay(iso) {
  if (!iso) return null;
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  if (!Number.isFinite(days)) return null;
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  // A precise growing counter ("24 days ago") reads as a scoreboard of guilt
  // on a kid's own panel — and "a while ago" is a shrug typeset as data
  // (design audit). Past two weeks, say nothing at all.
  if (days <= 13) return `${days} days ago`;
  return null;
}

export default function StudentPanel({ onOpen, bankTitles }) {
  const { currentUser, openPicker, roster, claim } = useSchoolProfile();
  const { surfaceId, deviceId } = useSchoolSurface();
  if (!currentUser?.id) {
    // The faces ARE the claim affordance: one tap on your own face, no
    // intermediate picker. (Guests included — a guest claiming a face is
    // just signing in.) Only the kids: parents claim through the picker
    // (launch prompt), not the panel. Missing birthyear fails open — a kid
    // must never vanish from the wall over absent data. Roster-fetch
    // failure leaves no faces, so keep the picker button as the fallback
    // affordance rather than a dead panel.
    const kids = roster.filter(
      (u) => !u.birthyear || new Date().getFullYear() - u.birthyear < 18,
    );
    const firstNames = kids.map(user => String(user.name).trim().split(/\s+/)[0]);
    return (
      <section className="school-rail__student school-rail__student--unclaimed">
        <p className="school-rail__ask">Who&apos;s learning?</p>
        {kids.length ? (
          <div className="school-rail__faces">
            {kids.map((u, index) => (
              <SchoolButton variant="plain"
                key={u.id}
                type="button"
                className="school-rail__face"
                onClick={() => claim(u.id)}
              >
                <span aria-hidden="true"><ProfileAvatar id={u.id} name={u.name} showInitialsWhileLoading /></span>
                <span>{firstNames.indexOf(firstNames[index]) === firstNames.lastIndexOf(firstNames[index]) ? firstNames[index] : u.name}</span>
              </SchoolButton>
            ))}
          </div>
        ) : (
          <SchoolButton variant="plain" type="button" className="school-rail__claim" onClick={openPicker}>
            Choose your face
          </SchoolButton>
        )}
      </section>
    );
  }

  // Remount the learner-owned hooks together, including seen feedback and
  // standing. Neither effects nor a late response can carry them across users.
  return <LearnerPanel key={JSON.stringify([surfaceId, deviceId, currentUser.id])}
    currentUser={currentUser} onOpen={onOpen} bankTitles={bankTitles} />;
}

// Hold a heading and three rows, including the rail's padding and gaps.
// Only a list with another section below it needs its own scrolling area.
const heldRailList = { blockSize: 'calc(4lh + 2.6rem)', flexShrink: 0, overflowY: 'auto' };

function LearnerPanel({ currentUser, onOpen, bankTitles }) {
  const api = useSchoolApi();
  const { surfaceId, deviceId } = useSchoolSurface();
  const id = currentUser.id;
  const scope = [surfaceId, deviceId, id];
  const report = useSchoolResource({
    key: [...scope, 'report'],
    load: async () => {
      const response = await api.report(id, 'learner');
      return Array.isArray(response?.data?.learners) ? response : { ok: false };
    },
  });
  const results = useSchoolResource({ key: [...scope, 'results'], load: () => api.results(id) });
  const wallet = useSchoolResource({
    key: [...scope, 'wallet'], enabled: Boolean(api.wallet), load: () => api.wallet(id),
  });
  const agenda = useSchoolResource({
    key: [...scope, 'agenda'], enabled: Boolean(api.agendaPreview), load: () => api.agendaPreview(id),
  });
  const notes = useLearnerFeedback(id);
  const { items: feedback, hasNew, markSeen } = notes;
  const { courses: standing, status: standingStatus, retry: retryStanding } = useLearnerStanding(id);
  const feedbackHeading = useRef(null);
  const reports = report.data?.learners?.find(learner => learner.id === id)?.reports;
  const model = useMemo(() => derivePanelModel(reports), [reports]);
  const score = useMemo(() => deriveLatestScore(results.data, bankTitles), [results.data, bankTitles]);
  const coins = wallet.data?.balance;
  const todaySections = agenda.data?.sections;
  const holdAgenda = standingStatus !== 'empty';
  const holdFeedback = holdAgenda || (api.agendaPreview &&
    (agenda.state === 'loading' || agenda.error || todaySections?.length > 0));
  const primarySection = model.primary ? sectionForReport(model.primary) : null;
  const blocked = model.primary?.next?.blocked;

  return (
    <section className="school-rail__student">
      <SchoolButton variant="plain"
        type="button"
        className="school-rail__identity"
        onClick={() => onOpen('progress')}
        aria-label="My progress"
      >
        <ProfileAvatar id={currentUser.id} name={currentUser.name} />
        <span className="school-rail__name">{String(currentUser.name).split(' ')[0]}</span>
        <span className="school-rail__more">My progress ›</span>
      </SchoolButton>

      <DataSlot componentId="StudentPanel" regionId="report" name="next activity"
        outcome={dataOutcome({ ...report, isEmpty: () => !reports?.length })}
        placeholder={NextActivityShape} onRetry={report.retry} empty="reserve">
        {model.primary && (
          <div className={`school-rail__next${blocked ? ' is-blocked' : ''}`}>
            <span className="school-rail__next-tag">Up next</span>
            <span className="school-rail__next-course">{labelize(model.primary.label)}</span>
            <span className="school-rail__next-action">
              {blocked ? model.primary.next.blockedReason : model.primary.next?.label}
            </span>
            {model.today && (
              <span className="school-rail__next-count">
                {model.today.value} of {model.today.total} today
              </span>
            )}
            {primarySection && (
              <SchoolButton variant={blocked ? 'secondary' : 'primary'} density="compact" onClick={() => onOpen(primarySection)}>
                {blocked ? 'Open activity' : 'Continue'}
              </SchoolButton>
            )}
          </div>
        )}

        {model.allDone && (
          <div className="school-rail__done">
            <p className="school-rail__done-mark">Done for today</p>
            <p className="school-rail__done-sub">It&apos;s all yours.</p>
          </div>
        )}
      </DataSlot>

      {/* Keep facts next to the activity as optional sections settle below. */}
      <div className="school-rail__facts" style={{ marginTop: 0 }}>
        <DataSlot componentId="StudentPanel" regionId="results" name="latest score"
          outcome={dataOutcome({ ...results, data: results.state === 'empty' ? [] : results.data, isEmpty: () => !score })}
          placeholder={ScoreShape} onRetry={results.retry} empty="reserve">
          {score && <span>Latest: {score.label} · {score.pct}%</span>}
        </DataSlot>
        {api.wallet && <DataSlot componentId="StudentPanel" regionId="wallet" name="coins"
          outcome={optionalOutcome(wallet, typeof coins === 'number')} placeholder={CoinsShape}
          onRetry={wallet.retry} empty="reserve">
          <span>Coins: {coins}</span>
        </DataSlot>}
        {relativeDay(model.lastActivity) && <span>Last active {relativeDay(model.lastActivity)}</span>}
      </div>

      {/* Feedback delivery (spec R7): a grown-up's marks and notes, where the
          child can actually see them. No resolved items -> omit quietly, a
          kid needs no empty scold. */}
      <DataSlot componentId="StudentPanel" regionId="feedback" name="feedback"
        style={holdFeedback ? heldRailList : undefined} empty={holdFeedback ? 'reserve' : null}
        outcome={dataOutcome(notes)} placeholder={FeedbackShape} onRetry={notes.retry}
        refreshing={notes.refreshing} refreshFailed={Boolean(notes.data && notes.error && !notes.refreshing)}>
        <div className="school-rail__feedback">
          <div className="school-rail__feedback-heading">
            <h2 className="school-rail__feedback-title" ref={feedbackHeading} tabIndex={-1}>
              Feedback
              {hasNew && <span className="school-rail__feedback-new" data-testid="feedback-new">New</span>}
            </h2>
            {hasNew && <SchoolButton variant="secondary" density="compact" onClick={() => {
              markSeen();
              feedbackHeading.current?.focus({ preventScroll: true });
            }}>Mark as read</SchoolButton>}
          </div>
          <ul className="school-rail__feedback-list">
            {feedback.map((item) => (
              <li key={item.itemId} className={`school-rail__feedback-item is-${item.kind === 'note' ? 'note' : item.verdict}`}>
                <span className="school-rail__feedback-verdict" role="img"
                  aria-label={item.kind === 'note' ? 'Note' : item.verdict === 'correct' ? 'Correct' : 'Incorrect'}>
                  {/* An admin's NOTE is never a wrong-answer X (student-advocacy #4). */}
                  {item.kind === 'note' ? <NoteIcon /> : item.verdict === 'correct' ? <CorrectIcon /> : <IncorrectIcon />}
                </span>
                <span className="school-rail__feedback-note">
                  {item.note || item.prompt || (item.questionNumber != null ? `Question ${item.questionNumber}` : 'One of your answers')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </DataSlot>

      {/* Today's plan (debt W7a) — the dry-run agenda, so the kid sees their
          own day, not just the single "up next" pick above. Omit a confirmed empty plan quietly. */}
      {api.agendaPreview && <DataSlot componentId="StudentPanel" regionId="agenda" name="plan"
        style={holdAgenda ? heldRailList : undefined} empty={holdAgenda ? 'reserve' : null}
        outcome={optionalOutcome(agenda, todaySections?.length)} placeholder={AgendaShape} onRetry={agenda.retry}>
        <TodaySections sections={todaySections} />
      </DataSlot>}

      {/* Kid-visible standing (adequacy SHOULD 9): "Fractions: 87%" per
          course with a graded session, this period. No current period or
          nothing graded yet -> omit quietly, never a "no grades" scold. */}
      <DataSlot componentId="StudentPanel" regionId="standing" name="standing"
        outcome={dataOutcome({ data: standingStatus === 'empty' || standing.length ? standing : null, error: standingStatus === 'error' })}
        placeholder={StandingShape} onRetry={retryStanding}>
        <div className="school-rail__standing">
          <h4 className="school-rail__standing-title">Where you stand</h4>
          <ul className="school-rail__standing-list">
            {standing.map((course) => (
              <li key={course.courseId} className="school-rail__standing-item">
                <span className="school-rail__standing-label">{course.label}</span>
                <span className="school-rail__standing-percent">{course.percent}%</span>
              </li>
            ))}
          </ul>
        </div>
      </DataSlot>
    </section>
  );
}

// The wallet and agenda are optional on a kiosk without those services.
function optionalOutcome(resource, present) {
  return dataOutcome({ data: resource.state === 'empty' ? [] : resource.data, error: resource.error, isEmpty: () => !present });
}

function NextActivityShape() {
  return (
    <div className="school-rail__next" aria-hidden="true">
      <span className="school-rail__next-tag">Up next</span>
      <span className="school-rail__next-course"><SkeletonText width="10ch" /></span>
      <span className="school-rail__next-action"><SkeletonText width="12ch" /></span>
      <span className="ds-touch ds-touch--primary" data-density="compact" style={{ pointerEvents: 'none' }}>
        <SkeletonText width="8ch" />
      </span>
    </div>
  );
}

function ScoreShape() {
  return <span aria-hidden="true"><SkeletonText width="18ch" /></span>;
}

function CoinsShape() {
  return <span aria-hidden="true"><SkeletonText width="8ch" /></span>;
}

function AgendaShape() {
  return (
    <div className="school-rail__today" aria-hidden="true">
      <h4 className="school-rail__today-title"><SkeletonText width="6ch" /></h4>
      <ul className="school-rail__today-list">
        {[0, 1, 2].map(i => <li key={i} className="school-rail__today-item">
          <SkeletonText width="30%" /><SkeletonText width="50%" />
        </li>)}
      </ul>
    </div>
  );
}

function StandingShape() {
  return <div className="school-rail__standing" aria-hidden="true">
    <h4 className="school-rail__standing-title"><SkeletonText width="14ch" /></h4>
    <div className="school-rail__standing-item"><SkeletonText width="45%" /><SkeletonText width="20%" /></div>
  </div>;
}

function FeedbackShape() {
  return <div className="school-rail__feedback" aria-hidden="true">
    <h2 className="school-rail__feedback-title"><SkeletonText width="10ch" /></h2>
    <ul className="school-rail__feedback-list">
      {[0, 1, 2].map(i => <li key={i} className="school-rail__feedback-item">
        <SkeletonText width="80%" />
      </li>)}
    </ul>
  </div>;
}
