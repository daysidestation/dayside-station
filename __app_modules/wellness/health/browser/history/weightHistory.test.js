import { it, expect } from 'vitest';
import { projectWeight, weightHistoryOptions } from './weightHistory.js';
import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js';

const rows = Array.from({ length: 90 }, (_, i) => ({
  date: addCalendarDays('2026-09-28', i), measurement: i % 2 ? 170 : null, avg: 171,
}));
const archive = [
  { unit: 'year', days: 10, low: 152, high: 180, mean: 165, from: '2004-01-01', to: '2004-12-31' },
  { unit: 'year', days: 0, from: '2005-01-01', to: '2005-12-31' },
  { unit: 'year', days: 1, low: 158, high: 158, mean: 158, from: '2006-01-01', to: '2006-12-31' },
];

it('reserves exactly half for 90 days, keeps gaps and draws a single reading as only a dot', () => {
  const { series, xAxis, yAxis } = weightHistoryOptions(rows, archive, 'lb', {});
  expect(xAxis.max).toBe(180);
  expect(series[0].data).toHaveLength(90);
  expect(series[0].data[0][0]).toBe(90.5);
  expect(series[0].data.at(-1)[0]).toBe(179.5);
  expect(series[3].data).toEqual([[15, 152], [15, 180], [15, null]]);
  expect(series[4].data.map(p => p.x)).toEqual([15, 75]);
  expect(series[5]).toMatchObject({
    type: 'areaspline', connectNulls: false, fillOpacity: 0.22,
    data: [[0, 165], [15, 165], [30, 165], [45, null], [60, 158], [75, 158], [90, 158]],
  });
  expect(yAxis.min).toBeLessThan(152);
  expect(yAxis.max).toBeGreaterThan(180);
});

it('uses the whole plot for short histories and converts archive values once', () => {
  expect(weightHistoryOptions(rows, [], 'lb', {}).xAxis.max).toBe(90);
  const options = weightHistoryOptions(rows, archive, 'kg', {});
  expect(options.series[4].data[0].y).toBeCloseTo(74.84, 2);
});

it('extends the adjusted 30-day change into the next year without changing real readings', () => {
  const falling = rows.map((r, i) => ({ ...r, avg: 180 - i / 10 }));
  const projection = projectWeight(falling);
  expect(projection).toEqual({ date: '2027-01-25', value: 168.1 });
  const options = weightHistoryOptions(falling, archive, 'lb', {}, projection);
  expect(options.xAxis.max).toBe(210);
  expect(options.series.at(-1)).toMatchObject({ dashStyle: 'ShortDash', data: [
    [179.5, 171.1], { x: 209.5, y: 168.1 },
  ] });
  expect(options.series[0].data).toHaveLength(90);
  expect(options.tooltip.formatter.call(options.series.at(-1).data[1])).toContain('Projected');
});

it('includes rising projections in the scale and skips missing or stale trends', () => {
  const rising = rows.map((r, i) => ({ ...r, avg: 60 + i / 10 }));
  const projection = projectWeight(rising);
  const chart = weightHistoryOptions(rising, [], 'kg', {}, projection);
  expect(chart.yAxis.max).toBeGreaterThan(projection.value);
  expect(chart.xAxis.max).toBe(120);
  expect(projectWeight(rows.slice(-30))).toBeNull();
  expect(projectWeight(rows.map((r, i) => i >= 83 ? { ...r, measurement: null } : r))).toBeNull();
  expect(projectWeight(rows.map((r, i) => i === 59 ? { ...r, avg: null } : r))).toBeNull();
});

it('bridges short bounded gaps without adding measurements or filling a trailing gap', () => {
  const periods = [
    { ...archive[0], to: '2023-12-25' },
    { days: 0, from: '2023-12-26' },
    { days: 0, from: '2024-01-01' },
    { days: 0, from: '2024-02-01' },
    { ...archive[2], from: '2024-03-01' },
    { days: 0, from: '2024-04-01' },
  ];
  const { series } = weightHistoryOptions(rows, periods, 'lb', {});
  expect(series[4].data.map(p => p.y)).toEqual([165, 158]);
  expect(series.slice(6)).toMatchObject([{
    fillOpacity: series[5].fillOpacity, data: [[7.5, 165], [67.5, 158]], dashStyle: 'ShortDash', enableMouseTracking: false,
  }]);
  expect(weightHistoryOptions(rows, archive, 'lb', {}).series).toHaveLength(6);
});

it('centers both scales at the same adjusted weight and includes the projection on the right', () => {
  const projection = { date: '2027-01-25', value: 165.4 };
  const { series, yAxis, xAxis } = weightHistoryOptions(rows, archive, 'lb', {}, projection, true);
  const [recent, historical] = yAxis;
  expect(historical.opposite).toBe(false);
  expect(recent.opposite).toBe(true);
  expect(historical.min).toBeLessThan(152);
  expect(recent.min).toBeGreaterThan(historical.min);
  expect(recent.min).toBeLessThan(projection.value);
  expect(series[5].yAxis).toBe(1);
  expect(series[5].data.at(-1)).toEqual([90, 171]);
  expect(series[0].data[0]).toEqual([98, 171]);
  expect(series[4].data.at(-1).y).toBe(158);
  for (const axis of yAxis) expect((171 - axis.min) / (axis.max - axis.min)).toBeCloseTo(.5);
  expect(xAxis.plotBands.some(band => band.label.text.includes('×'))).toBe(false);
});

