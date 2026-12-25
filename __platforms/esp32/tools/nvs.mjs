import { crc32 } from 'node:zlib'

const PAGE = 4096
const ENTRY = 32
const crc = (...parts) => crc32(Buffer.concat(parts), 0xffffffff)

/**
 * An ESP-IDF NVS partition (format v2, one page) holding strings in the `dayside` namespace,
 * which the public firmware reads at boot in provisioned().
 */
export function nvsImage(values, size) {
  const image = Buffer.alloc(size, 0xff)
  image.writeUInt32LE(0xfffffffc, 0) // full page: the board opens the next one for its own settings
  image.writeUInt32LE(0, 4) // sequence
  image[8] = 0xfe // format v2
  image.writeUInt32LE(crc(image.subarray(4, 28)), 28)
  let next = 0
  function add(namespace, type, key, data, rest = Buffer.alloc(0)) {
    if (!/^[\x21-\x7e]{1,15}$/.test(key)) throw Error('Invalid NVS key')
    const span = 1 + Math.ceil(rest.length / ENTRY)
    if (next + span > 126) throw Error('Too many values for one NVS page')
    const at = 64 + next * ENTRY
    image.set([namespace, type, span, 0xff], at)
    image.fill(0, at + 8, at + 24).write(key, at + 8, 'latin1')
    data.copy(image, at + 24)
    image.writeUInt32LE(crc(image.subarray(at, at + 4), image.subarray(at + 8, at + ENTRY)), at + 4)
    rest.copy(image, at + ENTRY)
    for (let i = next; i < next + span; i++) image[32 + (i >> 2)] &= ~(1 << ((i % 4) * 2))
    next += span
  }
  add(0, 0x01, 'dayside', Buffer.from([1]))
  for (const [key, value] of Object.entries(values)) {
    const text = Buffer.from(value + '\0')
    if (text.length < 2 || text.length > 128 || text.indexOf(0) !== text.length - 1) throw Error('Invalid value for ' + key)
    const data = Buffer.alloc(8, 0xff)
    data.writeUInt16LE(text.length, 0)
    data.writeUInt32LE(crc(text), 4)
    add(1, 0x21, key, data, text)
  }
  return image
}
