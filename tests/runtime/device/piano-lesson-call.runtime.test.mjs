// A teacher calls a piano: the real two pages, a real peer connection, and the real lease, ring and routes between
// them. The piano is a fake MIDI instrument that sends back every note it is given, as the real one does. No device
// is touched.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { resolve as absolute } from 'node:path'
import { test, expect, chromium } from '@playwright/test'
import { build as bundle } from 'esbuild'
import { sassPlugin, viteQueries } from './sassText.mjs'
import express from 'express'
import { WebSocketServer } from 'ws'
import { CallLeaseService } from '../../../__capabilities/calling/server/application/CallLeaseService.mjs'
import { createHomelineRouter } from '../../../__app_modules/household/homeline/server/api/homeline.mjs'
import { createPianoLessonCalls } from '../../../__app_modules/learning/piano/server/composition/lesson-calls.mjs'

let server, origin, browser, lease, settings, woken
const sockets = new Map()
const asked = []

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
      const calls = { start: post('start'), resume: post('resume'), ring: post('ring'), leaving: post('leaving'), end: post('end') }
      import { useStudentVideo, useStudentView } from '../__app_modules/learning/piano/browser/studentView.js'
      const bar = (n, notes) => '<measure number="' + n + '">' + (n === 1 ? '<attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>' : '')
        + notes.map(step => '<note><pitch><step>' + step + '</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>').join('') + '</measure>'
      const tune = '<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">'
        + Array.from({ length: 12 }, (_, i) => bar(i + 1, ['C', 'E', 'G', 'E'])).join('') + '</part></score-partwise>'
      function Open() {
        const [view, setView] = useState(null)
        useEffect(() => { window.open_ = setView }, [])
        useStudentView('screen', { title: 'Piano menu' })
        useStudentView('page', view?.page ?? null, tune)
        useStudentView('drill', view?.drill ?? null, tune)
        return null
      }
      function Film() {
        const [on, setOn] = useState(false), [el, setEl] = useState(null)
        useEffect(() => { window.film_ = setOn }, [])
        useStudentVideo(el, { contentId: 'files:lesson.webm', title: 'Lesson 3' }, { play: () => el.play(), pause: () => el.pause(), seek: to => { el.currentTime = to } })
        return on ? <video id="film" ref={setEl} src="/lesson.webm" muted loop autoPlay style={{ width: 300 }} /> : null
      }
      function Heard() { const { subscribe } = usePianoMidi(); useEffect(() => subscribe(e => (window.heard ??= []).push([e.type, e.note])), [subscribe]); return <p>Piano menu</p> }
      const tablet = location.pathname === '/den-tablet'
      if (tablet) window.__DAYSIDE_DEVICE_ID = 'den-tablet'
      createRoot(document.getElementById('app')).render(tablet
        ? <PianoMidiProvider><div className="piano-app" style={{ position: 'relative', height: '100vh', background: '#111', color: '#fff' }}>
            <PianoLessonCall deviceId="den-tablet"><Heard /><Open /><Film /></PianoLessonCall></div></PianoMidiProvider>
        : <MantineProvider><MemoryRouter initialEntries={['/instruct?view=live']}><InstructApp api={{ sessions: async () => ({ sessions: [] }), calls: { ...calls, Tutor: PianoTutor,
            places: async () => ({ places: [{ id: 'den-tablet', name: 'Den Piano', location: 'Den', answer: 'ask', kind: 'piano', busy: false, people: [{ id: 'learner-1', name: 'Alex' }] }] }) } }} /></MemoryRouter></MantineProvider>)
    ` },
    alias: { '@shared-contracts': absolute('shared/contracts'), '@shared-interaction': absolute('shared/interaction'), '@': absolute('frontend/src'), react: absolute('frontend/node_modules/react'),
      'react-dom': absolute('frontend/node_modules/react-dom'), '@mantine': absolute('frontend/node_modules/@mantine') },
    nodePaths: [absolute('frontend/node_modules')],
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    loader: { '.js': 'jsx', '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.mp3': 'dataurl', '.png': 'dataurl' }, plugins: [viteQueries(), sassPlugin()],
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
  app.post('/lesson/resume', (req, res) => {
    const { body } = lease.resume(req.body.callId, 'teacher')
    res.json(body ? { ...body, peerId: body.phonePeerId, credential: body.phoneCredential } : { error: 'Ended' })
  })
  app.post('/lesson/leaving', (req, res) => res.json(lease.leaving(req.body.callId, 'teacher', req.body.credential)))
  app.post('/lesson/end', async (req, res) => { await lease.end(req.body.callId, 'teacher', 'instructor_left'); res.json({ ended: true }) })
  app.use('/api/v1/homeline', (req, res, next) => createHomelineRouter({ leaseService: lease })(req, res, next))
  // What the piano says is open, as the station answers it. Asked again with `since`, it waits like the station does.
  app.get('/api/v1/device/den-tablet/activities', (req, res) => setTimeout(() => res.json({ version: 1, deviceId: 'den-tablet', revision: 1, observedAt: Date.now(), lastContactAt: Date.now(), status: { reachable: true },
    activities: [{ id: 'v', schema: 'media.playback', version: 1, label: 'Video', primary: true, activatedAt: Date.now(),
      payload: { sessionId: 's', state: 'playing', position: 90, currentItem: { contentId: 'files:lesson.webm', format: 'video', title: 'Lesson 3', album: 'Unit 2', duration: 300 },
        queue: { items: [], currentIndex: -1, upNextCount: 0 }, config: { shuffle: false, repeat: 'off', shader: null, volume: 50 }, meta: { ownerId: 'den-tablet', updatedAt: new Date().toISOString() } },
      progress: [{ key: 'playback', kind: 'elapsed', unit: 'seconds', direction: 'up', current: 90, total: 300, rate: 1, advancing: true }] }] }), req.query.since ? 5000 : 0))
  app.get('/lesson.webm', (_req, res) => res.sendFile(absolute('tests/_fixtures/media/video/school-checkpoint.webm'), { dotfiles: 'allow' }))
  app.get('/api/v1/info/files/lesson.webm', (_req, res) => res.json({ mediaUrl: '/lesson.webm', mediaType: 'video' }))
  app.use('/api', (req, res) => { asked.push(req.originalUrl); res.json({}) })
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
    window.cameras = 0
    const media = navigator.mediaDevices, openMedia = media.getUserMedia.bind(media)
    media.getUserMedia = wanted => {
      if (wanted.video) window.cameras += 1
      return openMedia(wanted)
    }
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
  lease = new CallLeaseService({ notify: message => {
    for (const [id, socket] of sockets) if (lease.canSubscribe(id, message.topic)) socket.send(JSON.stringify(message))
  }, kinds: { lesson: lessons.kind }, deviceService, wakeAndLoadService: { execute: async () => { throw new Error('a lesson never loads the page') } },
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
const call = teacher => teacher.getByRole('button', { name: 'Call Den Piano' }).click()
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

  // The teacher's keys have a colour of their own, the same on both ends.
  const colour = (page, label, note) => lit(page, label, note).evaluate(key => getComputedStyle(key).backgroundColor)
  expect(await colour(tablet, "Jordan's keyboard", 60)).not.toBe(await colour(tablet, 'Your keyboard', 64))
  expect(await colour(teacher, 'Keys played at the piano', 64)).toBe(await colour(tablet, 'Your keyboard', 64))

  // Either end sets how loud the teacher is at the piano, and both show it.
  const volume = page => page.evaluate(() => document.querySelector('audio').volume)
  await teacher.getByLabel('Your voice there').fill('50')
  await expect(tablet.getByLabel('Jordan’s voice')).toHaveValue('50')
  await expect.poll(() => volume(tablet)).toBeCloseTo(0.25)
  await tablet.getByLabel('Jordan’s voice').fill('80')
  await expect(teacher.getByLabel('Your voice there')).toHaveValue('80')
  await teacher.getByLabel('Their sound here').fill('50')
  await expect.poll(() => volume(teacher)).toBeCloseTo(0.25)
  await teacher.getByLabel('Your keys there').fill('50')
  await teacher.evaluate(() => window.press([0x90, 67, 90]))
  await expect.poll(() => tablet.evaluate(() => window.sent.some(([, n, v]) => n === 67 && v === 45))).toBe(true)
  await teacher.evaluate(() => window.press([0x80, 67, 0]))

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
  await expect(teacher.getByRole('button', { name: 'Call Den Piano' })).toBeEnabled()
  expect(lease.hasActive('den-tablet')).toBe(false)
})

test('the teacher\'s own piano stays out of their microphone, and their voice comes through', async () => {
  // A room with a sound in it, in place of the teacher's microphone: `room(level)` says how loud.
  await context.addInitScript(() => {
    if (location.pathname !== '/teacher') return
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext(), tone = audio.createOscillator(), level = audio.createGain(), out = audio.createMediaStreamDestination()
      level.gain.value = 0
      tone.connect(level).connect(out)
      tone.start()
      window.room = value => { level.gain.value = value }
      return out.stream
    }
  })
  const { tablet, teacher } = await open()
  await call(teacher)
  await expect(teacher.getByText('On the line', { exact: true })).toBeVisible({ timeout: 20000 })
  await expect.poll(() => hears(tablet), { timeout: 10000 }).toBe(true)
  await tablet.evaluate(async () => {
    const audio = new AudioContext(), meter = audio.createAnalyser(), wave = new Float32Array(meter.fftSize)
    await audio.resume()
    audio.createMediaStreamSource(document.querySelector('audio').srcObject).connect(meter)
    window.level = () => { meter.getFloatTimeDomainData(wave); return Math.sqrt(wave.reduce((sum, value) => sum + value * value, 0) / wave.length) }
  })
  const level = () => tablet.evaluate(() => window.level())
  const strike = () => teacher.evaluate(() => { window.press([0x90, 60, 90]); window.room(0.2) })
  const letGo = () => teacher.evaluate(() => { window.press([0x80, 60, 0]); window.room(0) })

  await strike()
  await teacher.waitForTimeout(600)
  for (let look = 0; look < 5; look += 1) { expect(await level()).toBeLessThan(0.02); await teacher.waitForTimeout(100) }
  // They speak over the note they hold.
  await teacher.evaluate(() => window.room(0.6))
  await expect.poll(level, { timeout: 5000 }).toBeGreaterThan(0.1)
  await letGo()
  await teacher.waitForTimeout(1500)
  // With their keys only lighting the learner's, the microphone is how they are heard.
  await teacher.getByRole('button', { name: 'Sounds on their piano' }).click()
  await strike()
  await expect.poll(level, { timeout: 5000 }).toBeGreaterThan(0.05)
})

test('the teacher follows what the learner has open, drawn from its data', async ({}, info) => {
  const { tablet, teacher } = await open()
  await call(teacher)
  const seen = teacher.getByRole('region', { name: 'What they see' })
  await expect(seen).toContainText('Piano menu', { timeout: 20000 })
  await tablet.evaluate(() => window.open_({ page: { title: 'Ode to Joy', from: 0, to: 7, at: { bar: 0, quarter: 0 } } }))
  await expect(seen).toContainText('Bars 1 to 8')
  const cursor = seen.locator('.piano-score-passage__cursor')
  await expect(cursor).toBeVisible({ timeout: 20000 })
  const place = async () => (await cursor.boundingBox())?.x
  const first = await place()
  await tablet.evaluate(() => window.open_({ page: { title: 'Ode to Joy', from: 0, to: 7, at: { bar: 0, quarter: 2 } } }))
  await expect.poll(place).toBeGreaterThan(first)
  await teacher.screenshot({ path: info.outputPath('sees-page.png') })
  // A drill on top of it: its own bars, the cursor on its note.
  await tablet.evaluate(() => window.open_({ page: { title: 'Ode to Joy', label: 'bars 5 to 6, right hand', from: 0, to: 7 }, drill: { from: 4, to: 5, cursor: 3, showCursor: true, wrong: null, hands: null, whole: true } }))
  await expect(seen).toContainText('bars 5 to 6, right hand')
  await expect(cursor).toBeVisible({ timeout: 20000 })
  await teacher.screenshot({ path: info.outputPath('sees-drill.png') })
  await tablet.evaluate(() => window.open_(null))
  await expect(seen).toContainText('Piano menu')
  await expect(seen.locator('svg')).toHaveCount(0)
})

test('a piano that asks rings until someone answers, and can say not now', async ({}, info) => {
  settings.lessonCalls = 'ask'
  const { tablet, teacher } = await open()
  await call(teacher)
  await expect(tablet.getByText('Jordan is calling')).toBeVisible({ timeout: 10000 })
  for (const page of [teacher, tablet]) await expect(page.locator('audio')).toHaveCount(0)
  const camera = teacher.getByRole('button', { name: 'Show my face' })
  await camera.evaluate(button => button.click())
  expect(await teacher.evaluate(() => window.cameras)).toBe(0)
  await expect(camera).toBeDisabled()
  await tablet.screenshot({ path: info.outputPath('ringing.png') })
  const answerRing = async (name, extra = {}) => {
    const callId = await teacher.evaluate(() => sessionStorage.getItem('calling.caller.callId'))
    const joined = tablet.waitForRequest(request => request.url().endsWith('/join-active'))
    await tablet.getByRole('button', { name }).click({ timeout: 10000 })
    expect((await joined).postDataJSON()).toEqual({ kind: 'lesson', callId, ...extra })
  }
  await answerRing('Not now', { decline: true })
  await teacher.screenshot({ path: info.outputPath('choose.png') })
  await expect(teacher.getByText('Not now, they said.', { exact: false })).toBeVisible()
  await call(teacher)
  await expect(tablet.getByRole('button', { name: 'Answer' })).toBeVisible({ timeout: 10000 })
  await answerRing('Answer')
  await expect(camera).toBeEnabled()
  await camera.click()
  await expect.poll(() => teacher.evaluate(() => window.cameras)).toBe(1)
  await expect(teacher.getByText('On the line', { exact: true })).toBeVisible({ timeout: 20000 })
  await tablet.getByRole('button', { name: 'Leave' }).click()
  await expect(teacher.getByText('The call was ended at the piano.')).toBeVisible()
})

test('a tutor returning while the piano is still ringing cannot open the camera', async () => {
  settings.lessonCalls = 'ask'
  const { tablet, teacher } = await open()
  await call(teacher)
  const answer = tablet.getByRole('button', { name: 'Answer' })
  await expect(answer).toBeVisible({ timeout: 10000 })
  await teacher.reload()
  const camera = teacher.getByRole('button', { name: 'Show my face' })
  await expect(camera).toBeVisible()
  await camera.evaluate(button => button.click())
  expect(await teacher.evaluate(() => window.cameras)).toBe(0)
  await answer.click()
  await expect(camera).toBeEnabled({ timeout: 20000 })
  await teacher.getByRole('button', { name: 'Unmute', exact: true }).click()
  await expect.poll(() => hears(tablet)).toBe(true)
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

test('a video waits when the teacher calls, and the teacher sees it and moves it', async ({}, info) => {
  const { tablet, teacher } = await open()
  const film = () => tablet.evaluate(() => { const v = document.getElementById('film'); return { paused: v.paused, at: v.currentTime, length: v.duration } })
  const copy = () => teacher.evaluate(() => { const v = document.querySelector('.student-video video'); return v && { paused: v.paused, at: v.currentTime, muted: v.muted, ready: v.readyState } })
  await tablet.evaluate(() => window.film_(true))
  await expect(tablet.locator('#film')).toBeVisible()
  await expect.poll(async () => (await film()).paused).toBe(false)
  asked.length = 0
  await call(teacher)
  await expect(teacher.getByText('On the line', { exact: true })).toBeVisible({ timeout: 20000 })
  await expect.poll(async () => (await film()).paused).toBe(true)
  await expect(teacher.getByRole('region', { name: 'What they see' })).toContainText('Lesson 3')
  await expect.poll(async () => (await copy())?.ready ?? 0, { timeout: 15000 }).toBeGreaterThan(0)
  const { length } = await film()
  await teacher.getByLabel('Place in the video').fill(String(Math.floor(length / 2)))
  await expect.poll(async () => Math.abs((await film()).at - Math.floor(length / 2))).toBeLessThan(0.5)
  await expect.poll(async () => Math.abs((await copy()).at - Math.floor(length / 2))).toBeLessThan(0.5)
  await teacher.screenshot({ path: info.outputPath('sees-video.png') })
  await tablet.screenshot({ path: info.outputPath('tablet-video.png') })
  await teacher.getByRole('group', { name: 'Their video' }).getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(async () => (await film()).paused).toBe(false)
  await expect.poll(async () => (await copy()).paused).toBe(false)
  expect((await copy()).muted).toBe(true)
  await teacher.getByRole('group', { name: 'Their video' }).getByRole('button', { name: 'Pause' }).click()
  await expect.poll(async () => (await film()).paused).toBe(true)
  // Looking is not watching: nothing asks the station to play it or to keep the place.
  expect(asked.filter(path => path.includes('/play'))).toEqual([])
  // Hanging up leaves it waiting.
  await teacher.getByRole('button', { name: 'End call' }).click()
  await expect(tablet.getByRole('region', { name: 'Lesson with Jordan' })).toHaveCount(0)
  await tablet.waitForTimeout(500)
  expect((await film()).paused).toBe(true)
})

test('before calling, the page says what is open at the piano and who is there', async ({}, info) => {
  const { teacher } = await open()
  const row = teacher.getByRole('listitem').filter({ hasText: 'Den Piano' })
  await expect(row).toContainText('Lesson 3')
  await expect(row).toContainText('Unit 2')
  await expect(row).toContainText('Alex')
  await expect(row).toContainText('of 5:00')
  await teacher.screenshot({ path: info.outputPath('places.png') })
  await teacher.setViewportSize({ width: 390, height: 800 })
  await teacher.screenshot({ path: info.outputPath('places-phone.png') })
})
