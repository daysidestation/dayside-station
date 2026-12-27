import { expect, it } from 'vitest'
import { mealColumns } from './mealVisibility.js'
it('balances retained meals in chronological order', () => {
  const input = { byBucket: new Map([['afternoon', [{ uuid: 'a' }]]]),
    keep: new Set(), hideEmpty: true, columns: 2 }
  expect(mealColumns(input)).toEqual([['afternoon']])
  input.keep = new Set(['morning', 'night'])
  expect(mealColumns(input)).toEqual([['morning','afternoon'],['night']])
  expect(mealColumns({...input, columns: 1})).toEqual([['morning','afternoon','night']])
  expect(mealColumns({...input, hideEmpty: false})).toEqual([['morning','afternoon'],['evening','night']])
  expect(mealColumns({...input, byBucket: new Map(), keep: new Set()})).toEqual([])
})
