import { setTimeout as sleep } from 'node:timers/promises'

const WAIT_S = 25

/**
 * Tells the station how this terminal is, and does what the station asks.
 *
 * Each call is held by the station until there is something to do, and what was done goes with the next one. So
 * nothing here listens on the network.
 *
 * `bearer()` answers this display's session, or null while it is not paired. `read()` answers the report.
 * `commands` are functions by name; each answers its result or throws. `heard()` gets what the station says of the
 * screens in this room, `{ lead, displays }`, with every answer, and null when there was none.
 */
export function reporter({ origin, fetch, bearer, read, commands, heard = () => {}, log = () => {}, pause = sleep }) {
  let results = []
  let failures = 0
  let reportedAt = null
  // Sent back each time, so a change while no call was open is answered at once.
  let seen = { lead: null, displays: [] }

  async function turn(wait = WAIT_S) {
    const credential = await bearer()
    if (!credential) return false
    const values = await read()
    if (values.hardware) wait = Math.min(wait, 8)
    const sent = [...results]
    const response = await fetch(origin + '/api/v1/device/station/report', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout((wait + 15) * 1000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + credential },
      body: JSON.stringify({ wait, results: sent, seen, report: { protocol: 'device-report.v1', nextReportWithin: values.hardware ? 25 : 60,
        commands: Object.keys(commands).filter(key => values.hardware || !key.startsWith('hardware-')), ...values } }),
    })
    if (!response.ok) throw new Error('report refused: ' + response.status)
    const answer = await response.json()
    results = results.slice(sent.length)
    reportedAt = Date.now()
    seen = { lead: answer.lead ?? null, displays: answer.displays ?? [] }
    heard(seen)
    for (const { id, action, params } of answer.commands ?? []) {
      log('asked to', action)
      try {
        if (!Object.hasOwn(commands, action)) throw new Error('unknown command')
        results.push({ id, ok: true, result: await commands[action](params ?? {}, id) ?? null })
      } catch (error) { results.push({ id, ok: false, error: error.message }) }
    }
    return true
  }

  return {
    turn,
    /** When the station last answered, or null. */
    get reportedAt() { return reportedAt },
    /** An answer to a command that was given before this program started again. */
    answer(result) { results.push(result) },
    async keep() {
      for (;;) {
        try {
          const paired = await turn()
          failures = 0
          if (!paired) { heard(null); await pause(60_000) }
        } catch (error) {
          heard(null)
          // Said once, not every minute of an outage.
          if (++failures === 1) log('not reporting:', error.message)
          await pause(Math.min(60_000, 5_000 * failures))
        }
      }
    },
  }
}
