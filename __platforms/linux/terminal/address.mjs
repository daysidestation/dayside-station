import { lookup } from 'node:dns/promises'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect, isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import { connect as secure } from 'node:tls'

const FRESH_MS = 60_000
const SEARCH_MS = 60_000
const HOMEWARD_MS = 600_000

export const isHome = address => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address ?? '')

/** Whether the machine there holds the station's certificate. Anything else at that address is refused. */
export const proves = (host, port) => (address, timeout = 1500) => new Promise(done => {
  const socket = secure({ host: address, port, servername: host, timeout }, () => end(socket.authorized))
  const end = ok => { socket.destroy(); done(ok === true) }
  socket.on('error', () => end(false)).on('timeout', () => end(false))
})

/** The other addresses on this device's own home network, the nearest 254 at most. */
export function neighbours(interfaces = networkInterfaces()) {
  const own = Object.values(interfaces).flat().filter(row => row.family === 'IPv4' && !row.internal && isHome(row.address))
  return [...new Set(own.flatMap(({ address }) => {
    const [, base] = /^(.*\.)\d+$/.exec(address)
    return Array.from({ length: 254 }, (_, i) => base + (i + 1)).filter(other => other !== address)
  }))]
}

async function firstOf(addresses, test, width = 32) {
  const queue = [...addresses]
  let found = null
  await Promise.all(Array.from({ length: width }, async () => {
    while (!found && queue.length) {
      const address = queue.shift()
      if (await test(address)) found ??= address
    }
  }))
  return found
}

/**
 * Where the station is right now. It works with no DNS and no internet, and it
 * survives the station moving to another address.
 */
export function whereabouts({ host, installed = null, file, check, resolve = async () => (await lookup(host, { all: true })).map(row => row.address),
  nearby = neighbours, clock = Date.now, log = () => {} }) {
  let saved = null
  try { saved = JSON.parse(readFileSync(file, 'utf8')).address } catch { /* first start */ }
  let current = null, checkedAt = -Infinity, searchedAt = -Infinity, looking = null, searching = null

  function settle(address) {
    if (address !== current) log('station is at', address)
    current = address
    checkedAt = clock()
    if (isHome(address) && address !== saved) {
      saved = address
      try {
        writeFileSync(file + '.new', JSON.stringify({ address }))
        renameSync(file + '.new', file)
      } catch (error) { log('address not saved:', error.code) }
    }
    return address
  }

  function search(every) {
    if (searching || clock() - searchedAt < every) return searching
    searchedAt = clock()
    searching = firstOf(nearby(), address => check(address, 800)).then(found => found && settle(found)).finally(() => { searching = null })
    return searching
  }

  async function look() {
    for (const address of new Set([saved, installed].filter(isHome))) if (await check(address)) return settle(address)
    const named = await Promise.race([resolve().catch(() => []), new Promise(done => setTimeout(done, 3000, []).unref())])
    // An address at home is used before one outside.
    for (const address of [...named].sort((a, b) => isHome(b) - isHome(a)).slice(0, 4)) {
      if (!await check(address, 3000)) continue
      // It works from outside, so nothing waits. The way home is looked for meanwhile.
      if (!isHome(address)) search(HOMEWARD_MS)
      return settle(address)
    }
    return await search(SEARCH_MS) || null
  }

  return {
    /** A checked address, or null when the station cannot be found. */
    async find() {
      if (current && clock() - checkedAt < FRESH_MS) return current
      looking ??= look().then(address => (current = address)).finally(() => { looking = null })
      return looking
    },
    /** The last answer did not work: look again. */
    lost() { checkedAt = -Infinity },
  }
}

/**
 * Carries the window's connections to the station. It listens on this machine
 * only, reaches nothing but the station, and cannot read what it carries.
 */
export function carrier({ host, port, where, timeout = 5000 }) {
  const server = createServer((_req, res) => res.writeHead(404).end())
  const open = address => new Promise((done, fail) => {
    const socket = connect({ host: address, port })
    socket.setTimeout(timeout, () => socket.destroy(new Error('timeout')))
    socket.once('error', fail).once('connect', () => { socket.setTimeout(0); socket.off('error', fail); done(socket) })
  })
  server.on('connect', async (req, client, head) => {
    client.on('error', () => client.destroy())
    if (req.url.toLowerCase() !== `${host}:${port}`) return client.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    let onward = null
    for (let turn = 0; turn < 2 && !onward; turn += 1) {
      const address = await where.find()
      if (!address) break
      try { onward = await open(address) } catch { where.lost() }
    }
    if (!onward) return client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
    if (client.destroyed) return onward.destroy()
    onward.on('error', () => client.destroy()).on('close', () => client.destroy())
    client.on('close', () => onward.destroy())
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    if (head.length) onward.write(head)
    onward.pipe(client).pipe(onward)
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
