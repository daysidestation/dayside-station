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
  const actions = { status: () => ({ shown: true }), reload: vi.fn(), desktop: vi.fn(() => { throw new Error('no window') }), close: vi.fn() }
  const server = control(socketPath, actions)
  ctx.onTestFinished(() => { server.close(); server.closeAllConnections(); rmSync(dir, { recursive: true }) })
  await once(server, 'listening')
  const call = (method, path) => new Promise((done, fail) => request({ socketPath, method, path }, async res => {
    let body = ''
    for await (const chunk of res) body += chunk
    done([res.statusCode, JSON.parse(body)])
  }).on('error', fail).end())
  expect(await call('GET', '/status')).toEqual([200, { shown: true }])
  expect(await call('POST', '/reload')).toEqual([200, { shown: true }])
  expect(actions.reload).toHaveBeenCalledOnce()
  expect((await call('POST', '/desktop'))[0]).toBe(503)
  for (const [method, path] of [['GET', '/reload'], ['POST', '/status'], ['POST', '/shell'], ['POST', '/__proto__']]) {
    expect((await call(method, path))[0]).toBe(404)
  }
})
