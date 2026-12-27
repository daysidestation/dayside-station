import { useMemo } from 'react';
import { useMealDrafts, useMealField } from './useMealDrafts.js';
import { ActionIcon, Tooltip } from '@mantine/core';
import { IconCircleOff } from '@tabler/icons-react';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { createAppLogger } from "../../../../../frontend/src/lib/ui/createAppLogger.js";
import { showDayStatus } from "../healthResources.js";
import { useHealthSessionGuard } from '../operations/HealthOperationsProvider.jsx';

/**
 * A meal's "didn't eat anything here" toggle: one small ⊘ icon beside the
 * meal heading. Marking a meal skipped (a meal-level fast) closes that meal —
 * the empty slot is intentional — and makes the day's total trusted, like
 * "Done logging" (__docs/reference/health/README.md, "Closing a day"). Tapping
 * it again undoes the skip.
 */
export function MealFastToggle({ mealDrafts, date, bucket, label, fasted = false, onChanged }) {
  const isSessionActive = useHealthSessionGuard();
  const logger = useMemo(() => createAppLogger('health').child('meal-fast'), []);
  const localDrafts = useMealDrafts(date);
  const [skips, setSkips] = useMealField(mealDrafts ?? localDrafts, 'skipRequests', new Map());
  const busy = skips.get(bucket) === 'pending';
  const error = skips.get(bucket) === 'failed';
  const update = phase => setSkips(previous => {
    const next = new Map(previous);
    if (phase) next.set(bucket, phase); else next.delete(bucket);
    return next;
  });

  const toggle = async () => {
    if (busy) return;
    const next = !fasted;
    update('pending');
    logger.info('meal-fast.set.start', { date, meal: bucket, fasted: next });
    try {
      const result = await DaysideAPI('api/v1/health/nutrition/meal-fast', { date, meal: bucket, fasted: next }, 'POST');
      if (!isSessionActive()) return;
      showDayStatus(date, result);
      logger.info('meal-fast.set.success', { date, meal: bucket, fasted: next });
      update(null);
      onChanged?.();
    } catch (err) {
      if (!isSessionActive()) return;
      logger.warn('meal-fast.set.failed', { date, meal: bucket, fasted: next, error: err?.message });
      update('failed');
    }
  };

  const action = fasted ? `Undo skipped ${label}` : `Skipped ${label} — didn't eat anything`;
  return <>
    <Tooltip label={action} withinPortal openDelay={400}>
      <ActionIcon className={`health-meal__skip${fasted ? ' health-meal__skip--on' : ''}`} variant="subtle" size="sm"
        aria-label={action} aria-pressed={fasted} loading={busy} onClick={toggle}>
        <IconCircleOff size={15} aria-hidden="true" />
      </ActionIcon>
    </Tooltip>
    {error ? <span className="health-meal__fast-error" role="alert">Could not save. Try again.</span> : null}
  </>;
}

export default MealFastToggle;
