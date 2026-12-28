import { startDraft as start, preview as check } from '@/lib/ui/dashboard/editor/draft.js'
import { healthAdapter } from './adapter.js'

export { acknowledge, edit, freshId, rowsFor } from '@/lib/ui/dashboard/editor/draft.js'
export const startDraft = server => start(server, healthAdapter)
export const preview = (layout, command) => check(layout, command, healthAdapter)
