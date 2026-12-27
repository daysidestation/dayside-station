import { useLayoutEffect, useRef, useState } from 'react'
import { DaysideAPI } from '@/lib/api.mjs'
import { patchApiResource, peekApiResource, readApiResource } from '@/lib/hooks/useApiResource.js'
import { HEALTH_CONTEXT_PATH } from '../../healthCache.js'
import { useHealthSessionGuard } from '../../operations/HealthOperationsProvider.jsx'

// A navigation can unmount Settings before the PUT finishes.
const writes = new Map()
const conflict = () => Object.assign(new Error('Reload the current dashboard.'), { status: 409 })
const context = () => peekApiResource(HEALTH_CONTEXT_PATH)

export function canEditLayout(server) {
  return ['custom', 'default'].includes(server?.status) && !!server.revision
}

export function useLayoutSave(owner, server) {
  const active = useHealthSessionGuard()
  const currentOwner = useRef(null)
  const [state, setState] = useState({})
  useLayoutEffect(() => {
    currentOwner.current = owner
    setState({})
    return () => { currentOwner.current = null }
  }, [owner])

  const confirmed = () => owner && active() && currentOwner.current === owner && context()?.userId === owner

  async function refresh() {
    if (!confirmed()) throw conflict()
    const next = await readApiResource(HEALTH_CONTEXT_PATH, { freshMs: 0, followSuperseding: true })
    if (!confirmed() || next?.userId !== owner || !canEditLayout(next.dashboard)) throw conflict()
    return next.dashboard
  }

  async function write(draft) {
    const expectedRevision = draft.baseRevision
    if (!confirmed() || !canEditLayout(server) || server.revision !== expectedRevision ||
      context().dashboard?.revision !== expectedRevision) throw conflict()
    const layout = draft.present.reset ? null : draft.present.layout
    const next = await DaysideAPI('api/v1/health/dashboard-layout', { expectedRevision, layout }, 'PUT')
    if (!canEditLayout(next)) throw new Error('Missing dashboard acknowledgement.')
    if (!active() || context()?.userId !== owner) throw conflict()
    const applied = patchApiResource(HEALTH_CONTEXT_PATH, cached => {
      if (cached?.userId === owner && cached.dashboard?.revision === expectedRevision) {
        return { ...cached, dashboard: next }
      }
    })
    if (!applied) {
      const latest = await refresh()
      if (latest.revision !== next.revision) throw conflict()
    }
    return next
  }

  async function run(operation) {
    setState({ owner, pending: true })
    try {
      const next = await operation()
      if (currentOwner.current === owner) setState({})
      return next
    } catch (error) {
      // A failed read leaves the original conflict unresolved. Retrying must
      // read again, never submit the stale draft as another PUT.
      if (currentOwner.current === owner) {
        setState({ owner, error: operation === refresh ? Object.assign(conflict(), { reloadFailed: true }) : error })
      }
      throw error
    }
  }

  function save(draft) {
    const pending = writes.get(owner)
    if (pending) return pending.draft === draft ? pending.promise : run(() => { throw conflict() })
    const promise = run(() => write(draft)).finally(() => writes.delete(owner))
    writes.set(owner, { draft, promise })
    return promise
  }

  return { save, reload: () => run(refresh), pending: state.owner === owner && !!state.pending,
    error: state.owner === owner ? state.error ?? null : null }
}
