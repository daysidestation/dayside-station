import { lookup } from 'node:dns/promises'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect, isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import { get } from 'node:https'
import { announced } from './announced.mjs'

const FRESH_MS = 60_000
const SEARCH_MS = 60_000
const HOMEWARD_MS = 600_000

export const isHome = address => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address ?? '')

/**
 * What answers there: 'ready' when the station does, 'here' when only its
 * certificate does, false for any other machine.
 */
export const proves = host => ({ address, port }, timeout = 1500) => new Promise(done => {
  let held = false
  const end = answer => { request.destroy(); done(answer) }
  const request = get({ host: address, port, servername: host, headers: { Host: host }, path: '/api/v1/health/live', agent: false, timeout },
    response => end(response.statusCode === 200 ? 'ready' : 'here'))
  request.on('socket', socket => socket.on('secureConnect', () => { held = socket.authorized }))
  request.on('error', () => end(held && 'here')).on('timeout', () => end(held && 'here'))
})

const ownAddresses = interfaces => Object.values(interfaces).flat()
  .filter(row => row.family === 'IPv4' && !row.internal && isHome(row.address)).map(row => row.address)

/** The other addresses on this device's own home network, the nearest 254 at most. */
export function neighbours(interfaces = networkInterfaces()) {
  return [...new Set(ownAddresses(interfaces).flatMap(address => {
    const [, base] = /^(.*\.)\d+$/.exec(address)
    return Array.from({ length: 254 }, (_, i) => base + (i + 1)).filter(other => other !== address)
  }))]
}

/** The first place, in order, where the station answers; otherwise the first that holds its certificate. */
async function best(places, check, timeout) {
  const answers = places.map(place => check(place, timeout))
  let here = null
  for (const [n, answer] of answers.entries()) {
    const found = await answer
    if (found === 'ready') return { place: places[n], ready: true }
    if (found) here ??= places[n]
  }
  return here && { place: here, ready: false }
}

async function firstOf(places, test, width = 32) {
  const queue = [...places]
  let found = null
  await Promise.all(Array.from({ length: width }, async () => {
    while (!found && queue.length) {
      const place = queue.shift()
      if (await test(place)) found ??= place
    }
  }))
  return found
}

/**
 * Where the station is right now, as { address, port }. It works with no DNS and
 * no internet. It follows the station to another address, and to its own HTTPS
 * port when the reverse proxy stops.
 */
