import { useCallback, useEffect, useRef, useState } from 'react'
import { DaysideAPI } from '@/lib/api.mjs'
import { validateDashboard } from '../../../../../shared/contracts/studyDashboard.mjs'

const endpoint = '/api/v1/content/study/dashboard-layout'

function checked(server, { owner, household }) {
  if (!server?.owner || !server.household || !server.revision ||
      (owner && owner !== server.owner) || (household && household !== server.household) ||
      !['default', 'invalid', 'custom'].includes(server.status)) {
    throw new Error('Could not verify the Study layout.')
  }
  if (server.status !== 'custom') return { ...server, layout: null }
  const result = validateDashboard(server.layout)
  return result.ok ? { ...server, layout: result.layout } : { ...server, layout: null, status: 'invalid' }
}

export function useStudyLayout(scope) {
  const [state, setState] = useState({})
  const sequence = useRef(0)
  const request = useCallback(async body => {
    const id = ++sequence.current
    try {
      const response = body ? await DaysideAPI(endpoint, body, 'PUT') : await DaysideAPI(endpoint)
      if (sequence.current !== id) throw new Error('Layout request superseded.')
      const server = checked(response, scope)
      setState({ scope, server })
      return server
    } catch (error) {
      // Failed saves and conflict reloads must leave the current editor mounted.
      if (sequence.current === id && !body) {
        setState(old => ({ scope, server: old.scope === scope ? old.server : null, error }))
      }
      throw error
    }
  }, [scope])
  const reload = useCallback(() => request(), [request])
  const save = useCallback(draft => request({
    revision: draft.baseRevision,
    ...((draft.reset || draft.present?.reset) ? { useDefault: true } : { layout: draft.present.layout }),
  }), [request])
  useEffect(() => {
    reload().catch(() => {}) // initial failure is exposed through state
    return () => { sequence.current++ }
  }, [reload])
  const { server, error } = state.scope === scope ? state : {}
  return { server, error, reload, save }
}
