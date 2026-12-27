import { fromPounds, massLabel } from '../../portable/contracts/health/mass.mjs';
import { at, buildWeightChartOptions } from '../progress/weightChart.js';

const names = { year: 'Years', quarter: 'Quarters', month: 'Months', week: 'Weeks' };
const monthDay = iso => new Date(at(iso)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

// One slot per period on the left. The right half always spans 90 calendar days.
export function weightHistoryOptions(rows, archive, unit, tokens) {
  const split = archive.length ? 90 : 0;
  const step = split ? split / archive.length : 0;
  const ranges = [];
  const means = [];
  const area = [];
  const bands = [];
  const scale = [];
  archive.forEach((period, i) => {
    const x = (i + .5) * step;
    const last = bands.at(-1);
    if (last?.unit === period.unit) last.to = (i + 1) * step;
    else bands.push({ unit: period.unit, from: i * step, to: (i + 1) * step });
    if (!period.days) {
      area.push([x, null]);
      return;
    }
    // Extend to the edge of each measured run, including isolated periods.
    const mean = fromPounds(period.mean, unit);
    if (!archive[i - 1]?.days) area.push([i * step, mean]);
    area.push([x, mean]);
    if (!archive[i + 1]?.days) area.push([(i + 1) * step, mean]);
    const low = fromPounds(period.low, unit);
    const high = fromPounds(period.high, unit);
    scale.push(low, high);
    if (high > low) ranges.push([x, low], [x, high], [x, null]);
    means.push({ x, y: mean, custom: { ...period, low, high } });
  });
  const base = buildWeightChartOptions({ entries: rows, tokens, unit, windowDays: 90, scale });
  if (!base) return null;
  const first = at(rows[0].date);
  const dayX = timestamp => split + .5 + (timestamp - first) / 86400000;
  const recent = base.series.map(series => ({
    ...series, data: series.data.map(([time, y]) => [dayX(time), y]),
  }));
  const suffix = massLabel(unit);
  const label = value => value.toFixed(1) + ' ' + suffix;
  const older = split ? [
    { type: 'line', name: 'Daily low to high', color: tokens.textMid, lineWidth: 1,
      enableMouseTracking: false, data: ranges, zIndex: 2 },
    { type: 'scatter', name: 'Period mean', data: means, color: tokens.accent,
      marker: { radius: 2.1, symbol: 'circle' }, zIndex: 3 },
    { type: 'area', name: 'Historical mean fill', data: area, color: tokens.accent,
      fillOpacity: base.plotOptions.areaspline.fillOpacity, lineWidth: 0, marker: { enabled: false },
      enableMouseTracking: false, connectNulls: false, zIndex: 1 },
  ] : [];
  const tickMap = new Map();
  for (const band of bands) {
    const index = Math.round(band.from / step);
    const date = archive[index].from;
    if (!index || band.to - band.from >= 11) tickMap.set((index + .5) * step, date.slice(0, 4));
    if (band.to - band.from > 20) {
      const mid = Math.floor((band.from + band.to) / (2 * step));
      const key = archive[mid].from;
      tickMap.set((mid + .5) * step, band.unit === 'week' ? monthDay(key) : key.slice(0, 4));
    }
  }
  for (const i of [0, 21, 42, 63, 84]) tickMap.set(split + i + .5, monthDay(rows[i].date));
  const tickPositions = [...tickMap.keys()];
  const span = base.yAxis.max - base.yAxis.min;
  const interval = count => [1, 2, 5, 10, 20, 25, 50, 100].find(n => n * count >= span) ?? Math.ceil(span / count);
  const muted = { color: tokens.textMid, fontSize: '11px' };
  return {
    ...base,
    yAxis: { ...base.yAxis, tickInterval: interval(6) },
    series: [...recent, ...older],
    tooltip: { ...base.tooltip, shared: false, useHTML: false, formatter() {
      const point = this.point ?? this;
      const p = point.custom;
      if (p) {
        const range = p.days > 1 ? '<br/>Range ' + label(p.low) + ' – ' + label(p.high) : '';
        return p.from + ' – ' + p.to + '<br/>' + (p.days === 1 ? 'Measured ' : 'Mean ') +
          '<b>' + label(point.y) + '</b>' + range + '<br/>' + p.days + (p.days === 1 ? ' weigh-in day' : ' weigh-in days');
      }
      return rows[Math.floor(point.x - split)].date + '<br/>' + point.series.name + ' <b>' + label(point.y) + '</b>';
    } },
    xAxis: {
      type: 'linear', min: 0, max: split + 90, startOnTick: false, endOnTick: false,
      tickPositions, tickLength: 0, lineColor: tokens.textMid, crosshair: { color: tokens.textMid },
      labels: { formatter() { return tickMap.get(this.value); }, rotation: 0, style: muted },
      gridLineWidth: 1, gridLineColor: 'var(--health-rule)',
      plotLines: [
        ...base.xAxis.plotLines.map(({ value }) => ({ value: dayX(value), color: tokens.border, width: 1 })),
        ...bands.map(({ to }) => ({ value: to, color: to === split ? tokens.accent : tokens.border, width: to === split ? 2 : 1, zIndex: 4 })),
      ],
      plotBands: split ? [...bands.filter(b => b.to - b.from >= 12), { from: split, to: split + 90, unit: 'day' }].map(({ from, to, unit: band }) => ({
        from, to, color: 'transparent', label: { text: names[band] ?? 'Last 90 days', y: -5, style: muted },
      })) : [],
    },
    responsive: { rules: [{
      condition: { minWidth: 541, maxWidth: 760 },
      chartOptions: { xAxis: { tickPositions: tickPositions.filter((x, i) => x >= split || i % 2 === 0) } },
    }, {
      condition: { maxWidth: 540 },
      chartOptions: { plotOptions: { scatter: { marker: { radius: 1.3 } } }, xAxis: {
        tickPositions: split ? [tickPositions[0], split + .5, split + 84.5] : [0.5, 84.5],
        plotBands: [], labels: { rotation: 0, style: { fontSize: '10px' } },
      }, yAxis: { tickInterval: interval(3),
        labels: { style: { width: '48px', fontSize: '10px', textOverflow: 'none' } } } },
    }] },
  };
}
