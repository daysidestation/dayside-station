// Highcharts passes plot coordinates but expects a chart-relative position,
// even for an outside tooltip. Prefer the space above the actual pointer.
export function positionHistoryTip(width, height, point) {
  const { container, plotLeft, plotTop } = this.chart;
  const { left, top } = container.getBoundingClientRect();
  const viewport = container.ownerDocument.documentElement;
  const x = left + plotLeft + point.plotX;
  const y = top + plotTop + point.plotY;
  const clamp = (value, limit) => Math.max(8, Math.min(value, limit - 8));
  const centered = clamp(x - width / 2, viewport.clientWidth - width);
  if (y >= height + 28) return { x: centered - left, y: y - height - 20 - top };
  const side = x + width + 28 <= viewport.clientWidth ? x + 20 : x - width - 20;
  if (side >= 8) return { x: side - left, y: clamp(y - height / 2, viewport.clientHeight - height) - top };
  return { x: centered - left, y: y + 32 - top };
}
