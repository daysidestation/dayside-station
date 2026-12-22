import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'

export function control(secret, actions, port = 8765) {
  if (!/^[a-zA-Z0-9_-]{32,128}$/.test(secret)) throw new Error('Invalid control binding')
  const expected = Buffer.from('Bearer ' + secret)
  let capture
  const server = createServer({ maxHeaderSize:4096, requestTimeout:5000, headersTimeout:5000 }, async (req,res) => {
    res.setHeader('Cache-Control','no-store')
    const reply = (code, data = {}, type = 'application/json') => {
      res.writeHead(code, {'Content-Type':type, Connection:'close'})
      res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data))
    }
    const actual = Buffer.from(req.headers.authorization ?? '')
    if (actual.length !== expected.length || !timingSafeEqual(actual,expected)) return reply(401)
    if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) return reply(413)
    try {
      switch (req.method + ' ' + req.url) {
        case 'GET /status': return reply(200,actions.status())
        case 'POST /kiosk/reload':
          actions.reload()
          return reply(200,{ok:true})
        case 'GET /debug/screenshot': {
          if (capture) return reply(429)
          // A timed-out capture still owns the slot until the renderer settles.
          capture = Promise.resolve().then(actions.screenshot).finally(()=>{ capture = null })
          let timer
          try {
            const png = await Promise.race([capture,new Promise(resolve=>{
              timer = setTimeout(resolve,4000)
            })])
            if (!png?.length || png.length > 12 * 1024 * 1024) return reply(503)
            return reply(200,png,'image/png')
          } finally { clearTimeout(timer) }
        }
        default: return reply(404)
      }
    } catch { reply(503) }
  })
  server.maxConnections = 8
  server.setTimeout(6000)
  return server.listen(port,'127.0.0.1')
}
