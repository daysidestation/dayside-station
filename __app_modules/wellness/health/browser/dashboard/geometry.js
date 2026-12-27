import { resolveRows as resolve } from '@/lib/ui/dashboard/geometry.js'
import { tileTypes, canSwap } from '../../portable/contracts/health/dashboard.mjs'

export function resolveRows(tab, width) {
  return resolve(tab, width, { catalog: tileTypes, canSwap })
}
