import { createConnection } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { readHardware } from './hardware.mjs'

function request(params) {
  return new Promise(resolve => {
    const socket = createConnection('/run/dayside-health/hardware/recover.sock')
    let reply = ''
    socket.setTimeout(2000, () => socket.destroy())
    socket.on('connect', () => socket.write(JSON.stringify(params) + '\n'))
    socket.on('data', chunk => {
      reply += chunk
      if (reply.length > 512) socket.destroy()
    })
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      try {
        const result = JSON.parse(reply)
        if (['pending', 'deferred'].includes(result.state)) return resolve(result)
      } catch {}
      resolve({ state: 'unknown', reason: 'collector_unavailable' })
    })
  })
}

export function hardwareCommands(release, read = readHardware, recover = request, { sleep = delay, now = Date.now } = {}) {
  return {
    async 'hardware-check'({ slot, revision }) {
      const current = await read({ release })
      if (!current || (slot && !current.slots.some(s => s.id === slot))) return { state: 'unknown' }
      // A check may open a stick that is plugged in but idle, so tell the
      // collector and give the watcher time to do it.
      await recover({ check: true })
      // While one is opening its state is not known yet, so only scanning counts.
      const pending = ({ roles = [], slots }) => slots.filter(s => s.presence === 'present' && s.function !== 'scanning'
        && roles.some(r => r.id === s.role && r.kind === 'ant-receiver'))
      const until = now() + 25000
      let next = current.revision !== revision && current.ageMs < 30000 ? current : await read({ release, check: true })
      while (next && pending(next).length && now() < until) {
        await sleep(1000)
        next = await read({ release }) ?? next
      }
      if (!next || next.ageMs >= 30000) return { state: 'unknown' }
      const left = pending(next)
      // The bridge says nothing about its sticks during a private recording. They are open, and that is all there is to know.
      if (left.some(s => s.reason !== 'scanner_status_unknown')) return { state: 'failed', reason: 'not_open', revision: next.revision }
      if (left.length) return { state: 'unknown', reason: 'scanner_status_unknown', revision: next.revision }
      return next.revision !== revision ? { state: 'verified', revision: next.revision } : { state: 'unknown' }
    },
    async 'hardware-recover'({ slot, revision }) {
      const current = await read({ release })
      if (!current || current.ageMs >= 30000 || current.revision !== revision ||
          !current.slots.some(s => s.id === slot && s.actions.includes('recover'))) {
        return { state: 'deferred', reason: 'evidence_changed' }
      }
      const result = await recover({ slot, revision })
      if (result.state !== 'pending') return result
      for (let i = 0; i < 24; i++) {
        await sleep(1000)
        const next = await read({ release })
        if (!next || next.ageMs >= 30000 || next.revision === revision) continue
        const row = next.slots.find(s => s.id === slot)
        if (row?.binding === 'open' && row.function === 'scanning') return { state: 'verified', revision: next.revision }
        if (!row || row.presence !== 'present') return { state: 'deferred', reason: 'device_changed' }
      }
      return { state: 'unknown', reason: 'verification_timeout' }
    },
  }
}
