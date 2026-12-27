import { useLayoutEffect, useRef } from 'react';

// Only update the plot line on selection. Rebuilding the chart options
// resets the hover state and needlessly updates every historical point.
export function useDiaryCursor(options, rows, archive, selected, highlight = false) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const axis = ref.current?.chart.xAxis[0];
    if (!axis || !options || !selected) return;
    const days = rows.findIndex(row => row.date === selected);
    const period = archive.findIndex(row => row.from <= selected && selected <= row.to);
    const x = days >= 0 ? options.xAxis.dailyStart + days + .5
      : period >= 0 ? (period + .5) * options.xAxis.periodWidth : null;
    if (x == null) return;
    const id = 'diary-selection';
    axis.addPlotLine({ id, className: 'health-diary-cursor', value: x, zIndex: 6,
      width: highlight ? 4 : 2, color: highlight ? 'var(--ds-accent)' : 'var(--health-figure)',
      dashStyle: highlight ? 'Solid' : 'ShortDot' });
    return () => axis.removePlotLine(id);
  }, [options, rows, archive, selected, highlight]);
  return ref;
}
