import { Skeleton, SkeletonText } from '@/lib/ui';

// What each Instruct view looks like before its data arrives. A shape uses the elements
// and classes of the view it stands for, so the view's own styles size it. What is
// already known (a heading, a fixed label) is written out; only the rest is blocked in.

const rows = (count, draw) => Array.from({ length: count }, (_, i) => draw(i));
const width = i => ['62%', '48%', '71%', '55%'][i % 4];

function IdentityShape({ size = '2rem' }) {
  return <span aria-hidden="true" className="instruct-identity">
    <Skeleton circle width={size} height={size} />
    <span className="instruct-shape-name"><SkeletonText /></span>
  </span>;
}

const Line = ({ i = 0 }) => <a className="instruct-shape-link"><SkeletonText width={width(i)} /></a>;

function Heading({ title, actions = 0, date }) {
  return <header aria-hidden="true">
    <div><h2>{title ?? <SkeletonText width="9em" />}</h2>{date && <time><SkeletonText width="11em" /></time>}</div>
    {actions > 0 && <nav>{rows(actions, i => <a key={i} className="instruct-shape-action"><SkeletonText /></a>)}</nav>}
  </header>;
}

export function CatalogShape({ count = 6, assigned = false }) {
  return <article aria-hidden="true">
    <Heading title="Courses" actions={assigned ? 0 : 3} />
    <div className="instruct-catalog">
      <aside className="instruct-filters">
        <nav><strong>Learners</strong>{rows(4, i => <a key={i}>{i ? <IdentityShape /> : 'All learners'}</a>)}</nav>
        <span className="instruct-shape-select"><Skeleton height="100%" radius="sm" /></span>
        {!assigned && <a className="instruct-review">Needs review</a>}
      </aside>
      <ul className="instruct-courses">{rows(count, i => <li key={i} className="instruct-course">
        <span className="instruct-title">
          <Skeleton className="instruct-cover" radius="sm" />
          <span className="instruct-shape-grow">
            <span className="instruct-subject"><SkeletonText width="30%" /></span>
            <strong><SkeletonText width={width(i)} /></strong>
          </span>
        </span>
        <ul>{rows(2, n => <li key={n}><a className="instruct-enrollment">
          <IdentityShape /><span className="instruct-progress"><SkeletonText /></span><span />
        </a></li>)}</ul>
      </li>)}</ul>
    </div>
  </article>;
}
export const AssignedCatalogShape = props => <CatalogShape {...props} assigned />;

const Records = ({ title, count = 3 }) => <section>
  <h3>{title}</h3>
  <ul>{rows(count, i => <li key={i}>
    <div className="instruct-line"><a><IdentityShape /></a><span className="instruct-status"><SkeletonText width="6em" /></span></div>
    <span className="instruct-progress"><SkeletonText /></span>
  </li>)}</ul>
</section>;

export function ReviewShape() {
  return <section aria-hidden="true" className="instruct-library">
    <div className="instruct-line"><h3>Activity reviews</h3><Line /></div>
    <p><SkeletonText width="60%" /></p>
  </section>;
}

export function TodayShape() {
  return <article aria-hidden="true">
    <Heading title="Today" date actions={1} />
    <div className="instruct-columns">
      <div>
        <ReviewShape />
        <section><h3>Needs your attention</h3>{rows(3, i => <div key={i} className="instruct-actions"><Line i={i} /></div>)}</section>
      </div>
      <div>
        <Records title="Schoolwork" />
        <section><h3>Appointments</h3><p><SkeletonText width="50%" /></p></section>
      </div>
    </div>
  </article>;
}

/** The lesson room, under the words that say what it is waiting for. */
export function LessonShape() {
  return <section aria-hidden="true" className="instruct-library">
    <h3><SkeletonText width="12em" /></h3>
    <div className="instruct-line"><IdentityShape /><span className="instruct-status"><SkeletonText width="5em" /></span></div>
    <p><SkeletonText width="70%" /></p>
    <div className="instruct-line">{rows(3, i => <a key={i} className="instruct-shape-action"><SkeletonText /></a>)}</div>
  </section>;
}

/** A learner's record. The name is known as soon as the roster is. */
export function LearnerShape({ name }) {
  return <article aria-hidden="true">
    <Heading title={name} date actions={1} />
    <div className="instruct-columns">
      <div>
        <section><h3>Current reviews and holds</h3><p><SkeletonText width="55%" /></p></section>
        <section><h3>School records</h3><nav>{rows(9, i => <a key={i} className="instruct-shape-action"><SkeletonText /></a>)}</nav></section>
        <section><h3>Instructor feedback</h3><p><SkeletonText width="45%" /></p></section>
        <section><h3>Changes to work</h3><p><SkeletonText width="45%" /></p></section>
      </div>
      <div>
        <section>
          <h3><SkeletonText width="60%" /></h3>
          <span className="instruct-progress"><SkeletonText /></span>
          <nav className="instruct-week">{rows(7, i => <a key={i}><span><SkeletonText width="2em" /></span>
            <span className="instruct-status"><SkeletonText width="1em" /></span></a>)}</nav>
          <p><SkeletonText width="50%" /></p>
        </section>
        <section><h3>School instructors</h3><div className="instruct-line"><IdentityShape /></div></section>
        <section><h3>Appointments</h3><p><SkeletonText width="50%" /></p></section>
      </div>
    </div>
  </article>;
}

export function PeopleShape() {
  return <><nav aria-hidden="true">{rows(4, i => <a key={i}><IdentityShape /></a>)}</nav><LearnerShape /></>;
}

const Form = ({ fields }) => <div className="ds-field-row">{rows(fields, i => <label key={i}>
  <SkeletonText width="50%" /><span className="instruct-shape-field"><Skeleton height="100%" radius="sm" /></span>
</label>)}</div>;

export function ScheduleShape() {
  return <article aria-hidden="true">
    <Heading title="Schedule" actions={2} />
    <div className="instruct-library instruct-schedule"><fieldset><Form fields={3} /><Form fields={4} /></fieldset></div>
  </article>;
}

export function LibraryShape() {
  return <article aria-hidden="true">
    <Heading title="Library" actions={2} />
    <ul>{rows(5, i => <li key={i}><div className="instruct-line"><Line i={i} /><span className="instruct-status"><SkeletonText width="5em" /></span></div></li>)}</ul>
  </article>;
}

export function EnrollmentShape() {
  return <section aria-hidden="true" className="instruct-library"><h3>Enrollments</h3><Form fields={3} /></section>;
}

export function AssignmentsShape({ count = 3 }) {
  return <section aria-hidden="true"><h3><SkeletonText width="9em" /></h3>
    <ul>{rows(count, i => <li key={i} className="instruct-line"><Line i={i} /></li>)}</ul></section>;
}

export function PlacesShape({ count = 3 }) {
  return <section aria-hidden="true"><h3><SkeletonText width="10em" /></h3><ul>{Array.from({ length: count }, (_, i) => <li key={i} className="instruct-line">
    <span className="instruct-shape-link"><SkeletonText /></span><span className="instruct-shape-action"><SkeletonText /></span>
  </li>)}</ul></section>;
}

export function LiveShape() {
  return <>
    <section className="instruct-library"><h3>Local lesson</h3><Form fields={2} /></section>
    <section><h3>Unfinished lessons</h3><p><SkeletonText width="40%" /></p></section>
  </>;
}
