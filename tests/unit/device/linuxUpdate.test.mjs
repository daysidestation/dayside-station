import { execFileSync, spawn } from 'node:child_process'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { expect, it } from 'vitest'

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
    link.on('data', part => { text += part }).on('end', () => { try { done(JSON.parse(text)) } catch (error) { fail(error) } }).on('error', error => text || fail(error))
  })
  const settled = async () => {
    for (let i = 0; i < 400; i++) { const { last } = await call({ action: 'check' }); if (last && !['installing', 'trying'].includes(last.state)) return last; await sleep(25) }
    throw new Error('it did not end')
  }
  await begin()
  return { at, page, call, settled, begin, stop, current: () => readlinkSync(at('opt/dayside/current')), left: () => readdirSync(at('opt/dayside')).filter(name => name.startsWith('.update-')) }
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
