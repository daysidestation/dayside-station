import { createSocket } from 'node:dgram'
import { expect, it, onTestFinished } from 'vitest'
import { announced, portsIn } from '../../../__platforms/linux/terminal/announced.mjs'

const name = (...parts) => Buffer.concat([...parts.map(part => Buffer.concat([Buffer.from([part.length]), Buffer.from(part)])), Buffer.from([0])])
const u16 = value => { const out = Buffer.alloc(2); out.writeUInt16BE(value); return out }
const srv = (owner, port) => {
  const data = Buffer.concat([u16(0), u16(0), u16(port), name('server', 'local')])
  return Buffer.concat([owner, u16(33), u16(0x8001), Buffer.alloc(4), u16(data.length), data])
}
const answer = (...records) => Buffer.concat([u16(0), u16(0x8400), u16(1), u16(records.length), u16(0), u16(0),
  name('_dayside', '_tcp', 'local'), u16(12), u16(1), ...records])
// The instance name, ending in a pointer back to the question.
const instance = Buffer.concat([Buffer.from([7]), Buffer.from('Station'), Buffer.from([0xc0, 12])])

it('reads the ports of this service alone, and nothing from a malformed answer', () => {
  const good = answer(srv(instance, 3443), srv(name('Printer', '_ipp', '_tcp', 'local'), 631), srv(instance, 443))
  expect(portsIn(good)).toEqual([443, 3443])
  for (let size = 0; size < good.length; size += 1) expect(Array.isArray(portsIn(good.subarray(0, size)))).toBe(true)
  const loop = Buffer.concat([u16(0), u16(0), u16(1), Buffer.alloc(6), Buffer.from([0xc0, 12])])
  expect(portsIn(loop)).toEqual([])
})

it('takes the address an answer came from, once per port, and ends when nobody answers', async () => {
  const responder = createSocket('udp4')
  onTestFinished(() => responder.close())
  await new Promise(done => responder.bind(0, '127.0.0.1', done))
  const options = { wait: 300, group: '127.0.0.1', port: responder.address().port }
  expect(await announced(['127.0.0.1'], options)).toEqual([])
  responder.on('message', (message, from) => {
    expect(message.includes('_dayside')).toBe(true)
    for (let n = 0; n < 2; n += 1) responder.send(answer(srv(instance, 3443), srv(instance, 443)), from.port, from.address)
  })
  expect(await announced(['127.0.0.1'], options)).toEqual([{ address: '127.0.0.1', port: 443 }, { address: '127.0.0.1', port: 3443 }])
  expect(await announced([], options)).toEqual([])
})
