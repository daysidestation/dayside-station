import { useDiaryCursor } from './useDiaryCursor.js';
import Highcharts from 'highcharts';
import HighchartsMore from 'highcharts/highcharts-more';
import { exerciseUnit, formatExercise, pulseBounds, exerciseSummary } from './ExerciseMetric.jsx';
import HighchartsReact from 'highcharts-react-official';
import { useMemo, useRef } from 'react';
import { useChartThemeTokens } from '@/lib/theme/useChartThemeTokens.js';
import { historyScale } from './historyScale.js';
import { positionHistoryTip } from './historyTooltip.js';

HighchartsMore(Highcharts);

const dates = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
function periodTitle(p) {
  if (p.date) return dates.format(new Date(p.date));
  const start = new Date(p.from), end = new Date(p.to);
  const whole = start.getUTCDate() === 1 && new Date(+end + 86400000).getUTCDate() === 1;
  if (whole && p.from.slice(0, 7) === p.to.slice(0, 7)) {
    return start.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  if (whole && p.from.slice(0, 4) === p.to.slice(0, 4)) {
    const m = start.getUTCMonth(), n = end.getUTCMonth();
    if (!m && n === 11) return String(start.getUTCFullYear());
    if (m % 3 === 0 && n === m + 2) return 'Q' + (m / 3 + 1) + ' ' + start.getUTCFullYear();
  }
  return dates.formatRange(start, end);
}

export function exerciseTooltip(p, metric = 'minutes', tokens = {}) {
  const format = v => formatExercise(v, metric);
  const range = (a, b) => format(a).split(' ')[0] + '–' + format(b);
  const rows = [];
  if (metric === 'heartRate') {
    const hr = p.date ? p.heartRate : p;
    rows.push(['Average', format(hr.mean)]);
    if (hr.low != null && hr.high != null) rows.push(['Range', range(hr.low, hr.high)]);
    else if (hr.high != null) rows.push(['Peak', format(hr.high)]);
    if (hr.sd != null) rows.push(['Std. dev.', hr.sd.toFixed(1) + ' bpm']);
  } else if (p.date) {
    rows.push(['Total', p[metric] == null ? 'No reading' : format(p[metric])]);
    if (p.rolling != null) rows.push(['7-day avg', format(p.rolling)]);
  } else {
    if (p.median != null) {
      rows.push(['Median', format(p.median)]);
      if (p.days > 1) rows.push(['Middle 50%', range(p.q1, p.q3)], ['Range', range(p.low, p.high)]);
    } else rows.push(['Daily avg', p.mean.toFixed(1) + ' min/day']);
    rows.push(['Total', exerciseSummary([p.total], metric)]);
  }
  if (!p.date) rows.push(['Days logged', p.days]);
  const muted = tokens.textMid ?? 'inherit';
  return '<span class="health-history-tip"><span class="health-history-tip__date" style="color:' +
    muted + '">' + periodTitle(p) + '</span>' + rows.map(([label, value], i) =>
    '<span style="color:' + muted + '">' + label + '</span>' +
    (i ? '<span>' + value + '</span>' : '<b style="color:' + (tokens.accent ?? 'inherit') + '">' + value + '</b>')).join('') + '</span>';
}

// Average recorded totals only. An absent reading never counts as zero.
export function rollingAverage(rows, metric, index) {
  if (index < 6) return null;
  const week = rows.slice(index - 6, index + 1).map(d => d[metric]).filter(Number.isFinite);
  return week.length ? week.reduce((sum, n) => sum + n, 0) / week.length : null;
}

export function chartOptions({ recent, archive, metric = 'minutes' }, tokens) {
  const gap = archive.length ? 6 : 0;
  const { xAxis, split, step, tickPositions } = historyScale(recent, archive, tokens, null, gap);
  const pulse = metric === 'heartRate';
  const color = pulse ? 'var(--ds-chart-line, var(--ds-accent))' : 'var(--ds-chart-warning, var(--ds-warning))';
  const series = [];
  xAxis.gridLineWidth = 0;
  xAxis.plotLines = xAxis.plotLines.map(line => ({ ...line, color: 'var(--health-rule)' }));
  const boxes = (data, yAxis) => ({
    type: 'boxplot', data, yAxis, color, fillColor: 'color-mix(in srgb, ' + color + ' 50%, transparent)',
    stemColor: 'color-mix(in srgb, var(--health-label) 65%, transparent)', whiskerLength: 0, medianColor: tokens.textHigh, medianWidth: 2,
    lineWidth: 1, pointRange: yAxis ? step : 1, groupPadding: .1, pointPadding: .08,
  });
  const axis = opposite => ({
    opposite, title: { text: null }, min: pulse ? undefined : 0, gridLineColor: 'var(--health-rule)',
    tickPixelInterval: 37, allowDecimals: metric === 'miles', showEmpty: false,
    labels: { style: { color: tokens.textMid, fontSize: '11px' }, x: opposite ? 5 : -5 },
  });
  const yAxis = [axis(true)];
  if (archive.length) {
    const width = 90 / xAxis.max * 100 + '%';
    Object.assign(yAxis[0], { width, left: 100 * split / xAxis.max + '%' });
    yAxis.push({ ...axis(false), left: '0%', width });
    // Preserve every box. Mark exceptional whiskers at the ceiling and
    // keep the actual high in the original row for inspection.
    const upper = Math.max(...archive.map(p => p.q3 ?? 0));
    const limit = pulse || !upper ? Infinity : upper * 1.6;
    const peaks = [], history = [];
    archive.forEach((p, i) => {
      if (p.mean == null && p.median == null) return;
      const x = (i + .5) * step;
      const stats = pulse ? pulseBounds(p) : p.median == null
        ? { low: p.mean, q1: p.mean, median: p.mean, q3: p.mean, high: p.mean } : p;
      if (stats.high > limit) peaks.push({ x, y: limit, custom: p });
      history.push({ ...stats, x, high: Math.min(stats.high, limit), custom: p });
    });
    // Keep the quartile boxes, but let the median read as a single
    // trace where many periods occupy only a few pixels each.
    series.push({ ...boxes(history, 1), lineWidth: 0.5, stemWidth: 1, medianWidth: 1,
      stemColor: 'var(--health-grid)', medianColor: color });
    if (history.length > 1 && !pulse) {
      const medians = new Map(history.map(point => [point.x, point.median]));
      series.push({ type: 'line', yAxis: 1, color, lineWidth: 1.5, enableMouseTracking: false,
        marker: { enabled: false }, data: archive.map((_, i) => {
          const x = (i + .5) * step;
          return [x, medians.get(x) ?? null];
        }) });
    }
    if (peaks.length) {
      const highest = Math.max(...peaks.map(point => point.custom.high));
      series.push({ type: 'scatter', yAxis: 1, color, marker: { symbol: 'triangle', radius: 3 }, data: peaks,
        dataLabels: { enabled: true, align: 'left', x: 4, y: 10,
          style: { color: tokens.textHigh, fontWeight: 'normal', textOutline: 'none', fontSize: '11px' },
          formatter() {
            return this.point.custom.high === highest ? formatExercise(highest, metric) : undefined;
          } },
      });
    }
  }
  const daily = [], trend = [];
  recent.forEach((row, i) => {
    const value = row[metric], x = split + i + .5;
    if (pulse) {
      if (value?.mean != null) daily.push({ x, ...pulseBounds(value), custom: row });
      return;
    }
    const rolling = rollingAverage(recent, metric, i);
    trend.push([x, rolling]);
    daily.push({ x, y: value ?? 0, color: value == null ? 'var(--health-meta)' : color, custom: { ...row, rolling } });
  });
  if (pulse) series.push(boxes(daily, 0));
  else series.push(
    { type: 'column', data: daily, color, borderWidth: 0, borderRadius: 1,
      pointRange: 1, groupPadding: .08, pointPadding: .06, minPointLength: 2 },
    { type: 'line', data: trend, color: 'var(--ds-chart-line, var(--ds-accent))', lineWidth: 2, enableMouseTracking: false, marker: { enabled: false } },
  );
  const sparse = tickPositions.filter(x => x < split ? x === tickPositions[0] : x === split + .5 || x === split + 84.5);
  return {
    chart: { type: 'column', backgroundColor: 'transparent', animation: false, alignTicks: false,
      spacing: [archive.length ? 22 : 6, 1, 1, 1], style: { fontFamily: 'inherit' } },
    title: { text: null }, legend: { enabled: false }, credits: { enabled: false },
    accessibility: { enabled: false }, xAxis, yAxis,
    tooltip: { shadow: false, backgroundColor: tokens.surface, borderColor: tokens.border, style: { color: tokens.textHigh },
      useHTML: true, outside: true, shared: true, followPointer: true, hideDelay: 0, animation: false, shape: 'rect', borderWidth: 1,
      borderRadius: 6, padding: 10, positioner: positionHistoryTip,
      formatter() {
        const row = (this.points?.[0]?.point ?? this.point ?? this).custom;
        return row ? exerciseTooltip(row, metric, tokens) : false;
      } },
    plotOptions: { series: { animation: false, grouping: false, states: { inactive: { opacity: 1 } } } },
    series,
    responsive: { rules: [
      { condition: { minWidth: 561, maxWidth: 760 }, chartOptions: {
        xAxis: { tickPositions: tickPositions.filter((x, i) => x >= split || i % 2 === 0) } } },
      { condition: { maxWidth: 560 }, chartOptions: { xAxis: { tickPositions: sparse,
        plotBands: split ? [{ from: 0, to: 90, color: 'transparent', label: { ...xAxis.plotBands.at(-1).label, text: 'History' } },
          xAxis.plotBands.at(-1)] : [] } } },
    ] },
  };
}

const containerProps = { style: { height: '100%' } };
export default function ExerciseHistory({ data, selected }) {
  const host = useRef(null);
  const tokens = useChartThemeTokens(host);
  const options = useMemo(() => tokens && chartOptions(data, tokens), [data, tokens]);
  const chartRef = useDiaryCursor(options, data.recent, data.archive, selected, true);
  return <div ref={host} className="health-diary-chart">
    {options && <HighchartsReact key={data.metric} highcharts={Highcharts} options={options} ref={chartRef} containerProps={containerProps} />}
  </div>;
}
