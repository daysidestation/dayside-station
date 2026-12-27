import { at, monthBoundaries } from '../progress/weightChart.js';

const names = { projection: 'Projection', year: 'Years', quarter: 'Quarters', month: 'Months', week: 'Weeks' };
const monthDay = iso => new Date(at(iso)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function historyScale(rows, archive, tokens, projectedDate, gap = 0) {
  const split = archive.length ? 90 + gap : 0;
  const step = split ? (split - gap) / archive.length : 0;
  const bands = [];
  archive.forEach((period, i) => {
    const last = bands.at(-1);
    if (last?.unit === period.unit) last.to = (i + 1) * step;
    else bands.push({ unit: period.unit, from: i * step, to: (i + 1) * step });
  });
  const first = at(rows[0].date);
  const dayX = timestamp => split + .5 + (timestamp - first) / 86400000;
  const tickMap = new Map();
  for (const band of bands) {
    const index = Math.round(band.from / step);
    const date = archive[index].from;
    if (!index || (band.from >= 10 && band.to - band.from >= 11)) tickMap.set((index + .5) * step, date.slice(0, 4));
    if (band.to - band.from > 20) {
      const mid = Math.floor((band.from + band.to) / (2 * step));
      const key = archive[mid].from;
      tickMap.set((mid + .5) * step, band.unit === 'week' ? monthDay(key) : key.slice(0, 4));
    }
  }
  for (const i of [0, 21, 42, 63, 84]) tickMap.set(split + i + .5, monthDay(rows[i].date));
  if (projectedDate) tickMap.set(split + 119.5, monthDay(projectedDate));
  const tickPositions = [...tickMap.keys()];
  const muted = { color: tokens.textMid, fontSize: '11px' };
  return {
    dayX, split, step, tickPositions,
    xAxis: {
      dailyStart: split, periodWidth: step,
      type: 'linear', min: 0, max: split + (projectedDate ? 120 : 90), startOnTick: false, endOnTick: false,
      tickPositions, tickLength: 0, lineWidth: gap ? 0 : 1, lineColor: tokens.textMid, crosshair: { color: tokens.textMid },
      labels: { formatter() { return tickMap.get(this.value); }, rotation: 0, style: muted },
      gridLineWidth: 1, gridLineColor: 'var(--health-rule)',
      plotLines: [
        ...monthBoundaries(rows, tokens.border).map(({ value }) => ({ value: dayX(value), color: tokens.border, width: 1 })),
        ...(projectedDate ? [{ value: split + 89.5, color: tokens.textMid, width: 1, dashStyle: 'Dash' }] : []),
        ...bands.filter(band => !gap || band !== bands.at(-1)).map(({ to }) => ({ value: to, color: to === split ? tokens.accent : tokens.border, width: to === split ? 2 : 1, zIndex: 4 })),
      ],
      plotBands: split || projectedDate ? [...bands.filter(b => b.to - b.from >= 12), { from: split, to: split + 90, unit: 'day' },
        ...(projectedDate ? [{ from: split + 90, to: split + 120, unit: 'projection' }] : [])].map(({ from, to, unit: band }) => ({
        from, to, color: 'transparent', label: { text: names[band] ?? 'Last 90 days', y: -5, style: muted },
      })) : [],
    },
  };
}
