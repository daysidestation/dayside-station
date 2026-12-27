import { useDiaryCursor } from './useDiaryCursor.js';
import { useMemo, useRef } from 'react';
import Highcharts from 'highcharts';
import HighchartsReact from 'highcharts-react-official';
import { useChartThemeTokens } from '@/lib/theme/useChartThemeTokens.js';
import { massLabel } from '../../portable/contracts/health/mass.mjs';
import { weightHistoryOptions } from './weightHistory.js';
import { at, monthBoundaries } from '../progress/weightChart.js';

const tones = {
  green: 'var(--ds-chart-success)', yellow: 'var(--ds-chart-warning)',
  blue: 'var(--ds-chart-info)', red: 'var(--ds-chart-danger)', neutral: 'var(--ds-text-mid)',
};

function deficitOptions(rows, tokens) {
  return {
    chart: { backgroundColor: 'transparent' },
    title: { text: null }, credits: { enabled: false },
    xAxis: { type: 'datetime', plotLines: monthBoundaries(rows, tokens.textLow) },
    yAxis: {
      opposite: true, title: { text: null },
      plotLines: [{ value: 0, color: tokens.textMid, width: 1, zIndex: 4 }],
      labels: { formatter() { return this.value > 0 ? '+' + this.value : this.value; } },
    },
    tooltip: {
      backgroundColor: tokens.surface, borderColor: tokens.border, style: { color: tokens.textHigh },
      xDateFormat: '%b %e',
      pointFormatter() {
        if (this.y === 0) return 'Break-even · 0 kcal';
        return this.y > 0 ? `Deficit · +${this.y} kcal` : `Surplus · −${Math.abs(this.y)} kcal`;
      },
    },
    series: [{
      type: 'column', name: 'Deficit', borderWidth: 0, borderRadius: 1,
      groupPadding: .09, pointPadding: .06, minPointLength: 2, pointRange: 86400000,
      data: rows.map(row => ({
        x: at(row.date), y: row.deficit, color: tones[row.tone] ?? tones.neutral,
      })),
    }],
  };
}

const containerProps = { style: { width: '100%', height: '100%' } };
export default function DiaryChart({ selected, rows, unit, archive, projection, zoomRecent }) {
  const host = useRef(null);
  const tokens = useChartThemeTokens(host);
  const options = useMemo(() => {
    if (!tokens) return null;
    const base = unit ? weightHistoryOptions(rows, archive, unit, tokens, projection, zoomRecent) : deficitOptions(rows, tokens);
    if (!base) return null;
    const first = at(rows[0].date);
    const last = at(rows.at(-1).date);
    const week = 7 * 86400000;
    const ticks = [];
    for (let t = last - 2 * 86400000; t > first + week * .6; t -= week) ticks.unshift(t);
    if (!ticks.length) ticks.push(first, last);
    return {
      ...base, tooltip: { ...base.tooltip, shadow: false }, accessibility: { enabled: false },
      chart: { ...base.chart, height: null, animation: false, spacing: [unit && (archive.length || projection) ? 22 : 6, 1, 1, 4], style: { fontFamily: 'inherit' } },
      legend: { enabled: false },
      plotOptions: { ...base.plotOptions, series: { animation: false, states: { inactive: { opacity: 1 } } } },
      xAxis: unit ? base.xAxis : {
        ...base.xAxis, min: first, max: last, tickPositions: ticks,
        gridLineWidth: 1, gridLineColor: 'var(--health-rule)', lineColor: tokens.textMid,
        tickLength: 0, crosshair: { color: tokens.textMid },
        plotLines: base.xAxis.plotLines.map(({ value }) => ({ value, color: tokens.border, width: 2 })),
        labels: { rotation: -35, format: '{value:%b %e}', style: { color: tokens.textMid, fontSize: '11px', fontWeight: '600' } },
      },
      yAxis: Array.isArray(base.yAxis) ? base.yAxis : {
        ...base.yAxis, offset: 0, gridLineColor: 'var(--health-grid)', tickPixelInterval: 24,
        labels: {
          ...base.yAxis.labels, x: 5, style: { color: tokens.textMid, fontSize: '11px' },
          ...(unit && { format: '{value}\u00a0' + massLabel(unit, { plural: true }) }),
        },
      },
      responsive: unit ? base.responsive : { rules: [{
        condition: { maxWidth: 260 },
        chartOptions: {
          xAxis: { tickPositions: ticks.length > 2 ? [ticks[1], ticks.at(-1)] : ticks, labels: { rotation: 0, style: { fontSize: '10px' } } },
          yAxis: { labels: { style: { width: '48px', fontSize: '10px', textOverflow: 'none' } },
            tickPixelInterval: 32, ...(unit && { tickInterval: Math.ceil((base.yAxis.max - base.yAxis.min) / 3) }) },
        },
      }] },
    };
  }, [rows, unit, tokens, archive, projection, zoomRecent]);
  const chartRef = useDiaryCursor(options, rows, archive, selected);
  return <span ref={host} className="health-diary-chart" aria-hidden="true">
    {options && <HighchartsReact key={Array.isArray(options.yAxis) ? "dual" : "single"} ref={chartRef} containerProps={containerProps} highcharts={Highcharts} options={options} />}
  </span>;
}
