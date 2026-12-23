import { rmSync } from 'node:fs'
import { createServer } from 'node:http'

/**
 * Local commands for the window, over a Unix socket. There is no network port:
 * the socket's folder belongs to the device account, so only that account and
 * root can reach it.
 */
export function control(path, actions) {
  rmSync(path, { force: true })
  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 }, async (req, res) => {
    const reply = (code, data = {}) => {
      res.writeHead(code, { 'Content-Type': 'application/json', Connection: 'close' })
      res.end(JSON.stringify(data))
    }
    const name = req.url.slice(1)
    if (req.method === 'GET' && name === 'status') return reply(200, actions.status())
    if (req.method !== 'POST' || !['show', 'reload', 'desktop', 'close'].includes(name)) return reply(404)
    try {
      await actions[name]()
      reply(200, actions.status())
    } catch { reply(503) }
  })
  server.maxConnections = 8
  return server.listen(path)
}
