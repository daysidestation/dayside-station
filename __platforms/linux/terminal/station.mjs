import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

const COOKIE = '__Host-dayside_station'

/**
 * This display's own sign-in, so nobody has to sign in on it.
 *
 * The private key is made here and stays in a file only this account can read.
 * An installer registers the public half with the station. It works over the local
 * control socket, so it needs no code and nobody at the display.
 */
export function station({ origin, file, setCookie, fetch = globalThis.fetch, clock = Date.now, log = () => {} }) {
  const read = () => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const write = value => {
    writeFileSync(file + '.new', JSON.stringify(value), { mode: 0o600 })
    renameSync(file + '.new', file)
  }
  const publicHalf = key => createPublicKey(createPrivateKey(key)).export({ type: 'spki', format: 'der' }).toString('base64')

  // The session as last given, for this program's own calls. Pages use the cookie.
  let session = null

  async function post(action, body) {
    const response = await fetch(`${origin}/api/v1/device/station/${action}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (!response.ok) throw Object.assign(new Error('station sign-in refused: ' + response.status), { status: response.status })
    return response.json()
  }

  async function signIn({ householdId, credentialId, key }) {
    const { challenge } = await post('challenge', { credentialId })
    // Sign only a challenge made for this display.
    if (!challenge.startsWith(`dayside.station.session.v1~${householdId}~${credentialId}~`)) throw new Error('unexpected challenge')
    const signature = sign('sha256', Buffer.from(challenge), createPrivateKey(key)).toString('base64')
    const { credential, expiresAt } = await post('session', { challenge, signature })
    session = { credential, until: Math.min(expiresAt, clock() + 300_000) }
    await setCookie({ url: origin + '/', name: COOKIE, value: credential, path: '/', secure: true, httpOnly: true,
      sameSite: 'strict', expirationDate: Math.min(expiresAt, clock() + 300_000) / 1000 })
  }

  return {
    /** Whether the station still accepts this display. */
    async check() {
      const { paired } = read()
      if (!paired) return { paired: false }
      try { await signIn(paired) } catch (error) {
        if (error.status === 401) return { paired: false }
        throw error
      }
      return { paired: true }
    },
    /** This display's session, made new when it is about to end. Null when it is not paired. */
    async bearer() {
      const { paired } = read()
      if (!paired) return null
      if (!session || session.until - clock() < 60_000) await signIn(paired)
      return session.credential
    },
    /** The same key is offered until it is used, so an interrupted install can start again. */
    offer() {
      const saved = read()
      saved.offered ??= generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' })
      write(saved)
      return { publicKey: publicHalf(saved.offered) }
    },
    /** Keeps the old pairing until the station has accepted the new one. */
    async accept({ householdId, credentialId }) {
      const { offered } = read()
      if (!offered || ![householdId, credentialId].every(id => /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id ?? ''))) throw new Error('nothing to accept')
      const paired = { householdId, credentialId, key: offered }
      await signIn(paired)
      write({ paired })
      return { paired: true }
    },
    /** Signs in, then again well before the five-minute session ends. */
    async keep(every = 120_000) {
      const renew = async () => {
        const { paired } = read()
        if (paired) await signIn(paired).catch(error => log(error.message))
      }
      await renew()
      return setInterval(renew, every)
    },
  }
}
