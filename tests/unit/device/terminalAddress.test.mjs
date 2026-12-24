import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, onTestFinished } from 'vitest'
import { carrier, directions, neighbours, routable, whereabouts } from '../../../__platforms/linux/terminal/address.mjs'

const host = 'station.example', outside = '203.0.113.7'
let file, now, at, named, asked, claims
const make = options => whereabouts({ host, file, clock: () => now, resolve: async () => named, nearby: () => ['192.168.1.20', '192.168.1.30'],
  listen: async () => claims, check: async ({ address, port }) => { asked.push(address); return at[address + ':' + port] ?? at[address] ?? false }, ...options })
const place = (address, port = 443) => ({ address, port })

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'address-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  file = join(root, 'address.json')
  now = 0
  at = { '192.168.1.10': 'ready' }
  claims = []
  named = []
  asked = []
})

it('starts with no DNS from the installed address, then from the one that worked', async () => {
  expect(await make({ installed: '192.168.1.10' }).find()).toEqual(place('192.168.1.10'))
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ address: '192.168.1.10', ports: [443] })
  at['192.168.1.99'] = 'ready'
  expect(await make({ installed: '192.168.1.99' }).find()).toEqual(place('192.168.1.10'))
})

it('follows the station to a new address with no DNS and no internet', async () => {
  const where = make({ installed: '192.168.1.10', resolve: async () => { throw new Error('offline') } })
  await where.find()
  at = { '192.168.1.30': 'ready' }
  expect(await where.find()).toEqual(place('192.168.1.10'))
  now = 60_000
  expect(await where.find()).toEqual(place('192.168.1.30'))
  expect(await make().find()).toEqual(place('192.168.1.30'))
})

it('uses the internet route without waiting, then finds its way home', async () => {
  at = { [outside]: 'ready', '192.168.1.30': 'ready' }
  named = [outside]
  const where = make({ installed: '192.168.1.10' })
  expect(await where.find()).toEqual(place(outside))
  await expect.poll(() => where.find()).toEqual(place('192.168.1.30'))
  // An outside address is never the one remembered.
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ address: '192.168.1.30', ports: [443] })
})

it('gives up plainly when the station is off, searches once a minute, and recovers', async () => {
  const where = make({ installed: '192.168.1.10' })
  at = {}
  expect(await where.find()).toBeNull()
  const first = asked.length
  expect(await where.find()).toBeNull()
  expect(asked.length - first).toBe(1)
  at = { '192.168.1.10': 'ready' }
  expect(await where.find()).toEqual(place('192.168.1.10'))
})

it('believes an announcement only when the station answers there', async () => {
  at = { '192.168.1.40': 'ready' }
  claims = [place('192.168.1.66'), place('192.168.1.40'), place('192.168.1.40', 3443)]
  expect(await make().find()).toEqual(place('192.168.1.40'))
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ address: '192.168.1.40', ports: [443, 3443] })
  expect(asked).not.toContain('192.168.1.20')
})

it("goes to the station's own port when the proxy stops or has nothing behind it", async () => {
  claims = [place('192.168.1.10'), place('192.168.1.10', 3443)]
  for (const proxy of [false, 'here']) {
    at = { '192.168.1.10:443': proxy, '192.168.1.10:3443': 'ready' }
    expect(await make({ installed: '192.168.1.10' }).find(), String(proxy)).toEqual(place('192.168.1.10', 3443))
  }
  // Known now, so it needs no announcement.
  claims = []
  expect(await make().find()).toEqual(place('192.168.1.10', 3443))
})

it('stays with a station that is only restarting', async () => {
  at = { '192.168.1.10': 'here' }
  expect(await make({ installed: '192.168.1.10' }).find()).toEqual(place('192.168.1.10'))
  expect(asked).toEqual(['192.168.1.10'])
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
  const answers = [place('127.0.0.1', port)]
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
  answers.push(place('127.0.0.1', 1), place('127.0.0.1', port))
  const again = await ask(`${host}:${port}`)
  expect(again.status).toBe(200)
  expect(lost).toBe(1)
  again.socket.destroy()
})

it('leaves other names, plain pages and bare addresses to the browser', () => {
  const pac = Buffer.from(directions(host, 5).split(',')[1], 'base64').toString()
  expect(pac).toContain('host === "station.example" ? "PROXY 127.0.0.1:5; DIRECT" : "DIRECT"')
  expect(routable('https://station.example/fitness')).toEqual({ host, port: 443 })
  for (const start of ['http://station.example/', 'https://192.168.1.10/', 'https://[fe80::1]/', 'https://localhost/']) expect(routable(start), start).toBeNull()
})
