import { execFileSync, spawn } from 'node:child_process'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import { updates } from '../../../__platforms/linux/terminal/update.mjs'
import { pushedCommit, signed, signingKey, update } from '../../../tools/cli/_deviceUpdate.mjs'

// It starts real programs, which a busy computer does slowly.
vi.setConfig({ testTimeout: 30_000 })

const ours = generateKeyPairSync('ec', { namedCurve: 'P-256' }), theirs = generateKeyPairSync('ec', { namedCurve: 'P-256' })
// Stands in for the installer of a package: it moves the two links as the real one does.
const INSTALLER = `import hashlib, os, sys
base = os.path.join(os.environ['TEST_ROOT'], 'opt/dayside')
link = lambda name: os.path.join(base, name)
def point(name, to):
    if os.path.lexists(link(name)): os.unlink(link(name))
    os.symlink(to, link(name))
if sys.argv[1] == 'check': sys.exit('FIX   missing packages' if 'NOTREADY' in open(__file__).read().splitlines()[-1] else 0)
old = os.readlink(link('current'))
if sys.argv[1] == 'rollback': new = os.readlink(link('previous'))
else:
    data = open(sys.argv[2], 'rb').read(); new = 'releases/' + hashlib.sha256(data).hexdigest()[:16]
    os.makedirs(link(new), exist_ok=True)
    open(link(new + '/selection.json'), 'w').write('{"target":{"id":"den"}}'); open(link(new + '/dayside-device.py'), 'w').write(open(__file__).read())
point('current', new); point('previous', old)
`

// A socket's path has to be short.
async function machine(ctx, { wait = 1, station = true } = {}) {
  const root = realpathSync(mkdtempSync('/tmp/upd-')), at = (...parts) => join(root, ...parts)
  for (const dir of ['opt/dayside/releases/first', 'etc/dayside', 'run/dayside-kiosk']) mkdirSync(at(dir), { recursive: true })
  writeFileSync(at('opt/dayside/releases/first/selection.json'), '{"target":{"id":"den"}}')
  writeFileSync(at('opt/dayside/releases/first/dayside-device.py'), INSTALLER)
  symlinkSync('releases/first', at('opt/dayside/current'))
  writeFileSync(at('etc/dayside/update-key.pem'), ours.publicKey.export({ type: 'spki', format: 'pem' }))
  const page = { healthy: true, station }
  const terminal = createServer((_req, res) => res.end(JSON.stringify({ healthy: page.healthy, reportedAt: page.station ? Date.now() + 1000 : null }))).listen(at('run/dayside-kiosk/control.sock'))
  const socket = at('u.sock')
  let child
  const begin = async () => {
    child = spawn('python3', ['__platforms/linux/host/dayside-update.py', 'serve', '--root', root, '--socket', socket, '--wait', wait, '--pause', '0.05', '--every', '0.05'],
      { env: { ...process.env, TEST_ROOT: root }, stdio: 'inherit' })
    for (let i = 0; i < 200; i++) { if (existsSync(socket) && await call({ action: 'check' }).catch(() => null)) return; await sleep(25) }
    throw new Error('the helper did not start')
  }
  const stop = () => new Promise(done => { child.once('exit', done); child.kill() })
  ctx.onTestFinished(async () => { await stop(); terminal.close(); rmSync(root, { recursive: true, force: true }) })
  const call = (said, body) => new Promise((done, fail) => {
    let text = ''
    const link = createConnection(socket, () => { link.write(JSON.stringify(said) + '\n'); if (body) link.write(body); if (said.half) link.end() })
    link.on('data', part => { text += part }).on('end', () => { try { done(JSON.parse(text)) } catch (error) { fail(error) } }).on('error', fail)
  })
  const settled = async () => {
    for (let i = 0; i < 400; i++) { const { last } = await call({ action: 'check' }); if (last && !['installing', 'trying'].includes(last.state)) return last; await sleep(25) }
    throw new Error('it did not end')
  }
  await begin()
  return { at, page, socket, call, settled, begin, stop, current: () => readlinkSync(at('opt/dayside/current')), left: () => readdirSync(at('opt/dayside')).filter(name => name.startsWith('.update-')) }
}

