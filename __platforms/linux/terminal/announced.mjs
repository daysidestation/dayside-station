import { createSocket } from 'node:dgram'

const SERVICE = ['_dayside', '_tcp', 'local']
const SRV = 33, PTR = 12

const question = () => Buffer.concat([
  Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
  ...SERVICE.map(part => Buffer.concat([Buffer.from([part.length]), Buffer.from(part)])),
  Buffer.from([0, 0, PTR, 0x80, 1]), // Answer to this program alone.
])

/** A name and where it ends. Names may point back into the message. */
function nameAt(message, at) {
  const parts = []
  let end = null
  for (let step = 0; step < 64; step += 1) {
    const size = message[at]
    if (size === undefined) break
    if (size >= 0xc0) { end ??= at + 2; at = message.readUInt16BE(at) & 0x3fff; continue }
    if (!size) return { name: parts.join('.').toLowerCase(), end: end ?? at + 1 }
    parts.push(message.toString('latin1', at + 1, at + 1 + size))
    at += size + 1
  }
  throw new RangeError('bad name')
}

/** The ports a server gives for the station, lowest first. Anything malformed gives none. */
export function portsIn(message) {
  const ports = new Set()
  try {
    let at = 12
    for (let n = message.readUInt16BE(4); n > 0; n -= 1) at = nameAt(message, at).end + 4
    for (let n = message.readUInt16BE(6) + message.readUInt16BE(8) + message.readUInt16BE(10); n > 0; n -= 1) {
      const { name, end } = nameAt(message, at)
      const data = end + 10
      if (message.readUInt16BE(end) === SRV && name.endsWith('.' + SERVICE.join('.'))) ports.add(message.readUInt16BE(data + 4))
      at = data + message.readUInt16BE(end + 8)
    }
  } catch { return [] }
  return [...ports].filter(Boolean).sort((a, b) => a - b).slice(0, 4)
}

/**
 * Asks the home network where the station is. Each answer is only a claim: the
 * address it came from and its ports still have to pass the certificate check.
 */
export function announced(own, { wait = 1200, group = '224.0.0.251', port = 5353 } = {}) {
  const found = new Map()
  return Promise.all(own.map(address => new Promise(done => {
    const socket = createSocket('udp4')
    const end = () => { clearTimeout(timer); try { socket.close() } catch { /* closed already */ } done() }
    const timer = setTimeout(end, wait)
    socket.on('error', end).on('message', (message, { address: from }) => {
      for (const door of portsIn(message)) if (found.size < 16) found.set(from + ':' + door, { address: from, port: door })
    })
    socket.bind(0, address, () => {
      try { socket.setMulticastInterface(address) } catch { /* the default one */ }
      socket.send(question(), port, group)
    })
  }))).then(() => [...found.values()].sort((a, b) => a.port - b.port))
}
