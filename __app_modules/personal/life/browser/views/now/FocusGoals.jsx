import { Link } from 'react-router-dom';
import { Progress } from '@mantine/core';
import { LoadingState, ErrorState } from '../../components/index.js';
import { useGoals } from '../../hooks/useLifePlan.js';
import { CheckIn, useGoalDay, useGoalReadings } from '../plan/GoalTracking.jsx';
import { scheduled, goalReading } from '../plan/goalTracking.js';

export function FocusGoals() {
  const { goals, loading, error, refetch, updateTracking } = useGoals();
  const today = useGoalDay();
  const current = goals.filter(goal => scheduled(goal, today));
  const sources = useGoalReadings(current, today);
  const visible = current.map(goal => ({ goal, reading: goalReading(goal, sources, today) }))
    .filter(({ goal, reading }) => goal.tracking.focus !== 'pending' || !reading.met);

  return <section className="life-focus" aria-label="In focus">
    <div className="life-row"><h3>In focus</h3><Link className="life-action" to="/life/plan/goals">Choose goals</Link></div>
    {loading ? <LoadingState label="goals"/> : error ? <ErrorState label="Goals" error={error} onRetry={refetch}/> :
      visible.length ? visible.map(({ goal, reading }) =>
        <div className="life-focus-item" key={goal.id}>
          <Link className="life-focus-goal" to={'/life/plan/goals/' + encodeURIComponent(goal.id)}>
            <span>{goal.name}</span>
            <small>{reading.label} · <span>{reading.detail}</span></small>
            {Number.isFinite(reading.progress) && <div className="life-meter">
              <Progress aria-label={goal.name} size="sm" color="var(--ds-accent)" value={reading.progress * 100} />
              {Math.round(reading.progress * 100)}%
            </div>}
          </Link>
          <CheckIn goal={goal} today={today} updateTracking={updateTracking}/>
        </div>) : <p className="life-muted">{current.length ? 'You’ve met today’s targets.' :
          goals.some(goal => goal.tracking && goal.tracking.focus !== 'off') ? 'No goals scheduled today.' :
            'Use Tracking in Goals to choose what appears here and when.'}</p>}
  </section>;
}
