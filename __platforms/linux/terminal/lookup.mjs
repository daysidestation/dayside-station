import dns from 'node:dns'
import { createServer } from 'node:net'
import { join as path } from 'node:path'
import { join, reach, whereabouts } from './address.mjs'

/**
 * Answers this program's lookups of the station's name with the address where it
 * was found. Every other name, and a station that cannot be found, goes to DNS.
 * A lookup cannot change the port, so a station on another port is reached
 * through `bridge`, a listener on this machine.
 */
export function answering(host, where, plain, { port = 443, bridge = async () => null } = {}) {
  return (name, options, done) => {
    if (typeof options === 'function') [options, done] = [{}, options]
    const { all = false, family = 0 } = typeof options === 'number' ? { family: options } : options ?? {}
    if (String(name).toLowerCase() !== host || family === 6 || family === 'IPv6') return plain(name, options, done)
    where.find().then(place => !place || place.port === port ? place?.address : bridge()).catch(() => null).then(address => {
      const kind = address?.includes(':') ? 6 : 4
      if (!address) plain(name, options, done)
      else if (all) done(null, [{ address, family: kind }])
      else done(null, address, kind)
    })
  }
}

/** Port 443 on an address only this machine has, carried to wherever the station is. Opened when first needed. */
export function localBridge(where, { address = '127.77.0.1', port = 443 } = {}) {
  let opened = null
  return () => opened ??= new Promise((done, fail) => {
    const server = createServer(async client => {
      client.on('error', () => client.destroy())
      const onward = await reach(where)
      if (onward) join(client, onward)
      else client.destroy()
    })
    server.once('error', error => { opened = null; fail(error) }).listen(port, address, () => { server.unref(); done(address) })
  })
}

// Loaded with `node --import` before a background program, which needs no change of its own.
const { DAYSIDE_HOST: host, DAYSIDE_PORT: port, DAYSIDE_ADDRESS, STATE_DIRECTORY } = process.env
if (host && port === '443' && STATE_DIRECTORY) {
  const where = whereabouts({ host, installed: DAYSIDE_ADDRESS || null, file: path(STATE_DIRECTORY, 'address.json'), log: (...parts) => console.log(...parts) })
  dns.lookup = answering(host.toLowerCase(), where, dns.lookup, { bridge: localBridge(where) })
}
