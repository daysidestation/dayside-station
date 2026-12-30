// A teacher calls a piano: the real two pages, a real peer connection, and the real lease, ring and routes between
// them. The piano is a fake MIDI instrument that sends back every note it is given, as the real one does. No device
// is touched.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { resolve as absolute } from 'node:path'
import { test, expect, chromium } from '@playwright/test'
import { build as bundle } from 'esbuild'
import { sassPlugin } from './sassText.mjs'
import express from 'express'
import { WebSocketServer } from 'ws'
import { CallLeaseService } from '../../../__capabilities/calling/server/application/CallLeaseService.mjs'
import { createHomelineRouter } from '../../../__app_modules/household/homeline/server/api/homeline.mjs'
import { createPianoLessonCalls } from '../../../__app_modules/learning/piano/server/composition/lesson-calls.mjs'

let server, origin, browser, lease, settings, woken
const sockets = new Map()

test.beforeAll(async () => {
  const { outputFiles } = await bundle({
    stdin: { resolveDir: absolute('frontend'), loader: 'jsx', contents: `
      import '@mantine/core/styles.css'
      import React, { useEffect, useState } from 'react'
      import { createRoot } from 'react-dom/client'
      import { PianoMidiProvider, usePianoMidi } from '../__app_modules/learning/piano/browser/PianoKiosk/PianoMidiContext.jsx'
      import { PianoLessonCall } from '../__app_modules/learning/piano/browser/lessonCall/PianoLessonCall.jsx'
      import { PianoTutor } from '../__app_modules/learning/piano/browser/lesson-call.mjs'
      import { MantineProvider } from '@mantine/core'
      import { MemoryRouter } from 'react-router-dom'
      import InstructApp from '../__app_modules/learning/instruct/browser/InstructApp.jsx'
      const post = path => input => fetch('/lesson/' + path, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }).then(r => r.json())
      const calls = { start: post('start'), ring: post('ring'), end: post('end') }
      function Heard() { const { subscribe } = usePianoMidi(); useEffect(() => subscribe(e => (window.heard ??= []).push([e.type, e.note])), [subscribe]); return <p>Piano menu</p> }
      const tablet = location.pathname === '/den-tablet'
      if (tablet) window.__DAYSIDE_DEVICE_ID = 'den-tablet'
      createRoot(document.getElementById('app')).render(tablet
        ? <PianoMidiProvider><div className="piano-app" style={{ position: 'relative', height: '100vh', background: '#111', color: '#fff' }}>
            <PianoLessonCall deviceId="den-tablet"><Heard /></PianoLessonCall></div></PianoMidiProvider>
        : <MantineProvider><MemoryRouter initialEntries={['/instruct?view=live']}><InstructApp api={{ sessions: async () => ({ sessions: [] }), calls: { ...calls, Tutor: PianoTutor,
            pianos: async () => ({ pianos: [{ id: 'den-tablet', name: 'Den Piano', location: 'Den', answer: 'ask', busy: false }] }) } }} /></MemoryRouter></MantineProvider>)
    ` },
    alias: { '@shared-contracts': absolute('shared/contracts'), '@shared-interaction': absolute('shared/interaction'), '@': absolute('frontend/src'), react: absolute('frontend/node_modules/react'),
      'react-dom': absolute('frontend/node_modules/react-dom'), '@mantine': absolute('frontend/node_modules/@mantine') },
    nodePaths: [absolute('frontend/node_modules')],
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    loader: { '.js': 'jsx', '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.mp3': 'dataurl', '.png': 'dataurl' }, plugins: [sassPlugin()],
    jsx: 'automatic', write: false, bundle: true, minify: true, outdir: '/out',
  })
  const file = end => outputFiles.find(f => f.path.endsWith(end))?.text ?? ''
  const app = express()
  app.use(express.json(), (req, _res, next) => { req.isLocal = true; next() })
  app.get('/app.js', (_req, res) => res.type('js').send(file('.js')))
  app.get('/app.css', (_req, res) => res.type('css').send(file('.css')))
  app.post('/lesson/start', async (req, res) => {
    const { deviceId, attemptId, peerId } = req.body
    const { kind, body } = await lease.reserve({ deviceId, attemptId, phonePeerId: peerId, kind: 'lesson', callerId: 'teacher', detail: { name: 'Jordan', answer: settings.lessonCalls } })
    res.json(kind === 'ok' ? { callId: body.callId, attemptId, topic: body.topic, peerId, credential: body.phoneCredential } : { error: 'Busy' })
  })
  app.post('/lesson/ring', async (req, res) => {
    const { kind, body } = await lease.wake(req.body.callId, 'teacher')
    res.json(kind === 'ok' ? { answered: true } : { answered: false, reason: body?.declined ? 'declined' : body?.error })
  })
  app.post('/lesson/end', async (req, res) => { await lease.end(req.body.callId, 'teacher', 'instructor_left'); res.json({ ended: true }) })
  app.use('/api/v1/homeline', (req, res, next) => createHomelineRouter({ leaseService: lease })(req, res, next))
  app.use('/api', (_req, res) => res.json({}))
  app.get(/.*/, (_req, res) => res.type('html').send('<!doctype html><link rel=stylesheet href=/app.css><body style="margin:0"><div id=app></div><script src=/app.js></script>'))
  server = createServer(app)
  // The part of the station's live connection a call uses: authorize, check, pass on.
  new WebSocketServer({ server }).on('connection', socket => {
    const id = randomUUID()
    sockets.set(id, socket)
    socket.on('close', () => { sockets.delete(id); lease.disconnect(id) })
    socket.on('message', raw => {
      const message = JSON.parse(raw)
      if (message.type === 'homeline-authorize') {
        return socket.send(JSON.stringify({ type: 'homeline-authorize-ack', topic: message.topic, ...lease.authorize({ ...message, clientId: id }) }))
      }
      if (!String(message.topic).startsWith('homeline-call:')) return
      const checked = lease.validateSignal(id, message)
      if (!checked.ok) return
      for (const [other, to] of sockets) if (lease.canSubscribe(other, message.topic)) to.send(JSON.stringify(checked.message))
    })
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  origin = `http://localhost:${server.address().port}`
  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] })
})
test.afterAll(async () => { await browser?.close(); server?.closeAllConnections(); server?.close() })

