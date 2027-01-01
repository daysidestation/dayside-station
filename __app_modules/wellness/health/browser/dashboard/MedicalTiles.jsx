import { PlotShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { ErrorState, LoadingState, useRetryRegion } from '@/lib/ui';
import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js';
import { MEDICAL_METRICS } from '../../portable/contracts/health/medicalMetrics.mjs';
import { MedicalView, useMedicalReadings } from '../medical/MedicalView.jsx';
import { medicalSeries } from '../medical/medicalSeries.js';
import './MedicalTiles.scss';

export { MedicalTilesProvider } from '../medical/MedicalView.jsx';

export function MedicalTile({ tile, frame, session }) {
  if (!frame.visible) return null;
  if (tile.type === 'medicalReadings') {
    return <MedicalView metrics={tile.metrics} title={tile.title} />;
  }
  return <MedicalTrend tile={tile} through={session.date ?? session.today} width={frame.width} />;
}

function MedicalTrend({ tile, through, width }) {
  const { med } = useMedicalReadings();
  const { regionProps, retry } = useRetryRegion(med.reload, med.loading);
  const { metric, unit, days = 30 } = tile;
  const label = MEDICAL_METRICS[metric].label;
  const title = tile.title || label;
  const start = addCalendarDays(through, 1 - days);
  const points = medicalSeries(med.data?.metrics ?? [], tile, through);
  const paired = MEDICAL_METRICS[metric].paired;
  return (
    <section className="health-medical-trend" aria-label={title} {...regionProps}>
      <h2>{title}</h2>
      <div>{tile.title && label} {unit}</div>
      <div>{start} – {through}</div>
      {med.loading ? <LoadingState componentId="MedicalTrend" regionId="plot" placeholder={MedicalTrendPlotShape} label={label} /> :
        med.error ? <ErrorState error={med.error} onRetry={retry} label={label} /> :
        !points.length ? <p>No readings in this period</p> : (
          <>
            {paired && <div className="health-medical-trend__legend">
              <span>Systolic</span><span>Diastolic</span>
            </div>}
            <TrendPlot points={points} days={days} through={through} width={width} paired={paired} />
            <ul>
              {points.map(({ date, value, value2 }, index) => (
                <li key={index}>
                  <time dateTime={date}>{date}</time>
                  <span>{paired ? `${value}/${value2 ?? '—'}` : value} {unit}</span>
                </li>
              ))}
            </ul>
          </>
        )}
    </section>
  );
}

function TrendPlot({ points, days, through, width, paired }) {
  const values = points.flatMap(point => paired ? [point.value, point.value2] : [point.value]).filter(Number.isFinite);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const x = date => 5 + (width - 10) * (1 - (Date.parse(through) - Date.parse(date)) / 86400000 / (days - 1));
  const y = value => high === low ? 50 : 94 - 88 * (value - low) / (high - low);
  return (
    <svg width="100%" height="100" viewBox={`0 0 ${width} 100`} aria-hidden="true">
      {(paired ? ['value', 'value2'] : ['value']).map(key => (
        <g key={key} className={key === 'value2' ? 'diastolic' : 'primary'}>
          {points.map((point, index) => {
            const previous = points[index - 1];
            if (!Number.isFinite(point[key])) return null;
            // Leave missing calendar days and missing second values blank.
            const adjacent = previous && Number.isFinite(previous[key])
              && point.date <= addCalendarDays(previous.date, 1);
            return (
              <g key={index}>
                {adjacent && <line x1={x(previous.date)} y1={y(previous[key])}
                  x2={x(point.date)} y2={y(point[key])} />}
                <circle cx={x(point.date)} cy={y(point[key])} r="3" />
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
}

function MedicalTrendPlotShape() {
  return <PlotShape ratio="3 / 1" />;
}
