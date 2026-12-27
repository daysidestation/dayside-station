import Highcharts from 'highcharts';
import HighchartsReact from 'highcharts-react-official';
import { useMemo, useRef } from 'react';
import { useChartThemeTokens } from '@/lib/theme/useChartThemeTokens.js';
import { historyScale } from './historyScale.js';

export function exerciseTooltip(p) {
  if (p.date) return p.date + '<br/><b>' + Math.round(p.minutes) + ' min</b>';
  return p.from + ' – ' + p.to + '<br/><b>' + p.mean.toFixed(1) + ' min/day</b><br/>' + Math.round(p.total) +
    ' min logged · ' + p.days + (p.days === 1 ? ' active day' : ' active days');
}

function chartOptions({ recent, archive }, tokens) {
  const { xAxis, split, step, tickPositions } = historyScale(recent, archive, tokens);
  const bars = archive.map((p, i) => ({
    x: (i + .5) * step, y: p.mean, custom: p,
  })).concat(recent.map((day, i) => ({ x: split + i + .5, y: day.minutes, custom: day })));
  return {
    chart: { type: 'column', backgroundColor: 'transparent', animation: false,
      spacing: [archive.length ? 22 : 6, 1, 1, 4], style: { fontFamily: 'inherit' } },
    title: { text: null }, legend: { enabled: false }, credits: { enabled: false },
    accessibility: { enabled: false },
    xAxis,
    yAxis: { title: { text: null }, opposite: true, min: 0, gridLineColor: 'var(--health-grid)',
      tickPixelInterval: 30, labels: { style: { color: tokens.textMid, fontSize: '11px' }, x: 4 } },
    tooltip: { backgroundColor: tokens.surface, borderColor: tokens.border, style: { color: tokens.textHigh },
      formatter() {
        const p = (this.point ?? this).custom;
        return exerciseTooltip(p);
      } },
    series: [{ name: 'Logged minutes', data: bars, color: 'var(--ds-warning)',
      animation: false, borderWidth: 0, borderRadius: 1, pointRange: Math.min(1, step || 1),
      groupPadding: .05, pointPadding: .04, minPointLength: 1 }],
    responsive: { rules: [{ condition: { maxWidth: 760 },
      chartOptions: { xAxis: { tickPositions: tickPositions.filter((x, i) => x >= split || i % 2 === 0) } } }] },
  };
}

export default function ExerciseHistory({ data }) {
  const host = useRef(null);
  const tokens = useChartThemeTokens(host);
  const options = useMemo(() => tokens && chartOptions(data, tokens), [data, tokens]);
  return <div ref={host} className="health-diary-chart">
    {options && <HighchartsReact highcharts={Highcharts} options={options} containerProps={{ style: { height: '100%' } }} />}
  </div>;
}
