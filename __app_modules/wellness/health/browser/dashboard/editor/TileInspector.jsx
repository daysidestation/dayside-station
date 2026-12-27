import { Checkbox, NativeSelect } from '@mantine/core'
import { tileTypes } from '../../../portable/contracts/health/dashboard.mjs'
import { MEDICAL_METRICS } from '../../../portable/contracts/health/medicalMetrics.mjs'

const metrics = Object.entries(MEDICAL_METRICS).map(([value, { label }]) => ({ value, label }))

function toggle(values, id) {
  return values.includes(id) ? values.filter(value => value !== id) : [...values, id]
}

export function TileOptions({ tile, configure }) {
  const options = { ...tileTypes[tile.type].defaults, ...tile }
  return <>
    {tile.type === 'medicalTrend' && <>
      <NativeSelect label="Metric" value={tile.metric} data={metrics} onChange={event => {
        const metric = event.currentTarget.value
        configure({ metric, unit: MEDICAL_METRICS[metric].units[0] })
      }} />
      <NativeSelect label="Unit" value={tile.unit} data={MEDICAL_METRICS[tile.metric].units}
        onChange={event => configure({ unit: event.currentTarget.value })} />
    </>}
    {tile.type === 'medicalReadings' && <details>
      <summary>Filter readings</summary>
      <small>Leave all unchecked to show every reading.</small>
      {metrics.map(({ value, label }) => <Checkbox key={value} label={label}
        checked={tile.metrics?.includes(value) ?? false} onChange={() => {
          const next = toggle(tile.metrics ?? [], value)
          configure({ metrics: next.length ? next : null })
        }} />)}
    </details>}
    {options.days && <NativeSelect label="Period" value={options.days}
      data={(tile.type === 'deficit' ? [7, 14, 30] : [7, 30, 90, 365])
        .map(days => ({ label: days + ' days', value: String(days) }))}
      onChange={event => configure({ days: Number(event.currentTarget.value) })} />}
    {options.details && tileTypes.week.defaults.details.map(key =>
      <Checkbox key={key} label={key === 'protein' ? 'Protein' : 'Exercise minutes'}
        checked={options.details.includes(key)} onChange={() => configure({ details: toggle(options.details, key) })} />)}
    {options.columns && <NativeSelect label="Columns" value={options.columns} data={['1', '2']}
      onChange={event => configure({ columns: Number(event.currentTarget.value) })} />}
    {tile.type === 'mealLog' && <Checkbox label="Hide empty meals" checked={options.hideEmpty}
      onChange={event => configure({ hideEmpty: event.currentTarget.checked })} />}
    {options.history && <NativeSelect label="History" value={options.history}
      data={[{ label: 'All history', value: 'all' }, { label: 'Last ' + options.recentDays + ' days', value: 'recent' }]}
      onChange={event => configure({ history: event.currentTarget.value })} />}
    {tile.type === 'weight' && <Checkbox label="30-day projection" checked={options.projectionDays === 30}
      onChange={event => configure({ projectionDays: event.currentTarget.checked ? 30 : 0 })} />}
  </>
}
