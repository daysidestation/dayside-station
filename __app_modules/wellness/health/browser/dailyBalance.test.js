import { expect, it } from 'vitest'
import { dailyBalance, balanceSummary } from './dailyBalance.js'

it('counts exercise once and distinguishes open from final', () => {
  const d = {date:'2026-12-21', range:{floor:1200,top:1600}, maintenance:2000,
    exercise:300, food:1450, complete:true, zone:'in-range', loggingStatus:'logged'}
  const read = patch => dailyBalance({...d,...patch}, '2026-12-26')
  expect(read({})).toMatchObject({goalLeft:450,toEven:850,signed:-850,tone:'green'})
  expect(read({date:'2026-12-26'})).toMatchObject({state:'open',signed:null})
  expect(read({range:{floor:1200,top:2400},food:2300})).toMatchObject({goalLeft:0,toEven:0,signed:0,tone:'neutral'})
  expect(read({maintenance:null}).signed).toBeNull()
  expect(read({error:'NO_WEIGHT_DATA'}).state).toBe('gap')
  // Unknown exercise is not zero burned: no goal position and no balance (J14-A).
  expect(read({exercise:undefined})).toMatchObject({state:'gap',goalLeft:null,toEven:null,signed:null})
  expect(read({exercise:0})).toMatchObject({goalLeft:150,toEven:550,signed:-550})
  const low = {food:0,complete:false,zone:'incomplete',loggingStatus:'unlogged'}
  expect(read(low)).toMatchObject({state:'incomplete',signed:null})
  expect(read({...low,complete:true,declared:'fasting'})).toMatchObject({state:'fasting',signed:-2300})
  expect(read({food:900,fastedMeals:['lunch'],zone:'declared'})).toMatchObject({state:'confirmed',signed:-1400})
  expect(balanceSummary([read({}),read({food:2450,zone:'past-even'}),read(low)])).toEqual({count:2,mean:-350})
  expect(balanceSummary([])).toEqual({count:0,mean:null})
})

const today = '2026-12-26'
const read = patch => dailyBalance({
  date: '2026-12-25', range: { floor: 1200, top: 1600 },
  maintenance: 2000, food: 1800, exercise: 0, complete: true, zone: 'over', ...patch,
}, today)

it('keeps today open even after skipping a meal until the day is closed', () => {
  expect(read({ date: today, fastedMeals: ['lunch'] })).toMatchObject({ state: 'open', signed: null, tone: 'neutral' })
  expect(read({ date: today, declared: 'done' })).toMatchObject({ state: 'final', signed: -200, tone: 'yellow' })
  expect(read({ date: today, food: 0, declared: 'fasting' })).toMatchObject({ state: 'fasting', signed: -2000, tone: 'blue' })
})

it('distinguishes missing data from incomplete logs and future days', () => {
  expect(read({ maintenance: null })).toMatchObject({ goalLeft: -200, toEven: null, signed: null, tone: 'neutral' })
  expect(read({ food: null })).toMatchObject({ state: 'gap', goalLeft: null, toEven: null, signed: null })
  expect(read({ date: '2027-01-01' })).toMatchObject({ state: 'future', signed: null, tone: 'neutral' })
  expect(read({ food: 750, complete: false })).toMatchObject({ state: 'incomplete', signed: null, tone: 'blue' })
})

it('marks a confirmed day red when a surplus still falls below the floor', () => {
  expect(read({ range: { floor: 2200, top: 2400 }, food: 2100, declared: 'done' }))
    .toMatchObject({ signed: 100, state: 'confirmed', tone: 'red' })
})

it('averages reliable outcomes including fasts, zero and surplus', () => {
  const surplus = read({ food: 2101, zone: 'past-even' })
  expect(surplus).toMatchObject({ signed: 101, tone: 'red' })
  expect(balanceSummary([
    surplus, read({ food: 2000 }), read({ declared: 'fasting', food: 0 }), { signed: NaN },
  ])).toEqual({ count: 3, mean: -633 })
})
