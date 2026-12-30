import { open, readFile, realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

// Keep the native publication boundary explicit even when collector and
// terminal versions overlap. In particular, never forward raw owner objects.
function rows(items, max, fields) {
  if (!Array.isArray(items) || items.length > max) throw new Error('Invalid hardware rows')
  const keys = fields.split(' ')
  return items.map(item => {
    const row = {}
    for (const key of keys) {
      const value = item[key]
      if (value === undefined) continue
      if (key === 'actions') {
        row.actions = ['check', 'recover'].filter(action => Array.isArray(value) && value.includes(action))
      } else if (value === null || value === true || Number.isFinite(value)
          || (typeof value === 'string' && value.length <= 160 && !/[\x00-\x1f]/.test(value))) {
        row[key] = value
      }
    }
    return row
  })
}

// Only read the collector's public projection. A previous release's file can
// survive a rollback because the health directory is shared between units.
async function snapshot(file, build, now) {
  const handle = await open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > 2_000_000) return
    const raw = JSON.parse(await handle.readFile('utf8'))
    const { release, at, schema, revision } = raw
    if (release !== build || schema !== 'hardware.v1' || typeof revision !== 'string'
        || !/^[a-z0-9-]{1,80}\.\d{1,15}$/.test(revision)) return
    const roles = rows(raw.roles, 64, 'id kind label expected usable state')
    const slots = rows(raw.slots, 128, 'id key keyShared keyBasis role label location lastLocation portId lastPortId model condition presence binding function reason power nextRetryAt lastGoodAt lastChangedAt actions rssiDbm lastPacketAgeMs')
    const topology = rows(raw.topology, 512, 'id key keyShared keyBasis parent label kind state location port ports driver sameHubAs condition')
    const ids = new Set(slots.map(s => s.id))
    const knownSlot = item => typeof item.slot === 'string' && ids.has(item.slot)
    const history = rows(raw.history, 8192, 'slot at packets gaps maxGapMs rssiDbm invalid frozen accepted').filter(knownSlot)
    const events = rows(raw.events, 256, 'slot at reason outcome').filter(knownSlot)
    const ageMs = now() - Date.parse(at)
    if (!Number.isFinite(ageMs) || ageMs < 0) return
    if (ageMs >= 30_000) {
      for (const role of roles) role.state = 'unknown'
      for (const slot of slots) {
        Object.assign(slot, { presence: 'unknown', binding: 'unknown', function: 'unknown', condition: 'unknown', reason: 'stale', actions: ['check'] })
        delete slot.rssiDbm
        delete slot.lastPacketAgeMs
      }
      for (const device of topology) device.state = 'unknown'
    }
    return { schema, revision, ageMs, roles, slots, topology, history, events }
  } finally {
    await handle.close()
  }
}

/** A manual check joins the next native reconciliation, even with several callers. */
export async function readHardware({ release, health = '/run/dayside-health', check = false, now = Date.now }) {
  try {
    const root = await realpath(release)
    const { units } = JSON.parse(await readFile(join(root, 'selection.json'), 'utf8'))
    if (!units?.includes('dayside-hardware.service')) return
    const read = () => snapshot(join(health, 'hardware/snapshot.json'), basename(root), now)
    const current = await read()
    if (!check) return current
    for (let attempt = 0; attempt < 30; ++attempt) {
      await sleep(500)
      const next = await read()
      if (next && next.ageMs < 30_000 && next.revision !== current?.revision) return next
    }
  } catch {
    // Older installations and a collector still starting up have no snapshot.
  }
}
