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

export function weightHistoryOptions(rows, archive, unit, tokens, projection = null) {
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
  const scale = projection ? [projection.value] : [];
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
  const base = buildWeightChartOptions({ entries: rows, tokens, unit, windowDays: 90, scale });
  if (!base) return null;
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
    { type: 'areaspline', name: 'Historical mean fill', data: area, color: tokens.accent,
      fillOpacity: base.plotOptions.areaspline.fillOpacity, lineWidth: 1.25, marker: { enabled: false },
      enableMouseTracking: false, connectNulls: false, zIndex: 1 },
    ...bridges.map(data => ({
      type: 'area', name: 'Interpolated gap', data, color: tokens.accent, fillOpacity: .14,
      lineWidth: 1.5, dashStyle: 'ShortDash', marker: { enabled: false }, enableMouseTracking: false, zIndex: 1,
    })),
  ] : [];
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
    yAxis: { ...base.yAxis, tickInterval: interval(6) },
    series: [...recent, ...older, ...forecast],
    tooltip: { ...base.tooltip, shared: false, useHTML: false, formatter() {
      const point = this.point ?? this;
      const p = point.custom;
      if (p?.projected) return p.projected + '<br/>Projected <b>' + label(point.y) + '</b>';
      if (p) {
        const range = p.days > 1 ? '<br/>Range ' + label(p.low) + ' – ' + label(p.high) : '';
        return p.from + ' – ' + p.to + '<br/>' + (p.days === 1 ? 'Measured ' : 'Mean ') +
          '<b>' + label(point.y) + '</b>' + range + '<br/>' + p.days + (p.days === 1 ? ' weigh-in day' : ' weigh-in days');
      }
      return rows[Math.floor(point.x - split)].date + '<br/>' + point.series.name + ' <b>' + label(point.y) + '</b>';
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
