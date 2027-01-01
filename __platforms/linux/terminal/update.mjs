import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createConnection } from 'node:net'

/**
 * Signed updates, for a machine whose root helper (host/dayside-update.py) was set up. This program only carries the
 * package from the station to the helper: what may be installed is decided there.
 *
 * `fetch(digest)` answers the station's response with the package.
 */
export function updates({ fetch, socket = '/run/dayside-update.sock' }) {
  async function ask(said, body = null, limit = 10_000) {
    const link = createConnection(socket)
    link.setTimeout(limit, () => link.destroy(new Error('the update helper did not answer')))
    let text = ''
    link.on('data', part => { text += part })
    const ended = once(link, 'end')
    // Looked at below. Without this an early end would count as unhandled.
    ended.catch(() => {})
    await once(link, 'connect')
    link.write(JSON.stringify(said) + '\n')
    try {
      // A helper that refuses answers before the package is over, so stop sending then.
      for await (const part of body ?? []) {
        if (text) break
        if (!link.write(part)) await Promise.race([once(link, 'drain'), ended])
      }
    } catch (error) {
      if (!text) { link.destroy(); throw error }
    }
    if (body) link.end()
    await ended.catch(error => { if (!text) throw error })
    const { ok, ...answer } = JSON.parse(text)
    if (!ok) throw new Error(answer.error)
    return answer
  }

  return {
    get ready() { return existsSync(socket) },
    /** How the last update went, or undefined when there was none or the helper does not answer. */
    async last() {
      if (!existsSync(socket)) return undefined
      return (await ask({ action: 'check' }).catch(() => null))?.last ?? undefined
    },
    /** Answers once the helper has the whole package and it is right. The switch comes a few seconds later. */
    async update({ statement, signature, back }) {
      if (back === true) return ask({ action: 'back' })
      const response = await fetch(JSON.parse(statement).digest)
      if (!response.ok) throw new Error('the station has no such package: ' + response.status)
      return ask({ action: 'install', statement, signature }, response.body, 120_000)
    },
  }
}
