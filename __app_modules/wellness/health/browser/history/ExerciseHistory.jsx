import { useDiaryCursor } from './useDiaryCursor.js';
import Highcharts from 'highcharts';
import HighchartsMore from 'highcharts/highcharts-more';
import { formatExercise, pulseBounds, pulseLabel } from './ExerciseMetric.jsx';
import HighchartsReact from 'highcharts-react-official';
import { useMemo, useRef } from 'react';
import { useChartThemeTokens } from '@/lib/theme/useChartThemeTokens.js';
import { historyScale } from './historyScale.js';

HighchartsMore(Highcharts);

export function exerciseTooltip(p, metric = 'minutes') {
  const label = p.date ?? p.from + ' – ' + p.to;
  if (metric === 'heartRate') return label + '<br/>' + pulseLabel(p.date ? p.heartRate : p);
  const format = value => formatExercise(value, metric);
  if (p.date) return label + '<br/><b>' + format(p[metric]) + '</b>';
  if (p.median != null) return label + '<br/><b>Median ' + format(p.median) + '</b><br/>Middle 50% ' +
    format(p.q1) + ' – ' + format(p.q3) + '<br/>Range ' + format(p.low) + ' – ' + format(p.high) +
    '<br/>' + p.days + (p.days === 1 ? ' logged day' : ' logged days') + ' · ' + format(p.total);
  return p.from + ' – ' + p.to + '<br/><b>' + p.mean.toFixed(1) + ' min/day</b><br/>' + Math.round(p.total) +
    ' min logged · ' + p.days + (p.days === 1 ? ' active day' : ' active days');
}

function chartOptions({ recent, archive, metric = 'minutes' }, tokens) {
  const { xAxis, split, step, tickPositions } = historyScale(recent, archive, tokens);
  const pulse = metric === 'heartRate';
  const boxes = [], bars = [];
  const add = (x, row, daily) => {
    const value = daily ? row[metric] : row;
    if (value == null) return;
    if (pulse && value.mean != null) boxes.push({ x, ...pulseBounds(value), custom: row });
    else if (!pulse && !daily && value.median != null) boxes.push({ x, ...value, custom: row });
    else if (!pulse) bars.push({ x, y: daily ? value : row.mean, custom: row });
  };
  archive.forEach((row, i) => add((i + .5) * step, row, false));
  recent.forEach((row, i) => add(split + i + .5, row, true));
  const color = pulse ? 'var(--ds-accent)' : 'var(--ds-warning)';
  const series = [];
  if (boxes.length) series.push({ type: 'boxplot', data: boxes, color, fillColor: 'color-mix(in srgb, ' + color + ' 42%, transparent)', stemColor: tokens.textMid,
    whiskerLength: 0,
    medianColor: tokens.textHigh, medianWidth: 2, lineWidth: 1, whiskerWidth: 1,
    pointRange: Math.min(1, step || 1), groupPadding: .13, pointPadding: .08 });
  if (bars.length) series.push({ type: 'column', data: bars, color, borderWidth: 0, borderRadius: 1,
    pointRange: 1, groupPadding: .05, pointPadding: .04, minPointLength: 1 });
  return {
    chart: { type: 'column', backgroundColor: 'transparent', animation: false,
      spacing: [archive.length ? 22 : 6, 1, 1, 4], style: { fontFamily: 'inherit' } },
    title: { text: null }, legend: { enabled: false }, credits: { enabled: false },
    accessibility: { enabled: false },
    xAxis,
    yAxis: { title: { text: null }, opposite: true, min: pulse ? undefined : 0, gridLineColor: 'var(--health-grid)',
      tickPixelInterval: 30, labels: { style: { color: tokens.textMid, fontSize: '11px' }, x: 4 } },
    tooltip: { backgroundColor: tokens.surface, borderColor: tokens.border, style: { color: tokens.textHigh },
      formatter() {
        const p = (this.point ?? this).custom;
        return exerciseTooltip(p, metric);
      } },
    plotOptions: { series: { animation: false, grouping: false } },
    series,
    responsive: { rules: [{ condition: { maxWidth: 760 },
      chartOptions: { xAxis: { tickPositions: tickPositions.filter((x, i) => x >= split || i % 2 === 0) } } }] },
  };
}

const containerProps = { style: { height: '100%' } };
export default function ExerciseHistory({ data, selected }) {
  const host = useRef(null);
  const tokens = useChartThemeTokens(host);
  const options = useMemo(() => tokens && chartOptions(data, tokens), [data, tokens]);
  const chartRef = useDiaryCursor(options, data.recent, data.archive, selected);
  return <div ref={host} className="health-diary-chart">
    {options && <HighchartsReact key={data.metric} highcharts={Highcharts} options={options} ref={chartRef} containerProps={containerProps} />}
  </div>;
}
