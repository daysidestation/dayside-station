import { expect, it, vi } from 'vitest'
import { answering } from '../../../__platforms/linux/terminal/lookup.mjs'

const host = 'station.example'
const ask = (lookup, ...args) => new Promise(done => lookup(...args, (...answer) => done(answer)))

it('answers only for the station, in each form Node asks, and leaves the rest to DNS', async () => {
  const plain = vi.fn((_name, options, done) => (done ?? options)(null, 'dns'))
  let address = '192.168.1.10'
  const lookup = answering(host, { find: async () => address }, plain)
  expect(await ask(lookup, host)).toEqual([null, '192.168.1.10', 4])
  expect(await ask(lookup, 'Station.Example', { all: true })).toEqual([null, [{ address: '192.168.1.10', family: 4 }]])
  expect(await ask(lookup, host, 4)).toEqual([null, '192.168.1.10', 4])
  expect(plain).not.toHaveBeenCalled()
  expect(await ask(lookup, 'elsewhere.example', {})).toEqual([null, 'dns'])
  expect(await ask(lookup, host, { family: 6 })).toEqual([null, 'dns'])
  address = null
  expect(await ask(lookup, host, {})).toEqual([null, 'dns'])
})
