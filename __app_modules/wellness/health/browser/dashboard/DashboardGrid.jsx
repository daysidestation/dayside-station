import { DashboardGrid as Grid } from '@/lib/ui/dashboard/DashboardGrid.jsx'
import { tileTypes, canSwap } from '../../portable/contracts/health/dashboard.mjs'
import './dashboard.scss'

export function DashboardGrid(props) {
  return <Grid {...props} namespace="health" catalog={tileTypes} canSwap={canSwap} responsive={false} />
}

export default DashboardGrid