it('uses a single scale when no reliable join exists or the recent range is wider', () => {
  for (const data of [
    rows.map((row, i) => i === 0 ? { ...row, avg: null } : row),
    rows.map((row, i) => i === 1 ? { ...row, measurement: 205 } : row),
  ]) {
    expect(Array.isArray(weightHistoryOptions(data, archive, 'lb', {}, null, true).yAxis)).toBe(false);
  }
});

it('places round historical and whole recent ticks around the true fractional join', () => {
  const daily = rows.map((r,i) => ({ ...r, avg: i ? 173.6 : 171.9 }))
  const {yAxis, series} = weightHistoryOptions(daily, archive, 'lb', {}, null, true)
  const [recent,older] = yAxis
  for (const axis of yAxis) {
    expect(axis.tickPositions.every(Number.isInteger)).toBe(true)
    expect((axis.min + axis.max) / 2).toBeCloseTo(171.9)
    expect(axis.labels.format).not.toContain('.1f')
  }
  expect(older.tickPositions.every(y => y % 5 === 0)).toBe(true)
  expect(recent.tickPositions.length).toBeGreaterThanOrEqual(4)
  expect(series[5].data.at(-1)[1]).toBe(171.9)
})

it('shows a compact trend tooltip and compares consecutive days only', () => {
  const data = rows.map((r,i) => ({ ...r, avg: [171.9,173.6,173.2,null,172][i] ?? (i===3 ? null : r.avg) }))
  const {tooltip, series} = weightHistoryOptions(data, archive, 'lb', {}, null, true)
  const tip = i => tooltip.formatter.call({series:series[0],x:series[0].data[i][0],y:data[i].avg})
  expect(tip(1)).toContain('Sep 29')
  expect(tip(1)).toContain('Trend')
  expect(tip(1)).toContain('173.6 lb')
  expect(tip(1)).toContain('↑ 1.7')
  expect(tip(2)).toContain('↓ 0.4')
  expect(tip(4)).not.toMatch(/[↑↓]/)
  expect(tip(0)).not.toMatch(/[↑↓]/)
  expect(tooltip.formatter.call(series[4].data[0])).toContain('152.0–180.0 lb')
})

it('bridges the blank scale break with the shared trend and two matching range limits', () => {
  const { chart, yAxis, xAxis, series } = weightHistoryOptions(rows, archive, 'lb', {}, null, true);
  const left = series[5].data.at(-1)[0];
  const right = series[0].data[0][0];
  expect(right).toBeGreaterThan(left);
  expect(xAxis.lineWidth).toBe(0);
  for (const x of [...xAxis.tickPositions, ...xAxis.plotLines.map(line => line.value)]) {
    expect(x <= left || x >= right).toBe(true);
  }
  const [recent, history] = yAxis.map(axis => ({
    ...axis, toPixels: value => 100 * (axis.max - value) / (axis.max - axis.min),
  }));
  const paths = {};
  const zoomGuide = {
    trend: { attr: ({ d }) => { paths.trend = d; } },
    bounds: { attr: ({ d }) => { paths.bounds = d; } },
  };
  for (const width of [800, 500]) {
    const start = width * parseFloat(history.width) / 100;
    const end = width * parseFloat(recent.left) / 100;
    expect(end - start).toBeCloseTo(width * (right - left) / xAxis.max);
    chart.events.render.call({ yAxis: [{ ...recent, left: end }, { ...history, left: 0, width: start }],
      series: [{ color: 'blue' }], zoomGuide });
    expect(paths.bounds).toEqual([
      ['M', start, history.toPixels(recent.min)], ['L', end, 100],
      ['M', start, history.toPixels(recent.max)], ['L', end, 0],
    ]);
    expect(paths.trend).toEqual([['M', start, 50], ['L', end, 50]]);
  }
});

it('keeps the weight readout clear of the pointer and within the viewport', () => {
  const { tooltip } = weightHistoryOptions(rows, archive, 'lb', {});
  expect(tooltip).toMatchObject({ outside: true, followPointer: true, animation: false });
  const place = (x, y, width = 800) => {
    const container = {
      getBoundingClientRect: () => ({ left: 20, top: 25 }),
      ownerDocument: { documentElement: { clientWidth: width, clientHeight: 600 } },
    };
    const pos = tooltip.positioner.call({ chart: { container, plotLeft: 30, plotTop: 15 } },
      200, 100, { plotX: x - 50, plotY: y - 40 });
    return { x: pos.x + 20, y: pos.y + 25 };
  };
  expect(place(400, 200)).toEqual({ x: 300, y: 80 });
  expect(place(780, 200)).toEqual({ x: 592, y: 80 });
  expect(place(100, 50)).toEqual({ x: 120, y: 8 });
  expect(place(730, 50)).toEqual({ x: 510, y: 8 });
  expect(place(160, 50, 320)).toEqual({ x: 60, y: 82 });
});
