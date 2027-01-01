import { FormShape, GridShape, PlotShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useMemo, useState } from 'react';
import { Button, NumberInput, SegmentedControl, Stack, Text } from '@mantine/core';
import { SectionCard, StatCard, Sheet, LoadingState, ErrorState, useRetryRegion } from '@/lib/ui';
import { invalidateApiResources, useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { unavailableError } from "../healthResources.js";
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { createAppLogger } from "../../../../../frontend/src/lib/ui/createAppLogger.js";
import { MACRO_GOAL_FIELDS, WATCH_MICRO_FIELDS, setMacroGoal, setWatchMicro, watchFor } from "../progress/goalFields.js";
import { HistoryPanel } from '../history/HistoryPanel.jsx';
import { DailyBalanceChart } from "../progress/DailyBalanceChart.jsx";
import { goalSaveMessage } from "../progress/goalSaveError.js";
import { buildWeightSeries, fmtDelta, fmtLbs, TREND_ARROWS } from "../today/weightSeries.js";
import { useHealthDisplayPreferences } from "../display/HealthDisplayPreferences.jsx";
import { fromPounds, toPounds, massLabel } from "../../portable/contracts/health/mass.mjs";
import { daysToGoal, goalDate, DEFAULT_TARGET_BODY_FAT_PCT } from "../progress/weightChart.js";

const goalsPath = 'api/v1/health/goals';
const logger = createAppLogger('health').child('progress');

// A projection that cannot be made says why. "⚠" alone leaves the reader
// guessing whether the data is missing or the trend is going the wrong way.
const PROJECTION_BLOCKED = {
  'no-data': 'no body fat reading',
  'no-trend': 'no trend yet',
  diverging: 'not on track',
};

const emptyGoals = () => ({ sex: 'male', targetWeightLbs: '', weeklyRateLbs: '',
  activityBaseline: 1.2, budgetFloor: '', heightIn: '', birthYear: '', targetBodyFatPct: '' });

function displayMass(pounds, unit, digits) {
  if (pounds === '' || pounds == null) return null;
  const value = fromPounds(Number(pounds), unit);
  return value == null ? null : Math.round(value * 10 ** digits) / 10 ** digits;
}

function useGoals(enabled) {
  return useApiResource(goalsPath, { enabled, swr: true, freshMs: 30000, label: 'goals', logger });
}

export function GoalsSummary({ goalsRes, onEdit, embedded = false }) {
  const goalsError = unavailableError(goalsRes);
  const { regionProps: goalsRegion, retry: retryGoals } = useRetryRegion(goalsRes.reload, goalsRes.loading || goalsRes.revalidating);
  // Stored values are pounds. The screen reads and types in the household's unit.
  const { massUnit } = useHealthDisplayPreferences();
  const unitLabel = massLabel(massUnit);
  const shown = (pounds, digits = 1) => displayMass(pounds, massUnit, digits);
  const goals = goalsRes.data?.goals;
  const edit = <Button mih={44} variant="light" onClick={onEdit}>Edit goals</Button>;
  return (
    <SectionCard title={embedded ? null : 'Goals'}>
      <section {...goalsRegion} aria-label="Goals">
        {goalsError ? <ErrorState error={goalsError} onRetry={retryGoals} label="Goals" />
          : goalsRes.loading && !goalsRes.data ? <LoadingState componentId="GoalsSummary" regionId="grid"
            placeholder={GoalsSummaryGridShape} label="goals" />
            : embedded && goals ? <div className="health-progress__stats">
              <StatCard label="Target" value={shown(goals.targetWeightLbs) ?? '—'} unit={unitLabel} />
              <StatCard label="Weekly rate" value={shown(goals.weeklyRateLbs, 2) ?? '—'} unit={unitLabel + '/wk'} />
              <StatCard label="Floor" value={goals.budgetFloor ?? '—'} unit="kcal" />
              <StatCard label="Break even" value={goals.maintenanceKcal || 'Auto'} unit={goals.maintenanceKcal ? 'kcal' : ''} />
              {edit}
            </div> : <div className="health-goals-summary"><Text size="sm">{goals
              ? `Target ${shown(goals.targetWeightLbs) ?? '—'} ${unitLabel} · ${shown(goals.weeklyRateLbs, 2) ?? '—'} ${unitLabel}/week · Floor ${goals.budgetFloor ?? '—'} kcal${goals.maintenanceKcal ? ` · Break even ${goals.maintenanceKcal} kcal` : ''}`
              : 'Set your goals to calculate a daily budget.'}</Text>
              {edit}</div>}
      </section>
    </SectionCard>
  );
}

export function BodyComposition({ weightRes, goalsRes, today, title = 'Body composition', embedded = false }) {
  const { massUnit } = useHealthDisplayPreferences();
  const unitLabel = massLabel(massUnit);
  const weightTrend = useMemo(() => buildWeightSeries(weightRes.data, { unit: massUnit, asOf: today }),
    [weightRes.data, massUnit, today]);
  const latest = weightTrend.latest;
  const trendDates = weightTrend.trendFrom ? weightTrend.trendFrom + ' – ' + latest.date : '7 days';
  const weightDate = latest && new Date(latest.date + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const displayedGoals = goalsRes.data?.goals;

  // The projection rides on the DERIVED delta the trend cell shows, never the
  // stored `..._7day_trend` field, so the two cells cannot print different
  // futures for the same day.
  // Number() rather than ?? — a cleared NumberInput is '', which is not nullish
  // and would otherwise be handed to the projection as a target of "".
  const goalsKnown = goalsRes.data != null;
  const targetBodyFatPct = goalsKnown
    ? Number(displayedGoals?.targetBodyFatPct) || DEFAULT_TARGET_BODY_FAT_PCT
    : null;
  const projection = useMemo(() => targetBodyFatPct == null ? null : daysToGoal({
    lbs: latest?.avg ?? latest?.lbs ?? null,
    fatPct: latest?.fatPct ?? null,
    targetPct: targetBodyFatPct,
    deltaLbs: weightTrend.deltaLbs,
    trendDays: weightTrend.trendDays,
  }), [latest, targetBodyFatPct, weightTrend.deltaLbs, weightTrend.trendDays]);
  return (
    <SectionCard title={embedded ? null : title}>
      {!latest ? <Text size="sm" c="dimmed">No weigh-ins recorded yet.</Text> : (
        <>
          <div className="health-progress__stats">
            <StatCard label={embedded ? <time dateTime={latest.date} title={latest.date}>Weight · {weightDate}</time> : `Weight · as of ${latest.date}`}
              value={fmtLbs(latest.avg ?? latest.lbs)} unit={massLabel(massUnit, { plural: true })} emphasis />
            <StatCard label="Body fat"
              value={latest.fatPct != null ? Math.round(latest.fatPct * 10) / 10 : '—'} unit="%" />
            <StatCard label={embedded ? <span title={trendDates}>{weightTrend.trendDays || 7}d trend</span> : `Trend · ${trendDates}`}
              value={weightTrend.deltaLbs == null ? 'no trend yet' : (
                <span className={`health-progress__trend health-progress__trend--${weightTrend.direction}`}>
                  <span aria-hidden="true">{TREND_ARROWS[weightTrend.direction]}</span> {fmtDelta(weightTrend.deltaLbs)}
                </span>
              )} unit={weightTrend.deltaLbs == null ? '' : unitLabel} />
            {/* Zero is BALANCED, not a missing figure — and an absent
                calorie_balance is the missing one. */}
            <StatCard label={embedded ? <span title="Daily balance from weight trend">Est. balance</span> : 'Daily balance from weight trend'}
              value={latest.calorieBalance == null ? '—' : (latest.calorieBalance === 0 ? 'Balanced' : `${latest.calorieBalance > 0 ? '+' : '−'}${Math.abs(latest.calorieBalance)}`)}
              unit={latest.calorieBalance ? 'kcal' : ''} />
            {projection ? <StatCard label={`Days to ${targetBodyFatPct}%`}
              value={projection.days == null ? PROJECTION_BLOCKED[projection.reason] : (projection.days === 0 ? 'reached' : projection.days)}
              unit={projection.days ? goalDate(latest.date, projection.days) || '' : ''} /> : null}
          </div>
        </>
      )}
    </SectionCard>
  );
}

function GoalForm({ goalsRes, onClose }) {
  const [form, setForm] = useState(() => goalsRes.data?.goals || emptyGoals());
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  // Stored values are pounds. The screen reads and types in the household's unit.
  const { massUnit } = useHealthDisplayPreferences();
  const shown = (pounds, digits = 1) => displayMass(pounds, massUnit, digits);
  const typed = (value) => (value === '' || value == null ? '' : toPounds(Number(value), massUnit));
  const usingFixedBreakEven = form?.maintenanceKcal !== '' && form?.maintenanceKcal != null;

  const saveGoals = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const payload = Object.fromEntries(Object.entries(form).filter(([, value]) => value !== ''));
      await DaysideAPI(goalsPath, payload, 'PUT');
      logger.info('goals.saved', {});
      // Both the daily ledger and range charts include budgets calculated from these goals.
      invalidateApiResources(path => path === goalsPath || path.startsWith('api/v1/health/budget/range?')
        || path.startsWith('api/v1/health/day?'));
      onClose();
    } catch (err) {
      logger.error('goals.save.failed', { error: err?.message });
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open onClose={() => { if (!saving) onClose(); }} title="Edit goals">
      {form && (
        <Stack component="form" className="health-number-form" gap="sm" onSubmit={event => { event.preventDefault(); if (!saving) saveGoals(); }}>
          {saveError ? <Text role="alert" size="sm" c="red">{goalSaveMessage(saveError)}</Text> : null}
          <fieldset disabled={saving} style={{ border: 0, margin: 0, minWidth: 0, padding: 0 }}>
            <Stack gap="sm">
              <SegmentedControl aria-label="Sex for budget calculation" value={form.sex || 'male'} onChange={(v) => setForm({ ...form, sex: v })}
                data={[{ label: 'Male', value: 'male' }, { label: 'Female', value: 'female' }]} />
              <NumberInput hideControls label="Target weight" suffix={` ${massLabel(massUnit, { plural: true })}`} decimalScale={1} value={shown(form.targetWeightLbs) ?? ''}
                onChange={(v) => setForm({ ...form, targetWeightLbs: typed(v) })} />
              <NumberInput hideControls label="Weekly rate" suffix={` ${massLabel(massUnit, { plural: true })}/wk`} step={massUnit === 'kg' ? 0.1 : 0.25} decimalScale={2} value={shown(form.weeklyRateLbs, 2) ?? ''}
                onChange={(v) => setForm({ ...form, weeklyRateLbs: typed(v) })} />
              {/* Drives the "days to N%" projection. Left blank it falls back to
                  DEFAULT_TARGET_BODY_FAT_PCT rather than hiding the cell. */}
              <NumberInput hideControls label="Target body fat" suffix=" %" step={0.5} decimalScale={1}
                placeholder={String(DEFAULT_TARGET_BODY_FAT_PCT)} value={form.targetBodyFatPct}
                onChange={(v) => setForm({ ...form, targetBodyFatPct: v })} />
              <NumberInput hideControls label="Activity baseline" step={0.05} decimalScale={2} value={form.activityBaseline}
                disabled={usingFixedBreakEven}
                description={usingFixedBreakEven ? 'Clear Break even to use Activity baseline.' : undefined}
                onChange={(v) => setForm({ ...form, activityBaseline: v })} />
              {/* A fixed break-even replaces BMR x activity baseline; blank uses the formula. */}
              <NumberInput hideControls label="Break even" suffix=" kcal" placeholder="From formula" value={form.maintenanceKcal ?? ''}
                onChange={(v) => setForm({ ...form, maintenanceKcal: v })} />
              <NumberInput hideControls label="Budget floor" suffix=" kcal" value={form.budgetFloor}
                onChange={(v) => setForm({ ...form, budgetFloor: v })} />
              <NumberInput hideControls label="Height" suffix=" in" value={form.heightIn}
                onChange={(v) => setForm({ ...form, heightIn: v })} />
              <NumberInput hideControls label="Birth year" value={form.birthYear}
                onChange={(v) => setForm({ ...form, birthYear: v })} />

              {/* Macro targets (Task 6.1). Leave one blank and it is CLEARED, not
                  zero — the bar row draws nothing for a macro with no target
                  rather than drawing a bar against a goal of 0. */}
              <Text size="xs" c="dimmed">Macro goals — blank means no target</Text>
              {MACRO_GOAL_FIELDS.map((f) => (
                <NumberInput hideControls key={f.key} label={f.label} suffix=" g" min={0}
                  value={form.macroGoals?.[f.key] ?? ''}
                  onChange={(v) => setForm(setMacroGoal(form, f.key, v))} />
              ))}

              {/* Watch micros. Clearing a limit stops watching that micro
                  outright — there is no "watched with no limit" state. */}
              <Text size="xs" c="dimmed">Watch micros — blank means not watched</Text>
              {WATCH_MICRO_FIELDS.map((f) => {
                const watch = watchFor(form, f.key);
                return (
                  <div key={f.key} className="health-goals__watch">
                    <NumberInput hideControls label={`${f.label} limit`} suffix={` ${f.unit}`} min={0}
                      value={watch?.limit ?? ''}
                      onChange={(v) => setForm(setWatchMicro(form, f.key, { limit: v }))} />
                    {watch ? (
                      <SegmentedControl aria-label={`${f.label} direction`} size="xs" value={watch.direction}
                        onChange={(v) => setForm(setWatchMicro(form, f.key, { direction: v }))}
                        data={[{ label: 'Stay under', value: 'ceiling' }, { label: 'Reach', value: 'floor' }]} />
                    ) : null}
                  </div>
                );
              })}
            </Stack>
          </fieldset>
          <Button type="submit" loading={saving}>Save goals</Button>
        </Stack>
      )}
    </Sheet>
  );
}

export function GoalEditor({ open, onClose, resource }) {
  const goals = useGoals(open && !resource);
  const goalsRes = resource ?? goals;
  const { regionProps, retry } = useRetryRegion(goalsRes.reload, goalsRes.loading || goalsRes.revalidating);
  if (!open) return null;
  const error = unavailableError(goalsRes);
  if (error || !goalsRes.data) return <Sheet open title="Edit goals" onClose={onClose}>
    <section aria-label="Goals" {...regionProps}>
      {error ? <ErrorState error={error} onRetry={retry} label="Goals" />
        : <LoadingState componentId="GoalEditor" regionId="form" placeholder={GoalEditorFormShape} label="goals" />}
    </section>
  </Sheet>;
  return <GoalForm goalsRes={goalsRes} onClose={onClose} />;
}

export function BalanceDetail({ period, days, entries, session }) {
  const { massUnit } = useHealthDisplayPreferences();
  const { historyState, dispatchHistory, today, onOpenDay } = session;
  return <DailyBalanceChart key={period.from + period.to} period={period}
    page={historyState.breakdown} onPage={start => dispatchHistory?.({ type: 'breakdown', range: period, start })}
    days={days} weights={entries} unit={massLabel(massUnit)} today={today} onSelect={onOpenDay} />;
}

export function ProgressTile({ tile, frame, session }) {
  const { history, today, historyState, dispatchHistory, onOpenDay, onSetupGoals } = session;
  const visible = session.active && frame.visible;
  const goalsRes = useGoals(visible && tile.type !== 'balanceHistory');
  if (!visible) return null;
  if (tile.type === 'goals') return <GoalsSummary embedded={tile.collapsible} goalsRes={goalsRes} onEdit={onSetupGoals} />;
  if (tile.type === 'bodyComposition') {
    const weightRes = history.weights;
    if (unavailableError(weightRes)) return <ErrorState error={weightRes.error} onRetry={weightRes.reload} label="Weight history" />;
    if (weightRes.loading) return <LoadingState componentId="ProgressTile" regionId="plot" placeholder={ProgressTilePlotShape} label="weight" />;
    return <BodyComposition embedded={tile.collapsible} weightRes={weightRes} goalsRes={goalsRes} today={session.date} />;
  }
  if (tile.type === 'balanceHistory') return <HistoryPanel history={history} today={today}
    state={historyState} dispatch={dispatchHistory} returnTo={session.progressReturn} onOpenDay={onOpenDay}>
    {args => <BalanceDetail {...args} session={session} />}
  </HistoryPanel>;
  return null;
}

function GoalsSummaryGridShape() {
  return <GridShape count={4} min="8em" />;
}

function GoalEditorFormShape() {
  return <FormShape count={3} inline />;
}

function ProgressTilePlotShape() {
  return <PlotShape ratio="2 / 1" />;
}
