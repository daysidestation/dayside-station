import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, onTestFinished } from 'vitest'
import { carrier, directions, neighbours, routable, whereabouts } from '../../../__platforms/linux/terminal/address.mjs'

const host = 'station.example', outside = '203.0.113.7'
let file, now, at, named, asked
const make = options => whereabouts({ host, file, clock: () => now, resolve: async () => named, nearby: () => ['192.168.1.20', '192.168.1.30'],
  check: async address => { asked.push(address); return at.includes(address) }, ...options })

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'address-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  file = join(root, 'address.json')
  now = 0
  at = ['192.168.1.10']
  named = []
  asked = []
})

it('starts with no DNS from the installed address, then from the one that worked', async () => {
  expect(await make({ installed: '192.168.1.10' }).find()).toBe('192.168.1.10')
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ address: '192.168.1.10' })
  asked = []
  expect(await make({ installed: '192.168.1.99' }).find()).toBe('192.168.1.10')
  expect(asked).toEqual(['192.168.1.10'])
})

it('follows the station to a new address with no DNS and no internet', async () => {
  const where = make({ installed: '192.168.1.10', resolve: async () => { throw new Error('offline') } })
  await where.find()
  at = ['192.168.1.30']
  expect(await where.find()).toBe('192.168.1.10')
  now = 60_000
  expect(await where.find()).toBe('192.168.1.30')
  expect(await make().find()).toBe('192.168.1.30')
})

it('uses the internet route without waiting, then finds its way home', async () => {
  at = [outside, '192.168.1.30']
  named = [outside]
  const where = make({ installed: '192.168.1.10' })
  expect(await where.find()).toBe(outside)
  await expect.poll(() => where.find()).toBe('192.168.1.30')
  // An outside address is never the one remembered.
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ address: '192.168.1.30' })
})

it('gives up plainly when the station is off, searches once a minute, and recovers', async () => {
  const where = make({ installed: '192.168.1.10' })
  at = []
  expect(await where.find()).toBeNull()
  const first = asked.length
  expect(await where.find()).toBeNull()
  expect(asked.length - first).toBe(1)
  at = ['192.168.1.10']
  expect(await where.find()).toBe('192.168.1.10')
})

it('searches only the home network it is on', () => {
  const list = neighbours({ lo: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }], wan: [{ family: 'IPv4', internal: false, address: outside }],
    lan: [{ family: 'IPv4', internal: false, address: '192.168.1.5' }, { family: 'IPv6', internal: false, address: 'fe80::1' }] })
  expect(list).toHaveLength(253)
  expect(list.every(address => address.startsWith('192.168.1.') && address !== '192.168.1.5')).toBe(true)
})

it('carries only the station, tries once more when an address stops answering, and says so when none does', async () => {
  const station = createServer(socket => socket.on('error', () => {}).pipe(socket))
  await new Promise(done => station.listen(0, '127.0.0.1', done))
  const { port } = station.address()
  const answers = ['127.0.0.1']
  let lost = 0
  const server = await carrier({ host, port, where: { find: async () => answers.shift() ?? null, lost: () => { lost += 1 } }, timeout: 500 })
  onTestFinished(() => { server.close(); server.closeAllConnections(); station.close() })
  expect(server.address().address).toBe('127.0.0.1')
  const ask = path => new Promise((done, fail) => request({ host: '127.0.0.1', port: server.address().port, method: 'CONNECT', path })
    .on('connect', (res, socket) => done({ status: res.statusCode, socket })).on('error', fail).end())
  const { status, socket } = await ask(`${host}:${port}`)
  expect(status).toBe(200)
  socket.write('hello')
  expect(String(await new Promise(done => socket.once('data', done)))).toBe('hello')
  socket.destroy()
  expect((await ask('elsewhere.example:443')).status).toBe(403)
  expect((await ask(`${host}:${port}`)).status).toBe(502)
  answers.push('127.0.0.2', '127.0.0.1')
  const again = await ask(`${host}:${port}`)
  expect(again.status).toBe(200)
  expect(lost).toBe(process.platform === 'linux' ? 0 : 1)
  again.socket.destroy()
})

it('leaves other names, plain pages and bare addresses to the browser', () => {
  const pac = Buffer.from(directions(host, 5).split(',')[1], 'base64').toString()
  expect(pac).toContain('host === "station.example" ? "PROXY 127.0.0.1:5; DIRECT" : "DIRECT"')
  expect(routable('https://station.example/fitness')).toEqual({ host, port: 443 })
  for (const start of ['http://station.example/', 'https://192.168.1.10/', 'https://[fe80::1]/', 'https://localhost/']) expect(routable(start), start).toBeNull()
})
