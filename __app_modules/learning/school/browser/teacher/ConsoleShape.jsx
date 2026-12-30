import { Skeleton, SkeletonText } from '#frontend/lib/ui';
import { useLocation } from 'react-router-dom';
import { RosterShape, WeekShape } from './panels/shapes.jsx';
import './Teacher.scss';

const cells = (count, draw) => Array.from({ length: count }, (_, i) => draw(i));

const Panel = ({ children }) => <section className="teacher-panel">
  <h2 className="teacher-panel__title"><SkeletonText width="8em" /></h2>{children}
</section>;

/** The console before its roster and instructors are known: section bar, learners, and the page being opened. */
export default function ConsoleShape() {
  const { pathname } = useLocation();
  const learner = /\/students\//.test(pathname);
  return <div className="teacher-workspace teacher-shape">
    <div className="teacher-tools">
      <nav>{cells(6, i => <span key={i} className="teacher-shape__button"><SkeletonText /></span>)}</nav>
      <div className="teacher-console__identity"><span className="teacher-shape__button"><SkeletonText /></span></div>
    </div>
    <div className="teacher-students"><strong>Learners</strong>
      {cells(4, i => <span key={i} className="teacher-shape__button"><Skeleton circle width="32px" height="32px" /><SkeletonText /></span>)}
    </div>
    {learner
      ? <div className="teacher-view">
        <div className="teacher-view__heading"><h2><SkeletonText width="9em" /></h2></div>
        <Panel><WeekShape /></Panel>
      </div>
      : <div className="teacher-tab teacher-tab--today">
        <section className="teacher-needs is-clear"><h2 className="teacher-needs__title"><SkeletonText width="12em" /></h2></section>
        <Panel><RosterShape /></Panel>
      </div>}
  </div>;
}
