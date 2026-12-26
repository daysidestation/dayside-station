import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { connect } from 'node:tls'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { whereabouts } from '../../../__platforms/linux/terminal/address.mjs'
import { answering, localBridge } from '../../../__platforms/linux/terminal/lookup.mjs'

const host = 'station.example'
const ask = (lookup, ...args) => new Promise(done => lookup(...args, (...answer) => done(answer)))

it('answers only for the station, in each form Node asks, and leaves the rest to DNS', async () => {
  const plain = vi.fn((_name, options, done) => (done ?? options)(null, 'dns'))
  let address = '192.168.1.10', port = 443
  const lookup = answering(host, { find: async () => address && { address, port } }, plain, { bridge: async () => '127.77.0.1' })
  expect(await ask(lookup, host)).toEqual([null, '192.168.1.10', 4])
  expect(await ask(lookup, 'Station.Example', { all: true })).toEqual([null, [{ address: '192.168.1.10', family: 4 }]])
  expect(await ask(lookup, host, 4)).toEqual([null, '192.168.1.10', 4])
  expect(plain).not.toHaveBeenCalled()
  expect(await ask(lookup, 'elsewhere.example', {})).toEqual([null, 'dns'])
  expect(await ask(lookup, host, { family: 6 })).toEqual([null, 'dns'])
  // A lookup cannot name a port, so another port is carried from this machine.
  port = 3443
  expect(await ask(lookup, host, {})).toEqual([null, '127.77.0.1', 4])
  address = null
  expect(await ask(lookup, host, {})).toEqual([null, 'dns'])
})

it("carries a program to the station's own port when the proxy fails, with the certificate still checked end to end", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bridge-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-subj', '/CN=' + host,
    '-addext', 'subjectAltName=DNS:' + host, '-keyout', join(dir, 'k'), '-out', join(dir, 'c')], { stdio: 'ignore' })
  const pem = { key: readFileSync(join(dir, 'k')), cert: readFileSync(join(dir, 'c')) }
  const serve = async (status, body) => {
    const server = createServer(pem, (_req, res) => { res.statusCode = status; res.end(body) })
    await new Promise(done => server.listen(0, '127.0.0.1', done))
    onTestFinished(() => { server.close(); server.closeAllConnections() })
    return server.address().port
  }
  const proxy = await serve(502, 'proxy'), own = await serve(200, 'station')
  const status = port => new Promise((done, fail) => {
    const socket = connect({ host: '127.0.0.1', port, servername: host, ca: pem.cert }, () => {
      socket.write(`GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`)
    })
    let text = ''
    socket.on('data', data => { text += data }).on('end', () => done(Number(text.split(' ')[1]))).on('error', fail)
  })
  const where = whereabouts({ host, port: proxy, file: join(dir, 'address.json'), nearby: () => [], resolve: async () => [],
    listen: async () => [proxy, own].map(port => ({ address: '127.0.0.1', port })),
    check: async ({ port }) => await status(port) === 200 ? 'ready' : 'here' })
  expect(await where.find()).toEqual({ address: '127.0.0.1', port: own })
  // A port that was free a moment ago. Another test may take it first, so try a few.
  const freePort = () => new Promise(done => {
    const probe = createServer(pem).listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => done(port)) })
  })
  let free, open
  for (let tries = 0; tries < 5; tries += 1) {
    free = await freePort()
    open = localBridge(where, { address: '127.0.0.1', port: free })
    if (await open().then(() => true, error => { if (error.code !== 'EADDRINUSE') throw error })) break
  }
  expect(await open()).toBe('127.0.0.1')
  expect(await open()).toBe('127.0.0.1')
  expect(await status(free)).toBe(200)
})
