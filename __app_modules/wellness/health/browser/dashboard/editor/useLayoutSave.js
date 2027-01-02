import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DaysideAPI } from '@/lib/api.mjs'
import { beginIndependentApiRead, patchApiResource, peekApiResource } from '@/lib/hooks/useApiResource.js'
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
  // A switch back to the same name starts a different editing session.
  const session = useMemo(() => ({ owner }), [owner])
  const currentSession = useRef(null)
  const [state, setState] = useState({})
  useLayoutEffect(() => {
    currentSession.current = session
    setState({})
    return () => { currentSession.current = null }
  }, [session])

  const current = () => owner && active() && currentSession.current === session
  const confirmed = () => current() && context()?.userId === owner
  // A refused GET evicts context. Only a fresh read can restore proof for a write.
  const matchesCache = () => context() === undefined || context()?.userId === owner

  async function refresh() {
    if (!current() || !matchesCache()) throw conflict()
    // Validate before publishing. An ordinary cached GET publishes before it resolves.
    const read = beginIndependentApiRead(HEALTH_CONTEXT_PATH)
    try {
      const next = await DaysideAPI(HEALTH_CONTEXT_PATH)
      if (next?.ok === false) throw Object.assign(new Error('Reload failed'), { status: next.status, body: next })
      if (next?.userId !== owner) throw Object.assign(conflict(), { code: 'access_denied' })
      if (!read.current() || !current() || !matchesCache() || !canEditLayout(next.dashboard)) throw conflict()
      patchApiResource(HEALTH_CONTEXT_PATH, () => next, { create: true })
      return next.dashboard
    } catch (error) {
      // Leaving Settings cannot cancel a current refusal for the same account.
      if (active() && matchesCache()) read.fail(error)
      throw error
    } finally {
      read.release()
    }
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
      if (currentSession.current === session) setState({})
      return next
    } catch (error) {
      // A failed read leaves the original conflict unresolved. Retrying must
      // read again, never submit the stale draft as another PUT.
      if (currentSession.current === session) {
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
