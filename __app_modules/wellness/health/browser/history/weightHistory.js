import { fromPounds, massLabel } from '../../portable/contracts/health/mass.mjs';
import { buildWeightChartOptions } from '../progress/weightChart.js';
import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js';
import { historyScale } from './historyScale.js';

// Continue the same 30-day delta shown in the footer. Require measured
// support in both halves of the month and a reading in the last week.
export function projectWeight(rows) {
  const current = rows.at(-1);
  const prior = rows.at(-31);
  if (!Number.isFinite(current?.avg) || !Number.isFinite(prior?.avg) ||
      addCalendarDays(prior.date, 30) !== current.date) return null;
  const weighed = day => Number.isFinite(day.measurement);
  if (!rows.slice(-7).some(weighed) || !rows.slice(-31, -14).some(weighed)) return null;
  const value = current.avg + (current.avg - prior.avg);
  return value > 0 ? { date: addCalendarDays(current.date, 30), value } : null;
}

// Preserve the exact shared midpoint. Tick marks belong to each half's
// own scale and need not coincide with the (usually fractional) midpoint.
function centeredAxes(base, archiveValues, anchor, unit, tokens, projection, splitPercent) {
  const radius = values => Math.max(1, ...values.filter(Number.isFinite).map(y => Math.abs(y - anchor))) * 1.06;
  const history = radius(archiveValues);
  const recent = radius([...base.series.flatMap(series => series.data.map(([, y]) => y)), projection?.value]);
  if (recent >= history) return null;
  return [recent, history].map((extent, i) => {
    const quantum = i === 0 ? 1 : 5;
    const half = Math.max(extent, quantum * 2);
    const step = Math.max(1, Math.round(half / (3 * quantum))) * quantum;
    const min = anchor - half;
    const max = anchor + half;
    const ticks = [];
    for (let y = Math.ceil(min / step) * step; y <= max; y += step) ticks.push(y);
    return {
      opposite: i === 0, title: { text: null }, offset: 0,
      left: i === 0 ? splitPercent + '%' : '0%',
      width: (i === 0 ? 100 - splitPercent : splitPercent) + '%',
      min, max, tickPositions: ticks, startOnTick: false, endOnTick: false, allowDecimals: false,
      gridLineWidth: i === 0 ? 0 : 1, gridLineColor: 'var(--health-grid)',
      labels: { x: i === 0 ? 5 : -5, format: '{value} ' + massLabel(unit, { plural: true }),
        style: { color: tokens.textMid, fontSize: '11px' } },
    };
  });
}

// The two end marks bracket the recent range in historical units. Leave
// the interior clear so unrelated ticks never read as one continuous grid.
function drawZoomGuide() {
  const [recent, history] = this.yAxis;
  const seam = recent.left;
  const end = seam + recent.width;
  const width = Math.min(30, recent.width * .12);
  const grid = [];
  const bounds = [];
  for (const value of recent.tickPositions) {
    const y = Math.round(recent.toPixels(value)) + .5;
    grid.push(['M', seam + width, y], ['L', end, y]);
  }
  for (const value of [recent.min, recent.max]) {
    const y = history.toPixels(value);
    bounds.push(['M', seam - 7, y], ['L', seam, y], ['L', seam + width, recent.toPixels(value)]);
  }
  if (!this.zoomGuide) {
    const group = this.renderer.g('weight-zoom').attr({ zIndex: 1, 'aria-hidden': true })
      .css({ pointerEvents: 'none' }).add();
    this.zoomGuide = {
      grid: this.renderer.path().attr({ stroke: 'var(--health-grid)', 'stroke-width': 1 }).add(group),
      bounds: this.renderer.path().attr({ 'stroke-width': 1.5, opacity: .8 }).add(group),
    };
  }
  this.zoomGuide.grid.attr({ d: grid });
  this.zoomGuide.bounds.attr({ d: bounds, stroke: this.series[0].color });
}

const tooltipDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const asDate = iso => new Date(iso + 'T12:00:00');

function weightTooltip(point, rows, split, suffix) {
  const period = point.custom;
  const index = Math.floor(point.x - split);
  const day = rows[index];
  const value = '<b>' + point.y.toFixed(1) + ' ' + suffix + '</b>';
  if (period?.projected) return tooltipDate.format(asDate(period.projected)) + '<br/>Projected  ' + value;
  if (period) {
    const dates = tooltipDate.formatRange(asDate(period.from), asDate(period.to));
    if (period.days === 1) return dates + '<br/>Weigh-in  ' + value;
    return dates + '<br/>Mean  ' + value + ' · ' + period.days + ' days' +
      '<br/>Range  ' + period.low.toFixed(1) + '–' + period.high.toFixed(1) + ' ' + suffix;
  }
  if (!day) return false;
  const date = tooltipDate.format(asDate(day.date));
  if (point.series.name === 'Measured') return date + '<br/>Weigh-in  ' + value;
  const prior = rows[index - 1];
  const change = Number.isFinite(prior?.avg) && addCalendarDays(prior.date, 1) === day.date
    ? Number((point.y - prior.avg).toFixed(1)) : null;
  const direction = change ? (change > 0 ? '↑ ' : '↓ ') + Math.abs(change).toFixed(1) + ' ' + suffix : 'Steady';
  return date + '<br/>Trend  ' + value + (change == null ? '' : '<br/>' + direction + ' vs prior day');
}

