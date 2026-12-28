import { useCallback, useEffect, useRef, useState } from 'react'
import { DaysideAPI } from '@/lib/api.mjs'

// Budgets and mortgage are a single snapshot. Ignore superseded loads,
// including the second leg of a refresh if the session changed mid-POST.
export function useFinanceData(scope) {
  const sequence = useRef(0)
  const [snapshot, setSnapshot] = useState({})
  const request = useCallback(async source => {
    const id = ++sequence.current
    setSnapshot(old => ({ scope, data: old.scope === scope ? old.data : null, refreshing: source === 'refresh' }))
    let step = source
    try {
      if (source === 'refresh') {
        await DaysideAPI('api/v1/finance/refresh', {}, 'POST')
        if (sequence.current !== id) return
        step = 'load'
      }
      const { budgets, mortgage } = await DaysideAPI('api/v1/finance/data')
      if (sequence.current === id) setSnapshot({ scope, data: { budgets, mortgage } })
    } catch (error) {
      if (sequence.current !== id) return
      const denied = step === 'load' && [401, 403].includes(error?.status)
      setSnapshot(old => ({ scope, data: denied ? null : old.data, error: { source: step, error } }))
    }
  }, [scope])
  const load = useCallback(() => request('load'), [request])
  const refresh = useCallback(() => request('refresh'), [request])
  useEffect(() => {
    load()
    return () => { sequence.current++ }
  }, [load])
  const { data = null, error = null, refreshing = false } = snapshot.scope === scope ? snapshot : {}
  return { data, error, refreshing, load, refresh, retry: error?.source === 'refresh' ? refresh : load }
}
