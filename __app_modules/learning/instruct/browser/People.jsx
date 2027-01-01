import { useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { instructLocation, teacherLink } from './teacherLocation.js';
import { EmptyState, StateMessage } from '@/lib/ui';
import { Identity, Progress, Status } from './Progress.jsx';
import { Appointments, dateLabel, FollowUp, stateLabel } from './Today.jsx';
import { Relationships } from './Relationships.jsx';
import { ReadingPosition, Roster, SchoolRead } from './SchoolRead.jsx';
import { LearnerShape, PeopleShape } from './shapes.jsx';

const sections = [
  ['reading', 'Reading'], ['words', 'Cards'], ['sentences', 'Sentences'], ['debriefs', 'Debriefs'],
  ['coins', 'Coins'], ['courses', 'Courses, milestones and Piano'], ['history', 'Work history'],
  ['reports', 'Reports and frozen periods'], ['operations', 'Fix work'],
];

const shortDate = day => dateLabel(day, { month: 'short', day: 'numeric' });

function History({ title, entries, empty }) {
  return <section>
    <h3>{title}</h3>
    {entries?.length ? <ul>{entries.map(({ day, by, text }, index) => <li key={index}>
      <span>{by} {day && <time dateTime={day}>{shortDate(day)}</time>}</span>
      <p>{text}</p>
    </li>)}</ul> : <p>{entries ? empty : 'Records unavailable.'}</p>}
  </section>;
}

export function People({ api, participantId, studyDay }) {
  return <Roster componentId="People" regionId="People" api={api} placeholder={PeopleShape}>{(data, deny) => {
    if (!data.roster.length) return <>
      <h2>People</h2><EmptyState title="No learners enrolled." /><Link to="/admin/household/setup">Set up School</Link>
    </>;
    return <Learner api={api} onDenied={deny} roster={data.roster} participantId={participantId || data.roster[0].id}
      studyDay={studyDay || data.studyDay} today={data.studyDay} />;
  }}</Roster>;
}

function Learner({ api, participantId, roster, studyDay, today, onDenied }) {
  const location = useLocation();
  const learner = roster.find(row => row.id === participantId);
  const load = useCallback(async signal => {
    const result = await api.person(participantId, studyDay, signal);
    if (result === null) return null;
    if (result?.participantId !== participantId || result.studyDay !== studyDay || !result.week?.length) {
      throw new Error('Unexpected learner record');
    }
    return result;
  }, [api, participantId, studyDay]);
  const shape = useCallback(() => <LearnerShape name={learner?.name} />, [learner?.name]);
  const navigation = <nav aria-label="Learners">
    {roster.map(({ id, name }) => <Link key={id} aria-current={id === participantId ? 'page' : undefined}
      to={instructLocation(location, { view: 'people', participantId: id, studyDay })}><Identity id={id} name={name} /></Link>)}
  </nav>;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(studyDay) || !Number.isFinite(Date.parse(studyDay))
      || new Date(studyDay).toISOString().slice(0, 10) !== studyDay) {
    return <StateMessage state="error" role="alert" title="That study date is invalid.">
      <Link to={instructLocation(location, { studyDay: today })}>Show this week</Link>
    </StateMessage>;
  }
  if (!learner) return <>{navigation}<StateMessage state="error" role="alert" title="Choose a learner on the current roster." /></>;
  return <SchoolRead componentId="People.Learner" regionId="content" load={load} placeholder={shape} navigation={navigation} onDenied={onDenied}>
    {({ week, instructors, appointments, feedback, interventions }) =>
      <ReadingPosition>
        <header>
          <div>
            <h2 tabIndex={-1}>{learner.name}</h2>
            <time dateTime={studyDay}>{dateLabel(studyDay)}</time>
          </div>
          <Link state={location.state} to={teacherLink(location, { learnerId: learner.id, day: studyDay })}>Day record</Link>
        </header>
        <div className="instruct-columns">
          <div>
            <section>
              <h3 id="review" tabIndex={-1}>Current reviews and holds</h3>
              <FollowUp learner={learner} day={today} />
              {learner.reviewCount === 0 && !learner.stuck?.length && <p>No reviews or holds pending.</p>}
            </section>
            <section>
              <h3>School records</h3>
              <nav aria-label={'School records for ' + learner.name}>
                {sections.map(([section, label]) => <Link key={section} state={location.state}
                  to={teacherLink(location, { learnerId: learner.id, day: studyDay, section })}>{label}</Link>)}
              </nav>
            </section>
            <History title="Instructor feedback" entries={feedback} empty="No feedback yet." />
            <History title="Changes to work" entries={interventions} empty="No changes recorded." />
          </div>
          <div>
            <section>
              <h3 id="work" tabIndex={-1}>Week of {shortDate(week[0].day)} – {shortDate(week.at(-1).day)}</h3>
              {week.length === 7 && week.every(item => ['complete', 'incomplete', 'no_work_today'].includes(item.state)) &&
                <Progress completed={week.filter(item => item.state === 'complete').length}
                  total={week.filter(item => item.state !== 'no_work_today').length} unit="study day" />}
              <nav className="instruct-week" aria-label="Study week">
                {week.map(({ day, state }) => <Link key={day} aria-current={day === studyDay ? 'date' : undefined}
                  aria-label={dateLabel(day) + ', ' + stateLabel(state)}
                  to={instructLocation(location, { studyDay: day })}>
                  <span>{dateLabel(day, { weekday: 'short' })}</span>
                  <Status state={state}>{Number(day.slice(-2))}</Status>
                </Link>)}
              </nav>
              <p>{dateLabel(studyDay, { weekday: 'long' })} · {stateLabel(week.find(item => item.day === studyDay)?.state)}</p>
            </section>
            {api.relationships && <Relationships key={participantId} {...{ api, participantId, instructors }} />}
            <section>
              <h3>School instructors</h3>
              <div className="instruct-line">{instructors?.length
                ? instructors.map(person => <Identity key={person.id} {...person} />) : 'No instructors listed.'}</div>
            </section>
            <Appointments appointments={appointments} period="this week" />
          </div>
        </div>
      </ReadingPosition>
    }
  </SchoolRead>;
}