export function whereabouts({ host, port = 443, installed = null, file, check = proves(host),
  resolve = async () => (await lookup(host, { all: true })).map(row => row.address),
  listen = () => announced(ownAddresses(networkInterfaces())), nearby = neighbours, clock = Date.now, log = () => {} }) {
  // The home address, and every port the station has been seen to announce.
  let saved = null, ports = [port]
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8'))
    saved = kept.address
    ports = [...new Set([port, ...(kept.ports ?? [])])]
  } catch { /* first start */ }
  let current = null, checkedAt = -Infinity, searchedAt = -Infinity, looking = null, searching = null
  const at = address => ports.map(door => ({ address, port: door }))

  function keep(address, doors) {
    const known = [...new Set([...ports, ...doors])].slice(0, 4)
    if (!isHome(address) || (address === saved && known.length === ports.length)) return
    saved = address
    ports = known
    try {
      writeFileSync(file + '.new', JSON.stringify({ address, ports }))
      renameSync(file + '.new', file)
    } catch (error) { log('address not saved:', error.code) }
  }

  function settle(place, doors = []) {
    if (place.address !== current?.address || place.port !== current?.port) log('station is at', place.address + ':' + place.port)
    current = place
    checkedAt = clock()
    keep(place.address, doors)
    return place
  }

  function search(every) {
    if (searching || clock() - searchedAt < every) return searching
    searchedAt = clock()
    searching = (async () => {
      const claims = await listen().catch(() => [])
      const told = await best(claims, check)
      if (told) return settle(told.place, claims.filter(claim => claim.address === told.place.address).map(claim => claim.port))
      const found = await firstOf(nearby().map(address => ({ address, port })), place => check(place, 800))
      return found && settle(found)
    })().finally(() => { searching = null })
    return searching
  }

  async function look() {
    const known = await best([...new Set([saved, installed].filter(isHome))].flatMap(at), check)
    if (known?.ready) return settle(known.place)
    const claims = await listen().catch(() => [])
    const told = await best(claims, check)
    const doors = claims.filter(claim => claim.address === told?.place.address).map(claim => claim.port)
    if (told?.ready) return settle(told.place, doors)
    // The station is there but not answering, as during a restart. Stay with it.
    if (known) return settle(known.place)
    if (told) return settle(told.place, doors)
    const named = await Promise.race([resolve().catch(() => []), new Promise(done => setTimeout(done, 3000, []).unref())])
    // An address at home is used before one outside.
    const places = [...named].sort((a, b) => isHome(b) - isHome(a)).slice(0, 4).map(address => ({ address, port }))
    const answered = await best(places, check, 3000)
    if (answered) {
      // It works from outside, so nothing waits. The way home is looked for meanwhile.
      if (!isHome(answered.place.address)) search(HOMEWARD_MS)?.catch(() => {})
      return settle(answered.place)
    }
    return await search(SEARCH_MS) || null
  }

  return {
    /** A checked place, or null when the station cannot be found. */
    async find() {
      if (current && clock() - checkedAt < FRESH_MS) return current
      looking ??= look().then(place => (current = place)).finally(() => { looking = null })
      return looking
    },
    /** The last answer did not work: look again. */
    lost() { checkedAt = -Infinity },
  }
}

const dial = ({ address, port }, timeout) => new Promise((done, fail) => {
  const socket = connect({ host: address, port })
  socket.setTimeout(timeout, () => socket.destroy(new Error('timeout')))
  socket.once('error', fail).once('connect', () => { socket.setTimeout(0); socket.off('error', fail); done(socket) })
})

/** A connection to the station wherever it is, looking once more when the last place stopped answering. */
export async function reach(where, timeout = 5000) {
  for (let turn = 0; turn < 2; turn += 1) {
    const place = await where.find()
    if (!place) return null
    try { return await dial(place, timeout) } catch { where.lost() }
  }
  return null
}

export function join(client, onward) {
  if (client.destroyed) return onward.destroy()
  onward.on('error', () => client.destroy()).on('close', () => client.destroy())
  client.on('close', () => onward.destroy())
  onward.pipe(client).pipe(onward)
}

/**
 * Carries the window's connections to the station. It listens on this machine
 * only, reaches nothing but the station, and cannot read what it carries.
 */
export function carrier({ host, port, where, timeout = 5000 }) {
  const server = createServer((_req, res) => res.writeHead(404).end())
  server.on('connect', async (req, client, head) => {
    client.on('error', () => client.destroy())
    if (req.url.toLowerCase() !== `${host}:${port}`) return client.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    const onward = await reach(where, timeout)
    if (!onward) return client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    if (head.length) onward.write(head)
    join(client, onward)
  })
  return new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', () => done(server)))
}

/** Sends only the station's own name through the carrier. If that ever stops, the browser finds its own way. */
export const directions = (host, port) => 'data:application/x-ns-proxy-autoconfig;base64,' + Buffer.from(
  `function FindProxyForURL(url, host) { return host === ${JSON.stringify(host)} ? "PROXY 127.0.0.1:${port}; DIRECT" : "DIRECT" }`).toString('base64')

/** Only a named HTTPS station can be checked by its certificate. */
export function routable(start) {
  const { protocol, hostname, port } = new URL(start)
  return protocol === 'https:' && !isIP(hostname.replace(/^\[|\]$/g, '')) && hostname !== 'localhost'
    ? { host: hostname, port: Number(port) || 443 } : null
}
