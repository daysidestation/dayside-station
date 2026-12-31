// A small station for the call tests: the pages' bundle, the event bus and the real lease between two real pages.
// Nothing here reaches a device.
import { randomUUID } from 'node:crypto'
import { resolve as absolute } from 'node:path'
import { build } from 'esbuild'
import { WebSocketServer } from 'ws'
import { CallLeaseService } from '../../../__capabilities/calling/server/application/CallLeaseService.mjs'
import { pageVisitKind, visitCallKind } from '../../../__app_modules/learning/instruct/server/application/visits.mjs'
import { sassPlugin, viteQueries } from './sassText.mjs'

export const BROWSER_ARGS = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required']

/** @returns {Promise<(end: string) => string>} the bundle's `.js` or `.css` */
export async function bundlePages(contents) {
  const { outputFiles } = await build({
    stdin: { resolveDir: absolute('frontend'), loader: 'jsx', contents },
    alias: { '@shared-contracts': absolute('shared/contracts'), '@shared-interaction': absolute('shared/interaction'), '@': absolute('frontend/src'), react: absolute('frontend/node_modules/react'),
      'react-dom': absolute('frontend/node_modules/react-dom'), '@mantine': absolute('frontend/node_modules/@mantine') },
    nodePaths: [absolute('frontend/node_modules')],
    banner: { js: 'globalThis.noFiles = () => ({});' },
    define: { 'import.meta.glob': 'noFiles', 'import.meta.url': 'location.href', 'import.meta.env': '{}', 'import.meta.hot': 'undefined', 'process.env.NODE_ENV': '"development"' },
    loader: { '.js': 'jsx', '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.mp3': 'dataurl', '.png': 'dataurl' }, plugins: [viteQueries(), sassPlugin()],
    jsx: 'automatic', write: false, bundle: true, minify: true, external: ['/fonts/*', '/api/*'], outdir: '/out',
  })
  return end => outputFiles.find(f => f.path.endsWith(end))?.text ?? ''
}

const hears = (lease, id, socket, topic) => socket.asked.has(topic) && lease.canSubscribe(id, topic)

/** `lease()` is the one of the running test. `heard` sees what the lease accepted, and `drops` loses a message. */
export function serveCallBus(server, { sockets, lease, heard = () => {}, dropsRaw = () => false, drops = () => false }) {
  new WebSocketServer({ server }).on('connection', socket => {
    const id = randomUUID()
    sockets.set(id, socket)
    socket.asked = new Set()
    socket.on('close', () => { sockets.delete(id); lease().disconnect(id) })
    socket.on('message', raw => {
      const message = JSON.parse(raw)
      if (message.type === 'homeline-authorize') {
        return socket.send(JSON.stringify({ type: 'homeline-authorize-ack', topic: message.topic, ...lease().authorize({ ...message, clientId: id }) }))
      }
      if (message.type === 'bus_command') {
        // As the station does: a call topic asked for before its credential is dropped, without a word.
        for (const topic of message.topics) {
          if (message.action !== 'subscribe') socket.asked.delete(topic)
          else if (!topic.startsWith('homeline-call:') || lease().canSubscribe(id, topic)) socket.asked.add(topic)
        }
        return
      }
      if (!String(message.topic).startsWith('homeline-call:')) return
      if (dropsRaw(message)) return
      const checked = lease().validateSignal(id, message)
      if (checked.ok) heard(checked.message)
      if (checked.reply) return socket.send(JSON.stringify(checked.reply))
      if (!checked.ok || drops(message)) return
      for (const [other, to] of sockets) if (hears(lease(), other, to, message.topic)) to.send(JSON.stringify(checked.message))
    })
  })
}

export function createCallLease({ sockets, devices, open }) {
  const wait = ms => new Promise(done => setTimeout(done, ms))
  const lease = new CallLeaseService({ notify: message => {
    for (const [id, socket] of sockets) if (hears(lease, id, socket, message.topic)) socket.send(JSON.stringify(message))
  }, kinds: { visit: visitCallKind, 'page-visit': pageVisitKind({ wait, wakeScreen: async () => {},
    announce: (id, message) => { for (const socket of sockets.values()) socket.send(JSON.stringify({ topic: `homeline:${id}`, ...message })) } }) },
  deviceService: { get: id => (devices.includes(id) ? { getState: async () => ({ power: 'on', content: null }) } : null) },
  wakeAndLoadService: { execute: async (_id, query) => { await open?.(query); return { ok: true } } },
  logger: { info() {}, warn() {} }, clock: { now: () => Date.now() },
  scheduler: { after: (ms, run) => { const t = setTimeout(run, ms); return () => clearTimeout(t) }, wait },
  identityIssuer: { newCallId: randomUUID, newDispatchId: randomUUID, newTvPeerId: randomUUID, newCredential: randomUUID } })
  return lease
}

/** The routes Instruct's page places and keeps a call with. `kindOf(deviceId)` says how that device is called. */
export function lessonRoutes(app, { lease, detail, holdResume = async () => {}, kindOf = deviceId => (deviceId === 'gym' ? 'page-visit' : 'visit') }) {
  app.post('/lesson/start', async (req, res) => {
    const { deviceId, attemptId, peerId } = req.body
    const { kind, body } = await lease().reserve({ deviceId, attemptId, phonePeerId: peerId, kind: kindOf(deviceId), callerId: 'teacher', detail: detail() })
    res.json(kind === 'ok' ? { callId: body.callId, attemptId, topic: body.topic, peerId, credential: body.phoneCredential, detail: detail() } : { error: 'Busy' })
  })
  app.post('/lesson/ring', async (req, res) => {
    const { kind, body } = await lease().wake(req.body.callId, 'teacher')
    res.json(kind === 'ok' ? { answered: true } : { answered: false, reason: body?.declined ? 'declined' : body?.error })
  })
  app.post('/lesson/resume', async (req, res) => {
    const { body } = lease().resume(req.body.callId, 'teacher')
    await holdResume()
    res.json(body ? { ...body, peerId: body.phonePeerId, credential: body.phoneCredential } : { error: 'Ended' })
  })
  app.post('/lesson/leaving', (req, res) => res.json(lease().leaving(req.body.callId, 'teacher', req.body.credential)))
  app.post('/lesson/end', async (req, res) => { await lease().end(req.body.callId, 'teacher', 'instructor_left'); res.json({ ended: true }) })
}

export const POST_JS = "path => input => fetch('/lesson/' + path, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }).then(r => r.json())"
export const PAGE = '<!doctype html><link rel=stylesheet href=/app.css><body style="margin:0"><div id=app></div><script src=/app.js></script>'
