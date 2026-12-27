import { parse } from 'yaml'
import { validateDashboard } from '../../portable/contracts/health/dashboard.mjs'
import source from './default.yml?raw'

const result = validateDashboard(parse(source))
if (!result.ok) throw new Error('Invalid bundled Health dashboard')
export const defaultLayout = result.layout
