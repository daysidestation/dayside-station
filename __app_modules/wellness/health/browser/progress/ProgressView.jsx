import { useState } from 'react';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { unavailableError } from '../healthResources.js';
import { localTodayISO } from '../today/mealBuckets.js';
import { useHistory } from '../history/useHistory.js';
import { initialHistory } from '../history/historyState.js';
import { HistoryPanel } from '../history/HistoryPanel.jsx';
import { BalanceDetail, BodyComposition, GoalEditor, GoalsSummary } from '../dashboard/ProgressTiles.jsx';

// A household with no goals has no budget to chart. That is not a failure.
const needsGoals = resource => resource.error?.status === 409;

export function ProgressView({ onSelectDay, historyState = initialHistory, dispatchHistory, progressReturn }) {
  const today = localTodayISO();
  const history = useHistory({ active: true, expanded: true, archiveOnly: true, asOf: today, today });
  const weightRes = history.weights;
  const goalsRes = useApiResource('api/v1/health/goals', { label: 'goals' });
  const [editingGoals, setEditingGoals] = useState(false);
  const session = { historyState, dispatchHistory, today, onOpenDay: onSelectDay };
  const goalsCard = <GoalsSummary goalsRes={goalsRes} onEdit={() => setEditingGoals(true)} />;
  const setupFirst = needsGoals(history.timeline) || needsGoals(history.recent) || (goalsRes.data && !goalsRes.data.goals);
  return (
    <div className="health-progress">
      {setupFirst && goalsCard}
      <HistoryPanel history={history} today={today} state={historyState} dispatch={dispatchHistory}
        returnTo={progressReturn} onOpenDay={onSelectDay}>
        {args => <BalanceDetail {...args} session={session} />}
      </HistoryPanel>
      <div className="health-progress__support">
        {!setupFirst && goalsCard}
        {!unavailableError(weightRes) && !weightRes.loading &&
          <BodyComposition title="Weight" weightRes={weightRes} goalsRes={goalsRes} today={today} />}
      </div>
      <GoalEditor open={editingGoals} onClose={() => setEditingGoals(false)} resource={goalsRes} />
    </div>
  );
}
export default ProgressView;
