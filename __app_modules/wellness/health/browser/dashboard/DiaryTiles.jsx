import { DeficitTrend, WeightTrend } from '../history/DiaryOverview.jsx';
import { ActivityHistory } from '../history/TrendRail.jsx';
import { WeekStrip } from '../today/WeekStrip.jsx';
import { ExerciseSection, ExerciseTrend } from '../today/ExerciseSection.jsx';
import { RowPreviewProvider } from '../today/RowPreview.jsx';

export function renderDiaryTile(type, options, frame, session) {
  const { date, today, day, history, inspect } = session;
  const active = session.active && frame.visible;
  switch (type) {
    case 'deficit':
      return <DeficitTrend date={date} today={today} recent={history.recent} days={options.days} onInspect={inspect} />;
    case 'weight':
      return <WeightTrend date={today} selected={date} weights={history.diaryWeights} onInspect={inspect} wide={frame.wide}
        projectionDays={options.projectionDays} history={options.history} />;
    case 'week':
      return <WeekStrip date={date} today={today} recent={history.recent} enabled={active} details={options.details}
        viewportEnd={session.viewportEnd} onViewportChange={session.onViewportChange} onDateChange={session.setDate} />;
    case 'exercise':
      if (frame.compact) return <ExerciseTrend date={history.recent.to ?? date} selected={date} recent={history.recent} />;
      return <RowPreviewProvider>
        <ExerciseSection date={date} active={active} sessions={day.budget?.sessions ?? []}
          loading={day.loading && !day.budget} unavailable={!day.budget} recent={history.recent}
          trend={frame.wide && options.history !== 'recent' ? <ActivityHistory date={today} selected={date} query={history.workouts} /> : null} />
      </RowPreviewProvider>;
    case 'budget': return session.budget;
    case 'dayInput': return session.dayInput;
    case 'mealLog': return session.mealLog(options.columns, active, options.hideEmpty);
    default: return null;
  }
}
