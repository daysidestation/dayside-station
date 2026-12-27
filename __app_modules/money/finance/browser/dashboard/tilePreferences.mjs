import moment from 'moment'

export function resolveMonth(choice, keys, todayISO) {
  const current = todayISO.slice(0, 7)
  const available = keys.filter(key => key <= current).sort()
  const target = choice === 'previous'
    ? moment(todayISO).subtract(1, 'month').format('YYYY-MM')
    : current
  const preferred = choice === 'previous' || choice === 'current'
    ? available.find(key => key === target)
    : available.findLast(key => key.endsWith('-' + choice))
  return preferred ?? available.at(-1) ?? [...keys].sort()[0] ?? null
}

export function resolvePlan(planId, plans) {
  return plans?.find(plan => plan.info.id === planId)?.info.id ?? plans?.[0]?.info.id ?? null
}
