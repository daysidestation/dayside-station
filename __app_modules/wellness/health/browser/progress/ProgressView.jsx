import { useMemo, useRef, useState } from 'react';
import HighchartsReact from 'highcharts-react-official';
import Highcharts from 'highcharts';
import { Button, NumberInput, SegmentedControl, Stack, Text } from '@mantine/core';
import { SectionCard, StatCard, Sheet, LoadingState, EmptyState, ErrorState, useRetryRegion } from '@/lib/ui';
import { invalidateApiResources, useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { unavailableError } from "../healthResources.js";
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { createAppLogger } from "../../../../../frontend/src/lib/ui/createAppLogger.js";
import { localTodayISO } from "../today/mealBuckets.js";
import { MACRO_GOAL_FIELDS, WATCH_MICRO_FIELDS, setMacroGoal, setWatchMicro, watchFor } from "./goalFields.js";
import { useBudgetRange } from "../today/useBudgetRange.js";
import { MonthBlock } from "../today/MonthBlock.jsx";
import { DailyBalanceChart } from "./DailyBalanceChart.jsx";
import { IntakeBurnChart } from "./IntakeBurnChart.jsx";
import { goalSaveMessage } from "./goalSaveError.js";
import { addCalendarDays as addDays } from "../../../../../frontend/src/lib/calendarDay.js";
import { useChartThemeTokens } from '@/lib/theme/useChartThemeTokens.js';
import { normalizeWeightEntries, buildWeightSeries, fmtDelta, fmtLbs, TREND_ARROWS } from "../today/weightSeries.js";
import { useHealthDisplayPreferences } from "../display/HealthDisplayPreferences.jsx";
import { fromPounds, toPounds, massLabel } from "../../portable/contracts/health/mass.mjs";
import { buildWeightChartOptions, daysToGoal, goalDate, DEFAULT_TARGET_BODY_FAT_PCT } from "./weightChart.js";

// A household with no goals has no budget to chart. That is not a failure.
const needsGoals = resource => unavailableError(resource)?.status === 409;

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

export function ProgressView({ onSelectDay }) {
  const containerRef = useRef(null);
  const tokens = useChartThemeTokens(containerRef);

  const weightRes = useApiResource('api/v1/health/weight', { label: 'weight', logger });
  const weightError = unavailableError(weightRes);
  const { regionProps: weightRegion, retry: retryWeight } = useRetryRegion(weightRes.reload, weightRes.loading || weightRes.revalidating);
  const goalsRes = useApiResource(goalsPath, { label: 'goals', logger });
  const goalsError = unavailableError(goalsRes);
  const { regionProps: goalsRegion, retry: retryGoals } = useRetryRegion(goalsRes.reload, goalsRes.loading || goalsRes.revalidating);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [editingGoals, setEditingGoals] = useState(false);

  // ONE request for the whole window. This used to be 14 parallel
  // `GET /budget?date=` calls fired from an effect — the same fan-out the week
  // strip had, on a page that is often opened right after Today.
  const today = localTodayISO();
  const adherence = useBudgetRange(addDays(today, -13), today);
  // 30 days of intake vs burn, its own range because it is a different window.
  const intakeBurn = useBudgetRange(addDays(today, -29), today);
  const { regionProps: adherenceRegion, retry: retryAdherence } = useRetryRegion(adherence.reload, adherence.loading || adherence.revalidating);
  const { regionProps: intakeBurnRegion, retry: retryIntakeBurn } = useRetryRegion(intakeBurn.reload, intakeBurn.loading || intakeBurn.revalidating);

  // Stored values are pounds. The screen reads and types in the household's unit.
  const { massUnit } = useHealthDisplayPreferences();
  const unitLabel = massLabel(massUnit);
  const shown = (pounds, digits = 1) => { const v = fromPounds(typeof pounds === 'number' ? pounds : Number(pounds), massUnit); return pounds === '' || pounds == null || v == null ? null : Math.round(v * 10 ** digits) / 10 ** digits; };
  const typed = (value) => (value === '' || value == null ? '' : toPounds(Number(value), massUnit));
  const entries = useMemo(() => normalizeWeightEntries(weightRes.data, { unit: massUnit }), [weightRes.data, massUnit]);

  const latest = entries[entries.length - 1] || null;
  const weightTrend = useMemo(() => buildWeightSeries(weightRes.data, { unit: massUnit }), [weightRes.data, massUnit]);

  const displayedGoals = editingGoals ? form : goalsRes.data?.goals;
  const goalLbs = shown(displayedGoals?.targetWeightLbs);
  const chartOptions = useMemo(
    () => buildWeightChartOptions({ entries, tokens, goalLbs: goalLbs || null, unit: massUnit }),
    [tokens, entries, goalLbs, massUnit],
  );

  // The projection rides on the DERIVED delta the trend cell shows, never the
  // stored `..._7day_trend` field, so the two cells cannot print different
  // futures for the same day.
  // Number() rather than ?? — a cleared NumberInput is '', which is not nullish
  // and would otherwise be handed to the projection as a target of "".
  const goalsKnown = editingGoals || goalsRes.data != null;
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
      setEditingGoals(false);
    } catch (err) {
      logger.error('goals.save.failed', { error: err?.message });
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  };

  const setupFirst = needsGoals(intakeBurn) || needsGoals(adherence) || (goalsRes.data && !goalsRes.data.goals);
  const goalsCard = (
    <SectionCard title="Goals">
      <section {...goalsRegion} aria-label="Goals">
        {goalsError ? <ErrorState error={goalsError} onRetry={retryGoals} label="Goals" />
          : goalsRes.loading && !goalsRes.data ? <LoadingState label="goals" rows={1} />
            : <div className="health-goals-summary"><Text size="sm">{goalsRes.data?.goals
              ? `Target ${shown(goalsRes.data.goals.targetWeightLbs) ?? '—'} ${unitLabel} · ${shown(goalsRes.data.goals.weeklyRateLbs, 2) ?? '—'} ${unitLabel}/week · Floor ${goalsRes.data.goals.budgetFloor ?? '—'} kcal${goalsRes.data.goals.maintenanceKcal ? ` · Break even ${goalsRes.data.goals.maintenanceKcal} kcal` : ''}`
              : 'Set your goals to calculate a daily budget.'}</Text>
              <Button mih={44} variant="light" onClick={() => { setForm(goalsRes.data?.goals || emptyGoals()); setSaveError(null); setEditingGoals(true); }}>Edit goals</Button></div>}
      </section>
    </SectionCard>
  );

  return (
    <div className="health-progress" ref={containerRef}>
      {setupFirst && goalsCard}
      <section aria-label="Daily calorie balance" {...intakeBurnRegion}>
        <SectionCard title="Daily calorie balance">
          {needsGoals(intakeBurn) ? <EmptyState title="No daily budget yet" hint="Set your goals above to see this chart." />
            : unavailableError(intakeBurn) ? <ErrorState error={intakeBurn.error} onRetry={retryIntakeBurn} label="Daily calorie balance" />
              : intakeBurn.loading ? <LoadingState label="daily calorie balance" rows={3} />
                : <DailyBalanceChart days={intakeBurn.days} today={today} onSelect={onSelectDay} />}
        </SectionCard>
      </section>
      <section {...weightRegion} aria-label="Weight history">
        {weightError ? <ErrorState error={weightError} onRetry={retryWeight} label="Weight history" />
          : weightRes.loading && weightRes.data == null ? <LoadingState label="weight history" rows={5} /> : (
            <SectionCard title="Weight">
              {!latest ? <Text size="sm" c="dimmed">No weigh-ins recorded yet.</Text> : (
                <>
                  {chartOptions ? <HighchartsReact highcharts={Highcharts} options={chartOptions} /> : null}
                  <div className="health-progress__stats">
                    <StatCard label={`Weight · as of ${latest.date}`}
                      value={fmtLbs(latest.avg ?? latest.lbs)} unit={massLabel(massUnit, { plural: true })} emphasis />
                    <StatCard label="Composition"
                      value={latest.fatPct != null ? Math.round(latest.fatPct * 10) / 10 : '—'} unit="%" />
                    <StatCard label={`Trend · ${weightTrend.trendDays ?? 7} days`}
                      value={weightTrend.deltaLbs == null ? 'no trend yet' : (
                        <span className={`health-progress__trend health-progress__trend--${weightTrend.direction}`}>
                          <span aria-hidden="true">{TREND_ARROWS[weightTrend.direction]}</span> {fmtDelta(weightTrend.deltaLbs)}
                        </span>
                      )} unit={weightTrend.deltaLbs == null ? '' : unitLabel} />
                    {/* Zero is BALANCED, not a missing figure — and an absent
                        calorie_balance is the missing one. */}
                    <StatCard label="Daily balance from weight trend"
                      value={latest.calorieBalance == null ? '—' : (latest.calorieBalance === 0 ? 'Balanced' : `${latest.calorieBalance > 0 ? '+' : '−'}${Math.abs(latest.calorieBalance)}`)}
                      unit={latest.calorieBalance ? 'kcal' : ''} />
                    {projection ? <StatCard label={`Days to ${targetBodyFatPct}%`}
                      value={projection.days == null ? PROJECTION_BLOCKED[projection.reason] : (projection.days === 0 ? 'reached' : projection.days)}
                      unit={projection.days ? goalDate(latest.date, projection.days) || '' : ''} /> : null}
                  </div>
                </>
              )}
            </SectionCard>
          )}
      </section>

      {/* MonthBlock is the same bar block the Today sidebar draws — one
          component, one arithmetic, one honesty rule (a hole is hollow), rather
          than a second local copy that can drift from it. */}
      <SectionCard title="Logged intake — last 14 days · current goals">
        <section {...adherenceRegion} aria-label="Logged intake">
          {needsGoals(adherence) ? <EmptyState title="No daily budget yet" hint="Set your goals above to see this chart." />
            : unavailableError(adherence) ? <ErrorState error={adherence.error} onRetry={retryAdherence} label="Logged intake" />
            : adherence.loading ? <LoadingState label="adherence" rows={2} /> : (
              <MonthBlock days={adherence.days} loading={adherence.loading} title={null} />
            )}
        </section>
      </SectionCard>

      {!unavailableError(intakeBurn) && !intakeBurn.loading && (
        <SectionCard title="Food vs exercise — last 30 days" aria-label="Intake vs burn">
          <IntakeBurnChart days={intakeBurn.days} title={null} />
        </SectionCard>
      )}

      {!setupFirst && goalsCard}

      <Sheet open={editingGoals} onClose={() => { if (!saving) { setEditingGoals(false); setForm(goalsRes.data?.goals || null); } }} title="Edit goals">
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
    </div>
  );
}
export default ProgressView;
