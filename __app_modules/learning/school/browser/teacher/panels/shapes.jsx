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