export function weightHistoryOptions(rows, archive, unit, tokens, projection = null, zoomRecent = false) {
  const { xAxis, split, step, dayX, tickPositions } = historyScale(rows, archive, tokens, projection?.date);
  const ranges = [];
  const means = [];
  const area = [];
  const bridges = [];
  // Mark both ends together so the measured fill ends at the mean
  // where a bridge starts, or at the period edge for a longer gap.
  const joined = new Set();
  let previous = -1;
  archive.forEach((period, i) => {
    if (!period.days) return;
    if (previous >= 0 && i > previous + 1 &&
        Date.parse(period.from) - Date.parse(archive[previous + 1].from) <= 90 * 86400000) {
      joined.add(previous + 1);
      joined.add(i);
    }
    previous = i;
  });
  const scale = [];
  archive.forEach((period, i) => {
    const x = (i + .5) * step;
    if (!period.days) {
      area.push([x, null]);
      return;
    }
    // Join short gaps only between observed means. Keep interpolated values
    // out of the observation series, tooltips, trend and projection.
    const mean = fromPounds(period.mean, unit);
    if (!archive[i - 1]?.days) {
      if (joined.has(i)) {
        const last = means.at(-1);
        bridges.push([[last.x, last.y], [x, mean]]);
      } else {
        area.push([i * step, mean]);
      }
    }
    area.push([x, mean]);
    if (!archive[i + 1]?.days && !joined.has(i + 1)) area.push([(i + 1) * step, mean]);
    const low = fromPounds(period.low, unit);
    const high = fromPounds(period.high, unit);
    scale.push(low, high);
    if (high > low) ranges.push([x, low], [x, high], [x, null]);
    means.push({ x, y: mean, custom: { ...period, low, high } });
  });
  const base = buildWeightChartOptions({ entries: rows, tokens, unit, windowDays: 90, scale: projection ? [...scale, projection.value] : scale });
  if (!base) return null;
  const anchor = rows[0].avg;
  const axes = zoomRecent && archive.at(-1)?.days && Number.isFinite(anchor)
    ? centeredAxes(base, scale, anchor, unit, tokens, projection, 100 * split / xAxis.max) : null;
  if (axes) {
    // Only the fill meets the adjusted line. The last historical dot stays
    // at its measured mean, with no invented weigh-in at the boundary.
    area.at(-1)[1] = anchor;
    xAxis.plotLines = xAxis.plotLines.filter(line => line.value !== split);
    const dailyBand = xAxis.plotBands.find(band => band.from === split);
    const magnification = (axes[1].max - anchor) / (axes[0].max - anchor);
    if (dailyBand) dailyBand.label.text = 'Last 90 days · ' + Number(magnification.toFixed(1)) + '× scale';
  }
  const recent = base.series.map(series => ({
    ...series, data: series.data.map(([time, y]) => [dayX(time), y]),
  }));
  if (axes) recent[0].data[0][0] = split;
  const suffix = massLabel(unit);
  const older = split ? [
    { type: 'line', name: 'Daily low to high', color: tokens.textMid, lineWidth: 1,
      enableMouseTracking: false, data: ranges, zIndex: 2 },
    { type: 'scatter', name: 'Period mean', data: means, color: tokens.accent,
      marker: { radius: 2.1, symbol: 'circle' }, zIndex: 3 },
    { type: 'areaspline', name: 'Historical mean fill', data: area, color: tokens.accent,
      fillOpacity: base.plotOptions.areaspline.fillOpacity, lineWidth: 1.25, marker: { enabled: false },
      enableMouseTracking: false, connectNulls: false, zIndex: 1 },
    ...bridges.map(data => ({
      type: 'area', name: 'Interpolated gap', data, color: tokens.accent, fillOpacity: .14,
      lineWidth: 1.5, dashStyle: 'ShortDash', marker: { enabled: false }, enableMouseTracking: false, zIndex: 1,
    })),
  ] : [];
  if (axes) older.forEach(series => { series.yAxis = 1; });
  const forecast = projection ? [{
    type: 'line', name: '30-day projection', color: tokens.accent, dashStyle: 'ShortDash', zIndex: 5,
    data: [[split + 89.5, rows.at(-1).avg], {
      x: split + 119.5, y: projection.value, custom: { projected: projection.date },
      marker: { enabled: true, radius: 3, symbol: 'circle', fillColor: tokens.surface, lineWidth: 2, lineColor: tokens.accent },
    }],
  }] : [];
  const span = base.yAxis.max - base.yAxis.min;
  const interval = count => [1, 2, 5, 10, 20, 25, 50, 100].find(n => n * count >= span) ?? Math.ceil(span / count);
  return {
    ...base,
    chart: axes ? { ...base.chart, events: { render: drawZoomGuide } } : base.chart,
    yAxis: axes ?? { ...base.yAxis, allowDecimals: false, tickInterval: interval(6) },
    series: [...recent, ...older, ...forecast],
    tooltip: { ...base.tooltip, shared: false, useHTML: false, formatter() {
      return weightTooltip(this.point ?? this, rows, split, suffix);
    } },
    xAxis,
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
