import { forwardRef, useEffect, useMemo, useRef } from 'react'
import Highcharts from 'highcharts'
import HighchartsReact from 'highcharts-react-official'
import { useChartThemeTokens } from '../../theme/useChartThemeTokens.js'

const initialized = new WeakMap()
const containerProps = { style: { width: '100%', height: '100%' } }

function initializeModules(library, modules) {
  if (!initialized.has(library)) initialized.set(library, new Set())
  const loaded = initialized.get(library)
  for (const init of modules) {
    if (loaded.has(init)) continue
    init(library)
    loaded.add(init)
  }
}

function chartOptions(options, tokens) {
  const { textMid, textHigh, border, surface } = tokens || {}
  const axis = {
    ...(textMid && { labels: { style: { color: textMid } }, title: { style: { color: textMid } } }),
    ...(border && { lineColor: border, tickColor: border, gridLineColor: border, minorGridLineColor: border }),
  }
  const themedAxis = value => Array.isArray(value)
    ? value.map(item => Highcharts.merge(axis, item))
    : Highcharts.merge(axis, value)

  // Highcharts.merge retains arrays by reference. Keep data owned by the caller.
  return Highcharts.merge({
    chart: {
      backgroundColor: 'transparent',
      style: { fontFamily: 'inherit' },
      allowMutatingData: false,
      // Keep Highcharts' window resize fallback only when the host cannot observe size.
      reflow: typeof ResizeObserver === 'undefined',
    },
    accessibility: { enabled: false },
    ...(textHigh && {
      title: { style: { color: textHigh } },
      legend: { itemStyle: { color: textHigh } },
    }),
    tooltip: {
      ...(surface && { backgroundColor: surface }),
      ...(border && { borderColor: border }),
      ...(textHigh && { style: { color: textHigh } }),
    },
  }, options, {
    xAxis: themedAxis(options.xAxis),
    yAxis: themedAxis(options.yAxis),
  })
}

export const ThemedHighchart = forwardRef(function ThemedHighchart(
  { options, label, onReady, modules = [], className, style }, ref
) {
  const hostRef = useRef(null)
  const chartRef = useRef(null)
  const tokens = useChartThemeTokens(hostRef)
  initializeModules(Highcharts, modules)
  const themed = useMemo(() => chartOptions(options, tokens), [options, tokens])

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width > 0 && contentRect.height > 0) chartRef.current?.reflow()
    })
    observer.observe(hostRef.current)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={hostRef} role="group" aria-label={label} className={className} style={style}>
      <HighchartsReact
        ref={ref}
        highcharts={Highcharts}
        options={themed}
        containerProps={containerProps}
        callback={chart => {
          chartRef.current = chart
          onReady?.(chart)
        }}
      />
    </div>
  )
})