let context
test.beforeEach(async () => {
  settings = { lessonCalls: 'drop-in', screensaver: { deviceId: 'den-tablet' } }
  woken = []
  context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await context.addInitScript(() => {
    const tablet = location.pathname === '/den-tablet'
    window.sent = []
    const input = { id: 'in', name: 'Test Keys', type: 'input', state: 'connected', connection: 'open', onmidimessage: null, open: async () => input, close: async () => input, addEventListener() {}, removeEventListener() {} }
    const deliver = data => input.onmidimessage?.({ data: new Uint8Array(data), timeStamp: performance.now() })
    const output = { id: 'out', name: 'Test Keys', type: 'output', state: 'connected', connection: 'open', open: async () => output, close: async () => output, clear() {},
      send(data) { const bytes = [...data]; window.sent.push(bytes); if ((bytes[0] & 0xe0) === 0x80) setTimeout(() => deliver(bytes), 100) } }
    window.press = deliver
    navigator.requestMIDIAccess = async () => ({ inputs: new Map([['in', input]]), outputs: new Map(tablet ? [['out', output]] : []), onstatechange: null, addEventListener() {}, removeEventListener() {} })
  })
  const scheduler = { after: (ms, run) => { const t = setTimeout(run, ms); return () => clearTimeout(t) }, wait: ms => new Promise(done => setTimeout(done, ms)) }
  const deviceService = { get: id => (id === 'den-tablet' ? { getState: async () => ({}), setScreen: async on => { woken.push(on) } } : null),
    listDevices: () => [{ id: 'den-tablet', name: 'Den Piano' }] }
  const lessons = createPianoLessonCalls({ configService: { getHouseholdAppConfig: () => settings, reloadHouseholdAppConfig() {} }, deviceService, scheduler, logger: { info() {}, warn() {}, debug() {} },
    broadcast: message => { for (const socket of sockets.values()) socket.send(JSON.stringify(message)) } })
  lease = new CallLeaseService({ kinds: { lesson: lessons.kind }, deviceService, wakeAndLoadService: { execute: async () => { throw new Error('a lesson never loads the page') } },
    logger: { info() {}, warn() {} }, clock: { now: () => Date.now() }, scheduler,
    identityIssuer: { newCallId: randomUUID, newDispatchId: randomUUID, newTvPeerId: randomUUID, newCredential: randomUUID } })
})
test.afterEach(() => context.close())

async function open() {
  const tablet = await context.newPage()
  await tablet.goto(origin + '/den-tablet')
  await expect(tablet.getByText('Piano menu')).toBeVisible()
  const teacher = await context.newPage()
  await teacher.goto(origin + '/teacher')
  return { tablet, teacher }
}
const call = teacher => teacher.getByRole('button', { name: 'Call' }).click()
const lit = (page, label, note) => page.getByRole('group', { name: label }).locator(`[data-note="${note}"].active`)
const hears = page => page.evaluate(() => { const a = document.querySelector('audio'); return Boolean(a?.srcObject?.getAudioTracks().some(t => t.readyState === 'live' && !t.muted)) && !a.paused })

