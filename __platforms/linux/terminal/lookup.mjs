import dns from 'node:dns'
import { join } from 'node:path'
import { proves, whereabouts } from './address.mjs'

/**
 * Answers this program's lookups of the station's name with the address where it
 * was found. Every other name, and a station that cannot be found, goes to DNS.
 */
export function answering(host, where, plain) {
  return (name, options, done) => {
    if (typeof options === 'function') [options, done] = [{}, options]
    const { all = false, family = 0 } = typeof options === 'number' ? { family: options } : options ?? {}
    if (String(name).toLowerCase() !== host || family === 6 || family === 'IPv6') return plain(name, options, done)
    where.find().catch(() => null).then(address => {
      const kind = address?.includes(':') ? 6 : 4
      if (!address) plain(name, options, done)
      else if (all) done(null, [{ address, family: kind }])
      else done(null, address, kind)
    })
  }
}

// Loaded with `node --import` before a background program, which needs no change of its own.
const { DAYSIDE_HOST: host, DAYSIDE_PORT: port, DAYSIDE_ADDRESS, STATE_DIRECTORY } = process.env
if (host && port === '443' && STATE_DIRECTORY) {
  dns.lookup = answering(host.toLowerCase(), whereabouts({ host, installed: DAYSIDE_ADDRESS || null,
    file: join(STATE_DIRECTORY, 'address.json'), check: proves(host, 443), log: (...parts) => console.log(...parts) }), dns.lookup)
}
