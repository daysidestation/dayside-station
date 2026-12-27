import { createContext, useContext } from 'react'
import { NativeSelect } from '@mantine/core'
import { LayoutEditor } from '@/lib/ui/dashboard/editor/LayoutEditor.jsx'
import { canSwap, tileTypes, validateDashboard } from '../../portable/contracts/finance/dashboard.mjs'
import { defaultLayout } from './defaultLayout.js'

const months = [
  { value: 'current', label: 'Current month' },
  { value: 'previous', label: 'Previous month' },
  ...Array.from({ length: 12 }, (_, index) => ({
    value: String(index + 1).padStart(2, '0'),
    label: new Date(2000, index, 1).toLocaleString('en-US', { month: 'long' }),
  })),
]

const PaymentPlans = createContext([])

function TileOptions({ tile, configure }) {
  const plans = useContext(PaymentPlans)
  if (tile.type === 'dayToDay') return <NativeSelect label="Starting month" data={months} value={tile.month}
    onChange={event => configure({ month: event.currentTarget.value })} />
  if (tile.type !== 'mortgage') return null
  const choices = [{ value: '', label: 'Automatic' }]
  for (const plan of plans ?? []) {
    const { id, title } = plan.info ?? plan
    if (id) choices.push({ value: id, label: title || id })
  }
  if (tile.planId && !choices.some(choice => choice.value === tile.planId)) {
    choices.push({ value: tile.planId, label: tile.planId + ' (unavailable, using Automatic)' })
  }
  return <NativeSelect label="Payment plan" data={choices} value={tile.planId ?? ''}
    onChange={event => configure({ planId: event.currentTarget.value || null })} />
}

const adapter = {
  namespace: 'finance', catalog: tileTypes, canSwap, validateDashboard, defaultLayout,
  tabDefaults: { fit: false }, manualSave: true, uniquePerTab: true, independentRows: true,
  initialType: 'cashFlow', galleryTile: type => ({ type }),
  tileLabel: tile => tileTypes[tile.type].label,
  summary: tile => tile.collapsed ? 'Collapsed' : tile.month ?? tile.planId,
  configure: (tile, options) => ({ ...tile, ...options }),
  TileOptions,
}

export function FinanceLayoutEditor({ plans, ...props }) {
  return <PaymentPlans.Provider value={plans}>
    <LayoutEditor {...props} adapter={adapter} />
  </PaymentPlans.Provider>
}