test('a teacher drops in: voice both ways, both keyboards shown, and their notes sound on the piano', async ({}, info) => {
  const { tablet, teacher } = await open()
  await call(teacher)
  await expect(teacher.getByText('On the line', { exact: true })).toBeVisible({ timeout: 20000 })
  await expect(tablet.getByRole('region', { name: 'Lesson with Jordan' })).toBeVisible()
  await expect(tablet.getByText('On the line', { exact: true })).toBeVisible()
  expect(woken).toEqual([true])
  for (const page of [teacher, tablet]) await expect.poll(() => hears(page), { timeout: 10000 }).toBe(true)

  // The teacher plays: their key lights here and there, and the piano is given the note.
  await teacher.evaluate(() => window.press([0x90, 60, 90]))
  await expect(lit(teacher, 'Your keys', 60)).toBeVisible()
  await expect(lit(tablet, "Jordan's keyboard", 60)).toBeVisible()
  await expect.poll(() => tablet.evaluate(() => window.sent.some(([s, n]) => (s & 0xf0) === 0x90 && n === 60))).toBe(true)
  // The piano sends it back, and nobody takes it for the learner's.
  await tablet.waitForTimeout(400)
  await expect(lit(tablet, 'Your keyboard', 60)).toHaveCount(0)
  await expect(lit(teacher, 'Keys played at the piano', 60)).toHaveCount(0)
  expect(await tablet.evaluate(() => window.heard ?? [])).toEqual([])

  // The learner plays: the teacher sees it.
  await tablet.evaluate(() => window.press([0x90, 64, 70]))
  await expect(lit(teacher, 'Keys played at the piano', 64)).toBeVisible()
  await expect(lit(tablet, 'Your keyboard', 64)).toBeVisible()
  await teacher.screenshot({ path: info.outputPath('teacher.png') })
  await tablet.screenshot({ path: info.outputPath('tablet.png') })

  // The camera is optional and can come and go during the call.
  await teacher.getByRole('button', { name: 'Show my face' }).click()
  await teacher.screenshot({ path: info.outputPath('teacher-face.png') })
  await expect.poll(() => tablet.evaluate(() => document.querySelector('video')?.videoWidth ?? 0), { timeout: 15000 }).toBeGreaterThan(0)
  await tablet.screenshot({ path: info.outputPath('tablet-face.png') })
  await tablet.getByRole('button', { name: 'Smaller' }).click()
  // Docked, the teacher's keys stay in sight.
  await expect(lit(tablet, "Jordan's keyboard", 60)).toBeInViewport({ ratio: 0.9 })
  await tablet.screenshot({ path: info.outputPath('tablet-small.png') })
  await teacher.getByRole('button', { name: 'Stop camera' }).click()
  await expect(tablet.locator('video')).toHaveCount(0)

  // Ending lets the held key go on the piano and closes both ends.
  await teacher.getByRole('button', { name: 'End call' }).click()
  await expect(tablet.getByRole('region', { name: 'Lesson with Jordan' })).toHaveCount(0)
  await expect.poll(() => tablet.evaluate(() => window.sent.some(([s, n, v]) => n === 60 && ((s & 0xf0) === 0x80 || v === 0)))).toBe(true)
  await expect(teacher.getByRole('button', { name: 'Call' })).toBeEnabled()
  expect(lease.hasActive('den-tablet')).toBe(false)
})

test('a piano that asks rings until someone answers, and can say not now', async ({}, info) => {
  settings.lessonCalls = 'ask'
  const { tablet, teacher } = await open()
  await call(teacher)
  await expect(tablet.getByText('Jordan is calling')).toBeVisible({ timeout: 10000 })
  await tablet.screenshot({ path: info.outputPath('ringing.png') })
  await tablet.getByRole('button', { name: 'Not now' }).click()
  await teacher.screenshot({ path: info.outputPath('choose.png') })
  await expect(teacher.getByText('Not now, they said.', { exact: false })).toBeVisible()
  await call(teacher)
  await tablet.getByRole('button', { name: 'Answer' }).click({ timeout: 10000 })
  await expect(teacher.getByText('On the line', { exact: true })).toBeVisible({ timeout: 20000 })
  await tablet.getByRole('button', { name: 'Leave' }).click()
  await expect(teacher.getByText('The call was ended at the piano.')).toBeVisible()
})

test('a reload at the piano comes back into the lesson, and a closed teacher tab ends it', async () => {
  const { tablet, teacher } = await open()
  await call(teacher)
  await expect(teacher.getByText('On the line', { exact: true })).toBeVisible({ timeout: 20000 })
  await tablet.reload()
  await expect(tablet.getByText('On the line', { exact: true })).toBeVisible({ timeout: 25000 })
  await expect(teacher.getByText('On the line', { exact: true })).toBeVisible()
  await teacher.close({ runBeforeUnload: true })
  await expect(tablet.getByRole('region', { name: 'Lesson with Jordan' })).toHaveCount(0, { timeout: 15000 })
})
