import { IconChevronRight, IconChecklist, IconHelpCircle } from '@tabler/icons-react';
import { Link, useLocation } from 'react-router-dom';
import { instructLocation, teacherLink } from './teacherLocation.js';
import { EmptyState } from '@/lib/ui';
import { Cover, Identity, Progress, Status } from './Progress.jsx';
import { Review } from './Review.jsx';
import { ReadingPosition } from './SchoolRead.jsx';

const states = {
  complete: 'Complete',
  incomplete: 'Work left',
  no_work_today: 'No work scheduled',
  indeterminate: 'Progress unavailable',
};
export const stateLabel = state => states[state] ?? 'Progress unavailable';
export const dateLabel = (day, options = { weekday: 'long', month: 'long', day: 'numeric' }) =>
  new Date(day).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });

export function Appointments({ appointments, period }) {
  return <section>
    <h3 id="appointments" tabIndex={-1}>Appointments</h3>
    {!appointments ? <p>School schedule unavailable.</p> : appointments.length ? <ul>
      {appointments.map(({ day, title, time, participantName, instructorName }, i) => <li key={i}>
        <div className="instruct-line">
          <strong>{title}</strong>
          <time dateTime={day + 'T' + time}>{dateLabel(day, { weekday: 'short' })} {time}</time>
        </div>
        <p>{participantName} with {instructorName}</p>
      </li>)}
    </ul> : <p>No appointments {period}.</p>}
  </section>;
}

export function FollowUp({ learner, day }) {
  const location = useLocation();
  const { id, name, reviewCount, stuck } = learner;
  return <div className="instruct-actions">
    {reviewCount > 0 && <Link to={teacherLink(location, { section: 'queue' })}>
      <IconChecklist aria-hidden="true" size={20} />Review {reviewCount} {reviewCount === 1 ? 'item' : 'items'} for {name}
    </Link>}
    {stuck?.map(({ title, sessionId, posterUrl }, i) =>
      <Link key={i} to={teacherLink(location, { learnerId: id, day, sessionId })}><Cover src={posterUrl} /><IconHelpCircle aria-hidden="true" size={20} />Help {name} with {title}</Link>)}
    {reviewCount == null && <p>Review status unavailable for {name}.</p>}
  </div>;
}

export function Today({ studyDay, roster, appointments, api, deny }) {
  const location = useLocation();
  const attention = roster.filter(row => row.reviewCount == null || row.reviewCount > 0 || row.stuck?.length);
  return <ReadingPosition>
    <header>
      <div><h2 tabIndex={-1}>Today</h2><time dateTime={studyDay}>{dateLabel(studyDay)}</time></div>
      <Link to={teacherLink(location, { section: 'queue' })}>Review queue<IconChevronRight size={16} aria-hidden /></Link>
    </header>
    {!roster.length ? <section>
      <EmptyState title="No learners enrolled." />
      <Link to="/admin/household/setup">Set up School</Link>
    </section> : <div className="instruct-columns">
      <div>
        <Review api={api} deny={deny} />
        <section>
          <h3 id="review" tabIndex={-1}>Needs your attention</h3>
          {attention.length ? attention.map(learner => <FollowUp key={learner.id} learner={learner} day={studyDay} />)
            : <p>No School reviews or holds pending.</p>}
        </section>
      </div>
      <div>
        <section>
          <h3 id="work" tabIndex={-1}>Schoolwork</h3>
          <ul>{roster.map(learner => <li key={learner.id}>
            <div className="instruct-line">
              <Link to={instructLocation(location, { view: 'people', participantId: learner.id, studyDay })}>
                <Identity {...learner} /><IconChevronRight size={16} aria-hidden="true" />
              </Link>
              <Status state={learner.state}>{stateLabel(learner.state)}</Status>
            </div>
            <Progress {...learner} unit="section" />
            {!!learner.subjects?.length && <p>{learner.subjects.join(', ')} left to do</p>}
          </li>)}</ul>
        </section>
        <Appointments appointments={appointments} period="today" />
      </div>
    </div>}
  </ReadingPosition>;
}