function packed(ctx, { key = ours, target = 'den', builtAt = 100, ready = true, text = 'a' } = {}) {
  const dir = mkdtempSync('/tmp/pkg-')
  ctx.onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'dayside-device.py'), INSTALLER + (ready ? '' : '# NOTREADY\n'))
  writeFileSync(join(dir, 'text'), text)
  execFileSync('tar', ['-cf', join(dir, 'p.tar'), '-C', dir, './dayside-device.py', './text'], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
  const body = readFileSync(join(dir, 'p.tar')), digest = createHash('sha256').update(body).digest('hex')
  const statement = JSON.stringify({ target, digest, size: body.length, builtAt })
  return { body, release: digest.slice(0, 16), said: { action: 'install', statement, signature: sign('sha256', Buffer.from(statement), key.privateKey).toString('base64') } }
}

it('installs a signed package, and goes back to the one before when asked', async ctx => {
  const den = await machine(ctx), { said, body, release } = packed(ctx)
  expect(await den.call(said, body)).toEqual({ ok: true, release })
  expect(await den.settled()).toMatchObject({ state: 'running', release })
  expect(den.current()).toBe('releases/' + release)
  expect(den.left()).toEqual([])
  expect(await den.call({ action: 'back' })).toEqual({ ok: true, release: 'first' })
  await den.settled()
  expect(den.current()).toBe('releases/first')
})

it.for([
  ['another key', { key: theirs }, /not signed/], ['another machine', { target: 'office' }, /is for office/],
  ['a machine that is not ready', { ready: false }, /missing packages/],
  ['a description changed after signing', {}, /not signed/, said => { said.statement = said.statement.replace('100', '999') }],
  ['no signature', {}, /not signed/, said => { delete said.signature }],
  ['other bytes than were signed', {}, /not the one that was signed/, (_said, body) => { body[600] ^= 1 }],
  ['a download that stops', {}, /stopped halfway/, said => { said.half = true }, 1000],
])('installs nothing: %s', async ([, options, reason, spoil = () => {}, bytes], ctx) => {
  const den = await machine(ctx), { said, body } = packed(ctx, options)
  spoil(said, body)
  expect((await den.call(said, body.subarray(0, bytes))).error).toMatch(reason)
  expect(den.current()).toBe('releases/first')
  expect(den.left()).toEqual([])
})

it('refuses a package older than the one that runs', async ctx => {
  const den = await machine(ctx), now = packed(ctx, { builtAt: 200 }), old = packed(ctx, { builtAt: 199, text: 'b' })
  await den.call(now.said, now.body)
  await den.settled()
  expect((await den.call(old.said, old.body)).error).toMatch(/older/)
})

it.for([['the page does not come up', { healthy: false }], ['the station is not reached', { station: false }]])('goes back when %s', async ([, broken], ctx) => {
  const den = await machine(ctx), good = packed(ctx), bad = packed(ctx, { text: 'b' })
  await den.call(good.said, good.body)
  await den.settled()
  Object.assign(den.page, broken)
  await den.call(bad.said, bad.body)
  expect(await den.settled()).toMatchObject({ state: 'refused', release: bad.release, error: expect.stringMatching(/Went back/) })
  expect(den.current()).toBe('releases/' + good.release)
  // Going back once more must not bring the broken one.
  expect(await den.call({ action: 'back' })).toMatchObject({ release: 'first' })
  await den.settled()
})

it('takes one update at a time, and a restart in the middle does not leave a broken release', async ctx => {
  const den = await machine(ctx, { wait: 2 }), bad = packed(ctx), next = packed(ctx, { text: 'b' })
  den.page.healthy = false
  await den.call(bad.said, bad.body)
  expect((await den.call(next.said, next.body)).error).toMatch(/going on/)
  for (let i = 0; i < 200 && (await den.call({ action: 'check' })).last.state !== 'trying'; i++) await sleep(10)
  await den.stop()
  await den.begin()
  expect((await den.settled()).error).toMatch(/Went back/)
  expect(den.current()).toBe('releases/first')
})

