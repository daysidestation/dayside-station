import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { control } from '../../../__platforms/linux/terminal/control.mjs'

it('takes a few commands over a local socket and nothing else', async ctx => {
  const dir = mkdtempSync(join(tmpdir(), 'term-'))
  const socketPath = join(dir, 's')
  writeFileSync(socketPath, 'left behind by a crash')
  const actions = { status: () => ({ shown: true }), reload: vi.fn(), desktop: vi.fn(() => { throw new Error('no window') }), close: vi.fn(), sound: async () => ({ state: 'ok' }),
    'station/accept': async body => ({ paired: body.credentialId === 'screen.den' }) }
  const second = { status: () => ({ shown: false }), reload: vi.fn(), 'station/check': async () => ({ paired: false }) }
  const server = control(socketPath, actions, { second })
  ctx.onTestFinished(() => { server.close(); server.closeAllConnections(); rmSync(dir, { recursive: true }) })
  await once(server, 'listening')
  const call = (method, path, input) => new Promise((done, fail) => request({ socketPath, method, path }, async res => {
    let body = ''
    for await (const chunk of res) body += chunk
    done([res.statusCode, JSON.parse(body)])
  }).on('error', fail).end(input))
  expect(await call('GET', '/status')).toEqual([200, { shown: true }])
  expect(await call('POST', '/reload')).toEqual([200, { shown: true }])
  expect(actions.reload).toHaveBeenCalledOnce()
  expect((await call('POST', '/desktop'))[0]).toBe(503)
  expect(await call('POST', '/sound')).toEqual([200, { state: 'ok' }])
  expect(await call('POST', '/station/accept', '{"credentialId":"screen.den"}')).toEqual([200, { paired: true }])
  expect((await call('POST', '/station/accept', 'x'.repeat(5000)))[0]).toBe(503)
  // Another screen of this terminal, by name. Without one, the first is meant.
  expect(await call('POST', '/reload', '{"screen":"second"}')).toEqual([200, { shown: false }])
  expect(second.reload).toHaveBeenCalledOnce()
  expect(actions.reload).toHaveBeenCalledOnce()
  expect(await call('POST', '/station/check', '{"screen":"second"}')).toEqual([200, { paired: false }])
  for (const screen of ['third', '__proto__']) expect((await call('POST', '/reload', JSON.stringify({ screen })))[0]).toBe(404)
  for (const [method, path] of [['GET', '/reload'], ['POST', '/status'], ['POST', '/shell'], ['POST', '/__proto__']]) {
    expect((await call(method, path))[0]).toBe(404)
  }
})
