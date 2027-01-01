import { FormShape, ListShape, TableShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { Skeleton, SkeletonText } from '#frontend/lib/ui';

// The shape each panel holds until its answer arrives, inside the panel's own frame and
// with the classes its content uses. A panel with nothing closer uses LinesShape.

const cells = (count, draw) => Array.from({ length: count }, (_, i) => draw(i));

export function LinesShape({ count = 3 }) {
  return <div aria-hidden="true" className="teacher-panel__lines">{cells(count, i => <SkeletonText key={i} width={`${90 - (i % 3) * 20}%`} />)}</div>;
}

/** One learner's summary line and progress, then the day's subjects, before the plan is known. */
export function RosterPlanShape() {
  return <><span className="teacher-roster__stats" aria-hidden="true"><SkeletonText width="12em" /></span>
    <span className="teacher-roster__plan-bar" aria-hidden="true"><SkeletonText width="100%" /></span></>;
}
export function RosterDotsShape({ count = 5 }) {
  return <span className="teacher-roster__dots" aria-hidden="true">{cells(count, i =>
    <span key={i} className="teacher-roster__dot teacher-roster__shape-dot"><SkeletonText /></span>)}</span>;
}

/** The dashboard's learners: portrait, name, and the day's subjects below. */
export function RosterShape({ count = 4 }) {
  return <div aria-hidden="true" className="teacher-roster">{cells(count, i => <div key={i} className="teacher-roster__entry">
    <div className="teacher-roster__card">
      <span className="teacher-roster__shape-portrait"><Skeleton circle width="100%" height="100%" /></span>
      <span className="teacher-roster__identity"><span className="teacher-roster__name"><SkeletonText width="8em" /></span><RosterPlanShape /></span>
      <RosterDotsShape />
    </div>
    <div className="teacher-roster__actions teacher-roster__shape-actions"><SkeletonText width="40%" /></div>
  </div>)}</div>;
}

export function WeekShape({ count = 5 }) {
  return <div aria-hidden="true" className="teacher-week__scroll"><table className="teacher-week teacher-week--shape">
    <thead><tr><th />{cells(7, i => <th key={i}><span className="teacher-week__shape-day"><Skeleton width="100%" height="100%" /></span></th>)}</tr></thead>
    <tbody>{cells(count, row => <tr key={row}><th scope="row"><SkeletonText width="80%" /></th>
      {cells(7, i => <td key={i} className="teacher-week__cell"><span className="teacher-week__shape-cell"><Skeleton width="100%" height="100%" animate={false} /></span></td>)}</tr>)}</tbody>
  </table></div>;
}

export function DayShape({ count = 5 }) {
  return <div aria-hidden="true">
    <p className="teacher-day__summary"><SkeletonText width="14em" /></p>
    <ul className="teacher-day-rows">{cells(count, i => <li key={i} className="teacher-day-row">
      <span className="teacher-day-row__chips"><SkeletonText width="80%" /></span>
      <div className="teacher-day-row__body"><SkeletonText width="35%" /><SkeletonText width={i % 2 ? '55%' : '70%'} /></div>
      <div className="teacher-day-row__right"><span className="teacher-day-row__shape-action"><SkeletonText /></span></div>
    </li>)}</ul>
  </div>;
}

function ActionShape() {
  return <Skeleton width="40%" height="2.5em" />;
}

export function AssignmentsShape({ count = 3 }) {
  return <div className="teacher-assignments" aria-hidden="true">
    <div className="teacher-assignments__group">
      <h3><SkeletonText width="30%" /></h3>
      <ul>{cells(count, i => <li key={i}><SkeletonText width="65%" /></li>)}</ul>
    </div>
    <ActionShape />
  </div>;
}

export function DaysOffShape({ count = 2 }) {
  return <div className="teacher-daysoff" aria-hidden="true">
    <ul className="teacher-daysoff__list">{cells(count, i =>
      <li className="teacher-daysoff__row" key={i}><SkeletonText width="40%" /><SkeletonText width="35%" /></li>)}</ul>
    <div className="teacher-daysoff__actions"><ActionShape /><ActionShape /></div>
  </div>;
}

export function PeriodsShape({ count = 3 }) {
  return <div aria-hidden="true">
    <ol className="teacher-periods">{cells(count, i =>
      <li className="teacher-periods__period" key={i}><SkeletonText width="55%" /><SkeletonText width="30%" /></li>)}</ol>
    <ActionShape />
  </div>;
}

export function MilestonesShape({ count = 3 }) {
  return <div aria-hidden="true">
    <ul className="teacher-milestones">{cells(count, i =>
      <li className="teacher-milestones__row" key={i}><SkeletonText width="50%" /><SkeletonText width="25%" /></li>)}</ul>
    <ActionShape />
  </div>;
}

function SearchShape() {
  return <div className="teacher-manage__search"><SkeletonText width="40%" /><Skeleton height="2.5em" /></div>;
}

export function CatalogShape({ count = 2 }) {
  return <div aria-hidden="true">
    <SearchShape />
    <div className="teacher-course-catalog">{cells(count, i =>
      <div key={i} className="teacher-course-catalog__card">
        <div className="teacher-course-catalog__open"><Skeleton className="teacher-course-catalog__poster" />
          <SkeletonText width="65%" /><SkeletonText width="90%" />
        </div>
        <SkeletonText width="35%" />
      </div>)}</div>
  </div>;
}

export function EnrollmentShape({ count = 2 }) {
  return <div className="teacher-matrix" aria-hidden="true">
    <SearchShape />
    <ul className="teacher-enrollment-list">{cells(count, i =>
      <li key={i} className="teacher-enrollment-list__course"><div><LinesShape count={2} /></div><ActionShape /></li>)}</ul>
  </div>;
}

export function SessionsShape({ count = 3 }) {
  return <section className="teacher-history-day" aria-hidden="true">
    <h3 className="teacher-history-day__heading"><SkeletonText width="45%" /></h3>
    <ListShape className="teacher-session-list" count={count} detail trailing />
  </section>;
}

export function ExceptionsShape() {
  return <div className="teacher-exception-panel" aria-hidden="true">
    <FormShape count={6} className="teacher-form-grid teacher-form-grid--shape" />
    <div className="teacher-action-row"><ActionShape /></div>
  </div>;
}

export function ReviewShape() {
  return <div className="teacher-review" aria-hidden="true">
    <div className="teacher-review__group">
      <h3 className="teacher-review__learner"><SkeletonText width="40%" /></h3>
      <ul><li className="teacher-review__item">
        <div className="teacher-review__lesson"><SkeletonText width="60%" /></div>
        <LinesShape count={2} /><div className="teacher-review__given"><LinesShape count={2} /></div>
        <div className="teacher-review__controls"><ActionShape /><ActionShape /></div>
      </li></ul>
    </div>
  </div>;
}

export function PrintsShape({ count = 2 }) {
  return <ul className="teacher-prints" aria-hidden="true">{cells(count, i =>
    <li key={i} className="teacher-prints__job">
      <div className="teacher-prints__details"><LinesShape count={3} /></div>
      <div className="teacher-prints__actions"><Skeleton width="8em" height="2.5em" /></div>
    </li>)}</ul>;
}

export function CreditShape({ count = 2 }) {
  return <div aria-hidden="true">
    <ListShape count={count} className="teacher-enrichment" itemClass="teacher-enrichment__row" detail />
    <ActionShape />
  </div>;
}

export function BypassShape() {
  return <div className="teacher-enrichment__form" aria-hidden="true">
    <LinesShape count={3} /><Skeleton height="3lh" /><ActionShape />
  </div>;
}

export function HealthShape({ count = 3 }) {
  return <ListShape count={count} className="teacher-health__list" trailing />;
}

export function FeedbackShape({ count = 3 }) {
  return <ListShape count={count} className="teacher-feedback" itemClass="teacher-feedback__row" detail />;
}

export function StuckSessionsShape({ count = 3 }) {
  return <ListShape count={count} className="teacher-stale" itemClass="teacher-stale__row" detail trailing />;
}

export function SyllabiShape({ count = 2 }) {
  return <div className="teacher-syllabi" aria-hidden="true">
    <ListShape count={count} className="teacher-syllabi__list" itemClass="teacher-syllabi__row" detail />
    <ActionShape />
  </div>;
}

export function LadderDaysShape({ count = 3 }) {
  return <ListShape count={count} className="teacher-ladder-days" trailing />;
}

export function LadderWordsShape({ count = 5 }) {
  return <div className="teacher-card-ladder" aria-hidden="true">
    <LinesShape count={2} />
    <div className="teacher-card-ladder__search"><SkeletonText width="35%" /><Skeleton height="2.5em" /></div>
    <TableShape count={count} columns={['40%', '20%', '20%', '20%']} />
  </div>;
}

export function CourseContextShape() {
  return <div className="teacher-course-context" aria-hidden="true">
    <div><SkeletonText width="8em" /><h3><SkeletonText width="12em" /></h3><p><SkeletonText width="60%" /></p></div>
  </div>;
}

export function PacingShape() {
  return <div className="teacher-pacing" aria-hidden="true">
    <SkeletonText width="30%" /><ActionShape /><MilestonesShape />
    <h3 className="teacher-pacing__credit-head"><SkeletonText width="40%" /></h3>
    <LinesShape count={2} />
  </div>;
}

export function ReportCardShape({ count = 3 }) {
  return <div className="teacher-reportcard" aria-hidden="true">
    <div className="teacher-reportcard__head"><SkeletonText width="40%" /><ActionShape /></div>
    <h3 className="teacher-reportcard__section"><SkeletonText width="45%" /></h3>
    <ListShape count={count} className="teacher-reportcard__courses" trailing />
    <p className="teacher-reportcard__meta"><SkeletonText width="75%" /></p>
  </div>;
}

export function HistoryShape({ count = 3 }) {
  return <ListShape className="school-progress-history" count={count} detail trailing />;
}

export function InsightsShape({ count = 5 }) {
  return <div aria-hidden="true">
    <p className="teacher-reports__scope"><SkeletonText width="50%" /></p>
    <ListShape count={count} itemClass="school-overview-detail__item" detail trailing />
  </div>;
}

export function ShelfShape({ count = 2 }) {
  return <div className="teacher-reading" aria-hidden="true">
    <div className="teacher-reading__summary"><LinesShape count={2} /></div>
    <div className="teacher-reading__add"><ActionShape /></div>
    <section className="teacher-reading__group">
      <h3 className="teacher-reading__group-title"><SkeletonText width="35%" /></h3>
      <ul className="teacher-reading__list">{cells(count, i =>
        <li key={i} className="teacher-reading__row">
          <Skeleton className="teacher-reading__cover" />
          <div className="teacher-reading__row-body"><LinesShape count={3} /></div>
          <Skeleton className="teacher-reading__row-open" width="4em" height="2.5em" />
        </li>)}</ul>
    </section>
  </div>;
}

export function ReadingRecordShape() {
  return <div aria-hidden="true">
    <div className="teacher-reading-detail__details"><LinesShape count={2} /></div>
    <div className="teacher-reading-detail__navigation"><ActionShape /><ActionShape /></div>
    <div className="teacher-reading-detail__bands">
      {['details', 'entries', 'status', 'removal', 'history'].map(band =>
        <section className="teacher-reading-detail__band" key={band}>
          <SkeletonText width="35%" /><SkeletonText width="75%" /><ActionShape />
        </section>)}
    </div>
  </div>;
}

export function CoinsShape() {
  return <div className="teacher-coins" aria-hidden="true">
    <div className="teacher-coins__week"><SkeletonText width="50%" /></div>
    <div className="teacher-coins__summary"><LinesShape count={2} /></div>
    <TableShape className="teacher-coins__grid" count={2} columns={Array(7).fill('14%')} />
    <TableShape className="teacher-coins__lines" count={3} columns={['45%', '30%', '25%']} />
    <div className="teacher-coins__multiplier"><ActionShape /></div>
  </div>;
}

export function DebriefsShape() {
  return <div className="teacher-debriefs" aria-hidden="true">
    <FormShape count={1} inline />
    <article className="teacher-debrief">
      <header><SkeletonText width="40%" /></header>
      <LinesShape count={3} />
      <div className="teacher-debrief__actions"><ActionShape /><ActionShape /></div>
    </article>
  </div>;
}

export function SentencesShape({ count = 3 }) {
  return <div className="teacher-sentences" aria-hidden="true">
    <p className="teacher-muted"><SkeletonText width="60%" /></p>
    <ListShape className="lang-review" itemClass="lang-review__item" count={count} detail />
  </div>;
}

export function FrozenShape({ count = 2 }) {
  return <ListShape count={count} className="teacher-frozen" itemClass="teacher-frozen__row" detail trailing />;
}

export function DecksShape() {
  return <div aria-hidden="true">
    <div className="teacher-panel">
      <div className="teacher-panel__title"><SkeletonText width="50%" /></div>
      <LadderDaysShape />
    </div>
    <div className="teacher-manage-words">
      <div className="teacher-manage-words__heading"><LinesShape count={2} /></div>
      <div className="teacher-panel teacher-manage-words__shape">
        <div className="teacher-panel__title"><SkeletonText width="40%" /></div>
        <LadderWordsShape />
      </div>
    </div>
  </div>;
}

export function QuizRequestsShape({ count = 2 }) {
  return <ul className="teacher-quizreq" aria-hidden="true">{cells(count, i =>
    <li key={i} className="teacher-quizreq__row">
      <SkeletonText width="50%" />
      <span className="teacher-quizreq__meta"><SkeletonText width="10em" /></span>
      <div className="teacher-quizreq__reason"><ActionShape /></div>
    </li>)}</ul>;
}