it('does nothing else as root', async ctx => {
  const den = await machine(ctx)
  for (const action of ['setup', 'run', null]) expect(await den.call({ action })).toEqual({ ok: false, error: 'unknown action' })
})

/** From the operator's command to the helper, with the station between them played here. */
function carried(ctx, den, { key = ours, text } = {}) {
  const { body } = packed(ctx, { text }), kept = []
  const device = updates({ socket: den.socket, fetch: async () => new Response(Buffer.concat(kept)) })
  return update({ id: 'den-tv', pause: () => sleep(20), last: () => device.last(),
    prepare: async () => ({ bytes: body, ...signed({ bytes: body, target: 'den', key: key.privateKey }) }),
    put: vi.fn(async (_digest, at, part) => { kept.push(part); return { ok: true, size: at + part.length } }),
    send: (_action, params) => device.update(params).then(result => ({ state: 'done', result }), error => ({ state: 'failed', error: error.message })) })
}

it('carries a package from the command to the machine and says how it went', async ctx => {
  const den = await machine(ctx)
  const done = await carried(ctx, den)
  expect(done).toMatchObject({ id: 'den-tv', ok: true, state: 'running' })
  expect(den.current()).toBe('releases/' + done.release)
  expect(await carried(ctx, den, { key: theirs, text: 'b' })).toMatchObject({ ok: false, state: 'failed', error: expect.stringMatching(/not signed/) })
  den.page.healthy = false
  expect(await carried(ctx, den, { text: 'c' })).toMatchObject({ ok: false, state: 'refused', error: expect.stringMatching(/Went back/) })
  expect(den.current()).toBe('releases/' + done.release)
})

it('hears a refusal although the package is still coming', async ctx => {
  const den = await machine(ctx)
  async function* endless() { for (let i = 0; i < 200; i++) yield Buffer.alloc(1 << 20) }
  const device = updates({ socket: den.socket, fetch: async () => ({ ok: true, body: endless() }) })
  await expect(device.update({ statement: JSON.stringify({ digest: 'x' }), signature: 'AAAA' })).rejects.toThrow(/not signed/)
  expect(updates({ socket: den.at('none'), fetch: null }).ready).toBe(false)
  expect(await updates({ socket: den.at('none'), fetch: null }).last()).toBe(undefined)
})

it('goes on where the station stopped, and gives up when it takes nothing', async () => {
  const bytes = Buffer.from('abcdef'), last = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue({ state: 'running', release: 'r', at: 1 })
  const put = vi.fn().mockResolvedValueOnce({ ok: false, error: 'not_next', size: 3 }).mockResolvedValue({ ok: true, size: 6 })
  const options = { id: 'a', prepare: async () => ({ bytes, statement: '{"digest":"d"}', signature: 's' }), pause: async () => {}, send: async () => ({ state: 'no_answer' }), last }
  expect(await update({ ...options, put })).toMatchObject({ ok: true })
  expect(put.mock.calls.map(([, at]) => at)).toEqual([0, 3])
  await expect(update({ ...options, put: async () => ({ ok: false, error: 'operator_required' }) })).rejects.toThrow(/operator_required/)
})

it('builds only what is pushed, and signs only with the right kind of key', () => {
  const git = (answers, fails = null) => (...args) => { if (args[0] === fails) throw new Error(); return answers[args[0]] ?? '' }
  expect(pushedCommit('.', git({ 'rev-parse': 'c1' }))).toBe('c1')
  expect(() => pushedCommit('.', git({ status: ' M a' }))).toThrow(/not committed/)
  expect(() => pushedCommit('.', git({ 'rev-parse': 'c1' }, 'merge-base'))).toThrow(/not pushed/)
  const pem = key => () => key.privateKey.export({ type: 'pkcs8', format: 'pem' })
  expect(signingKey({ DAYSIDE_SIGNING_PROJECT_ID: 'p' }, pem(ours)).type).toBe('private')
  expect(() => signingKey({ DAYSIDE_SIGNING_PROJECT_ID: 'p' }, pem(generateKeyPairSync('ed25519')))).toThrow(/P-256/)
  expect(() => signingKey({}, pem(ours))).toThrow(/DAYSIDE_SIGNING_PROJECT_ID/)
})
