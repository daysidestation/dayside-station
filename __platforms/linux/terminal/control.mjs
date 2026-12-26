import { rmSync } from 'node:fs'
import { createServer } from 'node:http'

async function json(req) {
  let text = ''
  for await (const part of req) if ((text += part).length > 4096) throw new Error('too long')
  return text ? JSON.parse(text) : {}
}

/**
 * Local commands for the window, over a Unix socket. There is no network port:
 * the socket's folder belongs to the device account, so only that account and
 * root can reach it. `others` are the terminal's further screens: `{"screen": name}` in a command means one of them.
 */
export function control(path, first, others = {}) {
  rmSync(path, { force: true })
  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 }, async (req, res) => {
    const reply = (code, data = {}) => {
      res.writeHead(code, { 'Content-Type': 'application/json', Connection: 'close' })
      res.end(JSON.stringify(data))
    }
    const name = req.url.slice(1)
    if (req.method === 'GET' && name === 'status') return reply(200, first.status())
    if (req.method !== 'POST' || name === 'status') return reply(404)
    try {
      const { screen, ...body } = await json(req)
      const actions = screen === undefined ? first : Object.hasOwn(others, screen) ? others[screen] : null
      if (!actions || !Object.hasOwn(actions, name)) return reply(404)
      if (name.startsWith('station/')) return reply(200, await actions[name](body))
      const answer = await actions[name]()
      reply(200, name === 'sound' ? answer : actions.status())
    } catch { reply(503) }
  })
  server.maxConnections = 8
  return server.listen(path)
}
