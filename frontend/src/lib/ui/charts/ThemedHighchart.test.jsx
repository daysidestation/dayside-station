import { createRef } from 'react'
import { render, screen } from '@testing-library/react'
import Highcharts from 'highcharts'
import { afterEach, expect, it, vi } from 'vitest'
import { ThemedHighchart } from './ThemedHighchart.jsx'
import { FinanceChart } from '../../../../../__app_modules/money/finance/browser/widgets/FinanceChart.jsx'
import { DrawerTreeMapChart, SpendingPieDrilldownChart } from '../../../../../__app_modules/money/finance/browser/drawer.jsx'

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: async () => ({ budget: 100, spent: 60, balance: 40 }) }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('reflows once visible and cleans up observers', () => {
  const observers = new Map()
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { this.resize = (width, height) => callback([{ contentRect: { width, height } }]) }
    observe(host) { observers.set(host, this) }
    disconnect = vi.fn()
    unobserve() {}
  })
  const input = { series: [{ data: [{ y: 10, color: 'orange' }] }] }
  const originalSeries = structuredClone(input.series)
  const ref = createRef()
  const ready = vi.fn()
  const { unmount } = render(<ThemedHighchart ref={ref} label="Spending" options={input} onReady={ready} />)
  const host = screen.getByRole('group', { name: 'Spending' })
  const chart = ref.current.chart
  expect(ready).toHaveBeenCalledWith(chart)
  vi.spyOn(chart, 'reflow')
  const observer = observers.get(host)
  observer.resize(0, 200)
  observer.resize(350, 0)
  expect(chart.reflow).not.toHaveBeenCalled()
  observer.resize(350, 200)
  expect(chart.reflow).toHaveBeenCalled()
  expect(host.getAttribute('aria-label')).toBe('Spending')
  expect(input.series).toEqual(originalSeries)
  unmount()
  expect(observer.disconnect).toHaveBeenCalled()
})

it('keeps themes local, preserves point colors and initializes a shared module once', () => {
  const init = vi.fn()
  const input = { series: [{ data: [{ y: 10, color: 'orange' }] }] }
  const defaults = Highcharts.getOptions().tooltip.backgroundColor
  for (const color of ['black', 'white']) {
    const ref = createRef()
    render(<ThemedHighchart ref={ref} label={color} modules={[init]} options={input}
      style={{ '--ds-text-mid': color }} />)
    expect(ref.current.chart.xAxis[0].options.labels.style.color).toBe(color)
    expect(ref.current.chart.series[0].points[0].color).toBe('orange')
  }
  expect(init).toHaveBeenCalledOnce()
  expect(Highcharts.getOptions().tooltip.backgroundColor).toBe(defaults)
})

it('keeps the embedded widget at its own height', async () => {
  render(<FinanceChart />)
  const host = await screen.findByRole('group', { name: 'Day-to-day spending' })
  expect(host.querySelector('svg')).toHaveAttribute('height', '240')
  expect(screen.getByText('$60')).toBeVisible()
})

it('keeps treemap and drill-down currency and transaction callbacks', () => {
  // Happy DOM exposes a plain string instead of the SVGAnimatedString Highcharts reads.
  vi.spyOn(window.SVGElement.prototype, 'className', 'get').mockImplementation(function () {
    return { baseVal: this.getAttribute('class') || '' }
  })
  const transactions = [{ tagNames: ['Books'], description: 'Shop', amount: 25 }]
  const setTransactionFilter = vi.fn()
  render(<>
    <DrawerTreeMapChart {...{ transactions, setTransactionFilter }} />
    <SpendingPieDrilldownChart {...{ transactions, setTransactionFilter }} />
  </>)
  const optionsFor = name => {
    const host = screen.getByRole('group', { name })
    return Highcharts.charts.find(chart => chart && host.contains(chart.renderTo)).options
  }
  const tree = optionsFor('Spending by transaction')
  expect(tree.tooltip.pointFormatter.call({ name: 'Shop', value: 25 })).toContain('$25')
  tree.plotOptions.series.events.click({ point: { id: 'Books', node: { level: 1 } } })
  expect(setTransactionFilter).toHaveBeenCalledWith({ tags: ['Books'] })
  const drill = optionsFor('Spending by category')
  const point = drill.series[0].data[0]
  expect(Highcharts.format(drill.tooltip.pointFormat, { point })).toContain('$25')
  for (const series of drill.series) {
    drill.plotOptions.series.point.events.click.call({ ...series.data[0], index: 0 })
    expect(setTransactionFilter).toHaveBeenLastCalledWith('Books')
  }
})
