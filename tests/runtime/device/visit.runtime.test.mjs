// An instructor visits a screen in the house: the real two pages, a real peer connection and the real lease between
// them. The screen's content loader is a stand-in, so no device is touched.
import { createServer } from 'node:http'
import { test, expect, chromium } from '@playwright/test'
import express from 'express'
import { createHomelineRouter } from '../../../__app_modules/household/homeline/server/api/homeline.mjs'
import { BROWSER_ARGS, bundlePages, createCallLease, lessonRoutes, PAGE, POST_JS, serveCallBus } from './callStation.mjs'

let latestReport, stageNumber, holdResume, server, origin, browser, lease, context, tv, answer, blockIce, blockHeartbeat
const sockets = new Map()
const svg = (n, wide) => `<svg xmlns="http://www.w3.org/2000/svg" width="${wide}" height="1500" viewBox="0 0 1000 1500"><rect width="1000" height="1500" fill="hsl(${n * 40} 60% 80%)"/><text x="500" y="850" font-size="400" text-anchor="middle">${n}</text></svg>`

test.beforeAll(async () => {
  const file = await bundlePages(`
      import '@mantine/core/styles.css'
      import React, { useState } from 'react'
      import { createRoot } from 'react-dom/client'
      import { MantineProvider } from '@mantine/core'
      import { MemoryRouter } from 'react-router-dom'
      import InstructApp from '../__app_modules/learning/instruct/browser/InstructApp.jsx'
      import CallScreen from './src/composition/callScreen.jsx'
      import { stageProviders } from './src/composition/stageProviders.js'
      import { VisitDoor } from '../__app_modules/learning/instruct/browser/visit-door.mjs'
      import bus from './src/services/WebSocketService.js'
      import { CallStage, InCall, useCall, useCallHost } from '../__capabilities/calling/browser/session.mjs'
      function GymCard({ name, answered }) { const { answer, leave } = useCall(); return answered ? <aside>In the workout with {name}<button onClick={() => leave()}>Leave the call</button></aside> : <button onClick={answer}>Answer</button> }
      // An app that takes the call into its own page, for as long as it is open and has room.
      function GymApp() {
        const [now, set] = useState({ open: true, places: { main: true, compact: true }, canShell: true })
        window.setGym = change => set(before => ({ ...before, ...change }))
        return now.open ? <GymHost {...now} /> : null
      }
      function GymHost({ places, canShell }) {
        useCallHost({ app: 'fitness', places, canShell })
        return <InCall>{({ name, answered }) => <><GymCard name={name} answered={answered} /><CallStage className="gym-stage" /></>}</InCall>
      }
      window.installBrokenPicker = () => stageProviders.set('test.broken', {
        label: 'Broken picker', icon: () => null, Picker() { throw new Error('Picker failed') },
      })
      window.dropSocket = () => bus.disconnect()
      window.restoreSocket = () => bus.connect()
      window.socketReady = () => bus.getStatus().connected
      import { useDirectMedia } from '../__capabilities/calling/browser/session/useDirectMedia.js'
      import { useCallMessages } from '../__capabilities/calling/browser/session/useCallMessages.js'
      function Session({ session, end, stream }) {
        const media = useDirectMedia({ session, end, onEnd: reason => { window.ended = reason } })
        const messages = useCallMessages({ session, end })
        React.useEffect(() => {
          media.put('voice', stream.getAudioTracks()[0])
          media.put('camera', stream.getVideoTracks()[0])
          return media.listenDirect(message => { window.received = message })
        }, [media.put, media.listenDirect])
        React.useEffect(() => {
          const track = media.theirs.camera
          document.querySelector('video').srcObject = track ? new MediaStream([track]) : null
        }, [media.theirs.camera])
        window.call = { media, messages }
        return <video autoPlay muted />
      }
      window.startSession = async (session, end) => {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true })
        const root = createRoot(document.getElementById('app'))
        window.stopSession = () => { root.unmount(); stream.getTracks().forEach(track => track.stop()) }
        root.render(<Session session={session} end={end} stream={stream} />)
      }
      const post = ${POST_JS}
      const calls = { start: post('start'), resume: post('resume'), leaving: post('leaving'), ring: post('ring'), end: post('end'), Tutor: () => null,
        places: async () => ({ places: [{ id: 'den-tv', name: 'Den TV', location: 'Den', answer: 'ask', kind: 'screen', busy: false, people: [] }, { id: 'gym', name: 'Gym', location: 'Garage', answer: 'ask', kind: 'page', busy: false, people: [] }] }) }
      const screen = location.pathname === '/den-tv'
      if (screen) window.__DAYSIDE_DEVICE_ID = 'den-tv'
      const gym = location.pathname === '/gym'
      function Screen() { const [open, setOpen] = useState(true); return open ? <CallScreen device="den-tv" clear={() => setOpen(false)} /> : <p>Den TV menu</p> }
      if (location.pathname !== '/session') createRoot(document.getElementById('app')).render(<MantineProvider>{gym ? <main style={{ minHeight: '100vh', background: '#234', color: '#fff' }}><h1>Gym page</h1><VisitDoor activities={stageProviders} deviceId="gym">{location.search === '?app' && <GymApp />}</VisitDoor></main> : screen ? <React.StrictMode><Screen /></React.StrictMode>
        : <MemoryRouter initialEntries={['/instruct?view=live']}><InstructApp api={{ sessions: async () => ({ sessions: [] }), calls, stageProviders }} /></MemoryRouter>}</MantineProvider>)
    `)
  const app = express()
  app.use(express.json(), (req, _res, next) => { req.isLocal = true; next() })
  app.get('/app.js', (_req, res) => res.type('js').send(file('.js')))
  app.get('/app.css', (_req, res) => res.type('css').send(file('.css')))
  lessonRoutes(app, { lease: () => lease, detail: () => ({ name: 'Jordan', person: 'jordan', answer }), holdResume: () => holdResume?.() })
  app.use('/api/v1/homeline', (req, res, next) => createHomelineRouter({ leaseService: lease })(req, res, next))
  app.get('/api/v1/content/manifest/komga/B1', (_req, res) => res.json({ contentId: 'komga:B1', title: 'Issue 1', totalPages: 8, readingDirection: 'ltr', credits: [],
    pages: Array.from({ length: 8 }, (_, i) => ({ index: i + 1, url: `/api/v1/page/${i + 1}`, width: 1000, height: 1500, label: `Page ${i + 1}`, description: `Page ${i + 1}` })) }))
  const issue = { id: 'komga:B1', title: 'Issue 1', itemType: 'leaf', metadata: { parentTitle: 'Sample Comics' } }
  app.get('/api/v1/content/query/search', (_req, res) => res.json({ items: [issue, { id: 'komga:series:S', title: 'Sample Comics', itemType: 'container' }] }))
  app.get('/api/v1/list/komga/series:S', (_req, res) => res.json({ items: [issue] }))
  app.get('/api/v1/page/:n', (req, res) => res.type('svg').send(svg(Number(req.params.n), 1000)))
  app.get('/api/v1/static/img/users/:id', (_req, res) => res.type('svg').send('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" width="512" height="512"><rect width="9" height="9" fill="#7ab"/><circle cx="4.5" cy="3.5" r="2" fill="#fff"/><circle cx="4.5" cy="9" r="3.5" fill="#fff"/></svg>'))
  app.use('/api', (_req, res) => res.json({}))
  app.get(/.*/, (_req, res) => res.type('html').send(PAGE))
  server = createServer(app)
  serveCallBus(server, { sockets, lease: () => lease,
    dropsRaw: message => blockHeartbeat && message.type === 'heartbeat', drops: message => blockIce && message.type === 'candidate',
    heard: message => {
      if (message?.type === 'report') latestReport = message.payload
      if (message?.type === 'stage.now') stageNumber = message.payload.number
    } })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  origin = `http://localhost:${server.address().port}`
  browser = await chromium.launch({ args: BROWSER_ARGS })
})
test.afterAll(async () => { await browser?.close(); server?.closeAllConnections(); server?.close() })

test.beforeEach(async () => {
  latestReport = null; stageNumber = 0; holdResume = null; answer = 'ask'; tv = null; blockIce = false; blockHeartbeat = false
  context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  await context.addInitScript(() => {
    const media = navigator.mediaDevices, open = media.getUserMedia.bind(media)
    window.opened = 0
    window.cameras = 0
    window.peers = []
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(options) { super(options); window.peers.push(this) }
    }
    media.getUserMedia = wanted => {
      window.opened += 1
      if (wanted.video) window.cameras += 1
      return open(wanted)
    }
    window.directMessages = 0
    const send = RTCDataChannel.prototype.send
    RTCDataChannel.prototype.send = function (data) { window.directMessages += 1; return send.call(this, data) }
  })
  lease = createCallLease({ sockets, devices: ['den-tv', 'gym'], open: async query => {
    expect(query).toEqual({ open: 'visit/den-tv' })
    tv = await context.newPage()
    await tv.goto(origin + '/den-tv')
  } })
})
test.afterEach(() => context.close())

async function visit() {
  const teacher = await context.newPage()
  await teacher.setViewportSize({ width: 1440, height: 900 })
  await teacher.goto(origin + '/teacher')
  await teacher.getByRole('button', { name: /^Read together/ }).click()
  await teacher.getByLabel('Find a book').fill('sample')
  await teacher.getByRole('button', { name: 'Look inside' }).click()
  await teacher.getByRole('button', { name: 'Add Issue 1' }).click()
  await teacher.getByRole('button', { name: 'Call Den TV' }).click()
  await expect.poll(() => tv, { timeout: 20000 }).not.toBeNull()
  return teacher
}
const shown = page => page.getByTestId('document-reader-spread').getByRole('img')
const moving = (page, label) => page.getByLabel(label, { exact: true }).evaluate(async video => { const from = video.currentTime; await new Promise(done => setTimeout(done, 700)); return video.videoWidth > 0 && video.currentTime > from })

test('it rings with the camera off, then both see each other, and read a book together', async ({}, info) => {
  const joins = []
  context.on('request', request => { if (request.url().endsWith('/join-active')) joins.push(request) })
  const teacher = await visit()
  await expect(tv.getByRole('alertdialog', { name: 'Jordan is calling' })).toBeVisible({ timeout: 20000 })
  expect(joins).toHaveLength(1)
  await expect(teacher.getByText('Ringing. Someone there must press Answer')).toBeVisible({ timeout: 20000 })
  expect(await tv.evaluate(() => window.opened)).toBe(0)
  for (const page of [teacher, tv]) expect(await page.evaluate(() => window.cameras)).toBe(0)
  await expect(teacher.getByRole('button', { name: 'Show my face' })).toBeDisabled()
  await expect(teacher.getByRole('button', { name: 'Read', exact: true })).toBeEnabled()
  await tv.screenshot({ path: info.outputPath('ring.png') })
  // Answer has the focus: a television remote needs one press.
  await tv.keyboard.press('Enter')
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  await expect.poll(() => moving(teacher, 'Camera in Den TV'), { timeout: 20000 }).toBe(true)
  await expect.poll(() => moving(tv, 'Jordan'), { timeout: 20000 }).toBe(true)
  await teacher.screenshot({ path: info.outputPath('teacher-faces.png') })
  await tv.screenshot({ path: info.outputPath('faces.png') })
  // Without a picture the teacher's portrait takes its place, not the browser's own play button.
  const portrait = tv.locator('.call-video').first().getByRole('img', { includeHidden: true })
  await expect(portrait).toHaveCount(0)
  await teacher.getByRole('button', { name: 'Stop camera' }).click()
  await expect(portrait).toHaveAttribute('src', /users\/jordan/)
  await expect(tv.getByLabel('Jordan', { exact: true })).toBeHidden()
  await tv.screenshot({ path: info.outputPath('no-camera.png') })
  await teacher.getByRole('button', { name: 'Show my face' }).click()
  await expect.poll(() => moving(tv, 'Jordan'), { timeout: 20000 }).toBe(true)
  await expect(portrait).toHaveCount(0)

  await teacher.getByRole('button', { name: 'Read', exact: true }).click()
  for (const page of [teacher, tv]) await expect(shown(page).first()).toHaveAttribute('alt', 'Page 1', { timeout: 20000 })
  await teacher.keyboard.press('PageDown')
  const at = page => shown(page).first().getAttribute('alt')
  await expect.poll(() => at(teacher)).not.toBe('Page 1')
  await expect.poll(async () => (await shown(tv).evaluateAll(all => all.map(img => img.alt))).includes(await at(teacher))).toBe(true)
  await teacher.screenshot({ path: info.outputPath('teacher-book.png') })
  await tv.screenshot({ path: info.outputPath('book.png') })

  // The screen cannot turn the pages until it is handed over.
  const before = await at(teacher)
  await tv.keyboard.press('PageDown')
  await teacher.waitForTimeout(600)
  expect(await at(teacher)).toBe(before)
  await teacher.getByRole('button', { name: 'Let them turn pages' }).click()
  await expect(tv.getByText('You turn the pages')).toBeVisible()
  await tv.keyboard.press('PageDown'); await tv.keyboard.press('PageDown')
  await expect.poll(async () => (await shown(teacher).evaluateAll(all => all.map(img => img.alt))).includes(await at(tv))).toBe(true)
  expect(await at(teacher)).not.toBe(before)
  // Faces puts the reader away while keeping the same copy open. Its shortcuts yield to the screen.
  const reader = await tv.locator('.visit-book').elementHandle()
  const pageBeforeHiding = await at(teacher)
  await teacher.getByRole('button', { name: 'Faces', exact: true }).click()
  await expect(tv.locator('.call-shell')).toHaveAttribute('data-view', 'side-by-side')
  expect(await reader.evaluate(node => node.isConnected && Boolean(node.closest('[inert]')))).toBe(true)
  await tv.keyboard.press('PageDown')
  await tv.keyboard.press('ArrowRight')
  await expect(tv.locator('footer button:focus')).toHaveCount(1)
  await teacher.getByRole('button', { name: 'Book and faces' }).click()
  await expect(tv.locator('.visit-book')).toBeVisible()
  expect(await reader.evaluate(node => node === document.querySelector('.visit-book'))).toBe(true)
  expect(await at(teacher)).toBe(pageBeforeHiding)
  await teacher.getByRole('button', { name: 'Take back the pages' }).click()

  // Either end changes how the screen is laid out.
  await teacher.getByRole('button', { name: 'Book only' }).click()
  await expect(tv.locator('.call-shell__faces')).toBeHidden()
  await tv.screenshot({ path: info.outputPath('full.png') })
  await tv.getByRole('button', { name: 'Book and faces' }).click()
  await expect(teacher.getByRole('button', { name: 'Book and faces' })).toHaveAttribute('aria-pressed', 'true')
  await teacher.getByLabel('Your voice there').fill('50')
  await expect.poll(() => tv.locator('audio').evaluate(audio => audio.volume)).toBe(0.25)

  for (const page of [teacher, tv]) expect(await page.evaluate(() => window.directMessages)).toBe(0)

  // A reload goes on without asking again, at the same page.
  const page = await at(teacher)
  await tv.reload()
  await expect.poll(async () => (await shown(tv).evaluateAll(all => all.map(img => img.alt))).includes(page), { timeout: 30000 }).toBe(true)

  await teacher.getByRole('button', { name: 'Close book' }).click()
  await expect(tv.locator('.visit-book')).toHaveCount(0)
  await teacher.getByRole('button', { name: 'End', exact: true }).click()
  await expect(tv.getByText('Den TV menu')).toBeVisible({ timeout: 20000 })
  await expect(teacher.getByRole('heading', { name: 'Drop in' })).toBeVisible()
  expect(await teacher.evaluate(() => sessionStorage.getItem('calling.caller.callId'))).toBeNull()
})

test('a broken picker leaves both cameras, the back button and the call controls usable', async () => {
  answer = 'drop-in'
  const teacher = await visit()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  await expect.poll(() => moving(teacher, 'Camera in Den TV'), { timeout: 20000 }).toBe(true)
  await teacher.evaluate(() => { window.installBrokenPicker() })
  await teacher.getByRole('button', { name: 'Read together' }).click()
  await teacher.getByRole('button', { name: 'Broken picker' }).click()
  await expect(teacher.locator('.visit-picker').getByRole('alert')).toBeVisible()
  await expect.poll(() => moving(teacher, 'Camera in Den TV')).toBe(true)
  await expect.poll(() => moving(teacher, 'Your camera')).toBe(true)
  await teacher.getByRole('button', { name: 'Broken picker' }).click()
  await teacher.getByRole('button', { name: /^Count down/ }).click()
  await expect(teacher.getByRole('button', { name: '2 minutes', exact: true })).toBeVisible()
  await teacher.getByRole('button', { name: 'End', exact: true }).click()
  await expect(tv.getByText('Den TV menu')).toBeVisible({ timeout: 20000 })
})

test('a caller socket reconnect restores camera and voice status while WebRTC stays up', async () => {
  answer = 'drop-in'
  const teacher = await visit()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  await expect(tv.locator('.call-video').first()).toHaveAttribute('data-showing', 'true', { timeout: 20000 })
  await expect.poll(() => latestReport?.voice).toBe(true)
  await teacher.evaluate(() => window.dropSocket())
  await teacher.getByRole('button', { name: 'Stop camera' }).click()
  await teacher.getByRole('button', { name: 'Mute', exact: true }).click()
  await expect(teacher.getByText('Reconnecting')).toBeVisible()
  expect(latestReport.voice).toBe(true)
  await teacher.evaluate(() => window.restoreSocket())
  await expect(tv.locator('.call-video').first().getByRole('img', { includeHidden: true })).toHaveCount(1)
  await expect.poll(() => latestReport.voice).toBe(false)
  await expect(teacher.getByText('On the line')).toBeVisible()
})

test('they can say not now, or leave', async () => {
  let teacher = await visit()
  await tv.getByRole('button', { name: 'Not now' }).click({ timeout: 20000 })
  await expect(teacher.getByText('Not now, they said. Try again later.')).toBeVisible({ timeout: 20000 })
  expect(await tv.evaluate(() => window.opened)).toBe(0)
  await tv.close(); tv = null; answer = 'drop-in'
  await teacher.getByRole('button', { name: 'Call Den TV' }).click()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 30000 })
  await tv.keyboard.press('Escape'); await tv.keyboard.press('Escape')
  await expect(teacher.getByText('They ended the call.')).toBeVisible({ timeout: 20000 })
  await expect(tv.getByText('Den TV menu')).toBeVisible()
})

test('a coach counts a workout on a page that stays open', async ({}, info) => {
  const gym = await context.newPage()
  await gym.goto(origin + '/gym')
  const coach = await context.newPage()
  await coach.setViewportSize({ width: 1440, height: 900 })
  await coach.goto(origin + '/teacher')
  await coach.screenshot({ path: info.outputPath('offers.png') })
  await coach.getByRole('button', { name: /^Coach sets/ }).click()
  await coach.getByLabel('Set list, one exercise on each line').fill('Goblet squat 2x3\nRow 1x12')
  await coach.getByRole('button', { name: 'Add set list' }).click()
  await coach.screenshot({ path: info.outputPath('places.png') })
  await coach.getByRole('button', { name: 'Call Gym' }).click()
  await expect(gym.getByRole('alertdialog', { name: 'Jordan is calling' })).toBeVisible({ timeout: 20000 })
  await expect(gym.getByText('Gym page')).toBeVisible()
  await gym.screenshot({ path: info.outputPath('gym-ring.png') })
  await gym.getByRole('button', { name: 'Answer' }).click()
  await expect(coach.getByText('On the line')).toBeVisible({ timeout: 20000 })
  await coach.getByRole('button', { name: 'Start', exact: true }).click()
  await expect.poll(() => moving(coach, 'Camera in Gym'), { timeout: 20000 }).toBe(true)
  const reps = page => page.locator('.visit-sets__now strong')
  await expect(gym.getByRole('heading', { name: 'Goblet squat' })).toBeVisible({ timeout: 20000 })
  await expect(gym.getByRole('button', { name: 'Count one' })).toHaveCount(0)
  await coach.getByRole('button', { name: 'Count one' }).click()
  await coach.locator('.visit-sets__now').click()
  await coach.keyboard.press('Space')
  await coach.keyboard.press('Space')
  await expect(reps(gym)).toHaveAttribute('aria-label', '3 of 3 repetitions')
  await coach.screenshot({ path: info.outputPath('coach.png') })
  await gym.screenshot({ path: info.outputPath('gym.png') })
  await coach.getByRole('button', { name: 'Set done' }).click()
  await expect(gym.getByText(/^Rest/)).toBeVisible()
  // The person working out counts their own second set.
  await coach.getByRole('button', { name: 'Let them count' }).click()
  await gym.getByRole('button', { name: 'Count one' }).click()
  await gym.getByRole('button', { name: 'Count one' }).click()
  await gym.getByRole('button', { name: 'Set done' }).click()
  await expect(coach.getByRole('heading', { name: 'Row' })).toBeVisible()
  await gym.reload()
  await expect(gym.getByRole('heading', { name: 'Row' })).toBeVisible({ timeout: 30000 })
  await coach.reload()
  await expect(coach.getByRole('heading', { name: 'Row' })).toBeVisible({ timeout: 30000 })
  await expect(coach.getByText('Done: Goblet squat 3, 2')).toBeVisible()
  await gym.getByRole('button', { name: 'Count one' }).click()
  await expect(reps(coach)).toHaveAttribute('aria-label', '1 of 12 repetitions')
  await coach.getByRole('button', { name: 'End', exact: true }).click()
  await expect(gym.locator('.call-shell')).toHaveCount(0, { timeout: 20000 })
  await expect(coach.getByText('Done: Goblet squat 3, 2')).toBeVisible()
})

test('it drops in without a ring, and one activity follows another in the same visit', async ({}, info) => {
  answer = 'drop-in'
  const teacher = await visit()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 30000 })
  await expect(tv.getByRole('button', { name: 'Answer' })).toHaveCount(0)
  await expect.poll(() => moving(teacher, 'Camera in Den TV'), { timeout: 20000 }).toBe(true)
  await teacher.getByRole('button', { name: 'Read', exact: true }).click()
  await expect(shown(tv).first()).toBeVisible({ timeout: 20000 })
  await teacher.getByRole('button', { name: 'Read together' }).click()
  await teacher.getByRole('button', { name: /^Count down/ }).click()
  await teacher.getByRole('button', { name: '2 minutes', exact: true }).click()
  await teacher.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(tv.getByRole('timer')).toHaveText('2:00')
  await teacher.getByRole('button', { name: 'Start', exact: true }).click()
  await expect(tv.getByRole('timer')).toHaveText(/^1:5/, { timeout: 15000 })
  await tv.screenshot({ path: info.outputPath('timer-tv.png') })
  await teacher.screenshot({ path: info.outputPath('timer-teacher.png') })
  await teacher.getByRole('button', { name: 'Let them run it' }).click()
  await tv.getByRole('button', { name: 'Pause' }).click()
  await expect(teacher.getByRole('timer')).toHaveText(await tv.getByRole('timer').textContent())
  await teacher.getByRole('button', { name: 'Close timer' }).click()
  await expect(tv.getByRole('timer')).toHaveCount(0)
})

test('a page turn outlives a 30 second media outage and both cameras recover', async () => {
  const { body } = await lease.reserve({ deviceId: 'den-tv', attemptId: 'attempt', phonePeerId: 'phone', kind: 'visit', callerId: 'teacher' })
  const { tvCredential, tvPeerId } = lease.joinActive({ deviceId: 'den-tv', declaredDeviceId: 'den-tv', isLocal: true }).body
  const { callId, topic, attemptId } = body
  const start = async (end, credential, peerId) => {
    const page = await context.newPage()
    await page.goto(origin + '/session')
    await page.evaluate(({ session, end }) => window.startSession(session, end), { session: { callId, topic, attemptId, credential, peerId }, end })
    return page
  }
  const caller = await start('caller', body.phoneCredential, 'phone')
  const called = await start('called', tvCredential, tvPeerId)
  const pages = [caller, called]
  const state = page => page.evaluate(() => window.ended || window.call?.media.state)
  const connected = async page => {
    await expect.poll(() => state(page), { timeout: 20000 }).toBe('live')
    await expect.poll(() => page.evaluate(async () => {
      const video = document.querySelector('video')
      const before = video.getVideoPlaybackQuality().totalVideoFrames
      await new Promise(done => setTimeout(done, 500))
      return !window.call.media.theirs.voice.muted && video.videoWidth > 0 && video.getVideoPlaybackQuality().totalVideoFrames > before
    })).toBe(true)
  }
  await Promise.all(pages.map(connected))
  expect(lease.get(callId).state).toBe('active')
  await caller.evaluate(() => window.call.messages.change({ do: 'open', item: { opening: 'book', provider: 'reader', id: 'issue', title: 'Issue' } }))
  await expect.poll(() => called.evaluate(() => window.call.messages.stage.item?.opening)).toBe('book')
  blockIce = true
  await Promise.all(pages.map(page => page.evaluate(() => window.peers.at(-1).close())))
  for (const page of pages) await expect.poll(() => state(page)).toBe('reconnecting')
  await caller.waitForTimeout(30000)
  for (const page of pages) expect(await state(page)).toBe('reconnecting')
  expect(lease.hasActive('den-tv')).toBe(true)
  await caller.evaluate(() => window.call.messages.change({ do: 'place', opening: 'book', place: { page: 3 } }))
  await expect.poll(() => called.evaluate(() => window.call.messages.stage.place?.page)).toBe(3)
  blockIce = false
  await Promise.all(pages.map(connected))
  expect(lease.get(callId).state).toBe('active')
  await caller.evaluate(() => window.call.media.sendDirect({ note: 1 }))
  await expect.poll(() => called.evaluate(() => window.received)).toEqual({ note: 1 })
  await called.close()
  await expect.poll(() => state(caller), { timeout: 30000 }).toBe('lost')
  expect(lease.hasActive('den-tv')).toBe(false)
  await expect.poll(() => caller.evaluate(() => window.call.media.state)).toBe('idle')
  expect(await caller.evaluate(() => window.peers.every(peer => peer.connectionState === 'closed'))).toBe(true)
  await caller.evaluate(() => window.stopSession())
})

test('the caller reloads on the page the called reader reached and closing the tab releases the screen', async () => {
  answer = 'drop-in'
  const teacher = await visit()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  const callId = await teacher.evaluate(() => sessionStorage.getItem('calling.caller.callId'))
  await teacher.getByRole('button', { name: 'Read', exact: true }).click()
  await expect(shown(tv).first()).toHaveAttribute('alt', 'Page 1')
  await teacher.getByRole('button', { name: 'Let them turn pages' }).click()
  await expect(tv.getByText('You turn the pages')).toBeVisible()
  await tv.keyboard.press('PageDown')
  await expect(shown(tv).first()).not.toHaveAttribute('alt', 'Page 1')
  const page = await shown(tv).first().getAttribute('alt')
  await expect(shown(teacher).first()).toHaveAttribute('alt', page)
  // The resume snapshot predates authorization. Turn one more page in that gap.
  let release
  const pending = new Promise(resolve => { release = resolve })
  const received = new Promise(resolve => { holdResume = () => { resolve(); return pending } })
  try {
    await teacher.reload()
    await received
    await teacher.evaluate(() => window.restoreSocket())
    await teacher.waitForFunction(() => window.socketReady())
    const snapshot = stageNumber
    await tv.keyboard.press('PageDown')
    await expect.poll(() => stageNumber).toBeGreaterThan(snapshot)
    await expect(shown(tv).first()).not.toHaveAttribute('alt', page)
  } finally { release() }
  const latest = await shown(tv).first().getAttribute('alt')
  await expect(shown(teacher).first()).toHaveAttribute('alt', latest, { timeout: 10000 })
  await expect(teacher.getByRole('button', { name: 'Take back the pages' })).toBeVisible()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  await expect.poll(() => lease.get(callId).state).toBe('active')
  blockHeartbeat = true
  const closed = Date.now()
  await teacher.close()
  expect(lease.hasActive('den-tv')).toBe(true)
  await expect(tv.getByText(/^The (call ended|connection was lost)\.$/)).toBeVisible({ timeout: 10000 - (Date.now() - closed) })
  expect(lease.hasActive('den-tv')).toBe(false)
})

test('a caller who reloads during an outage keeps the visit beyond the setup deadline', async () => {
  answer = 'drop-in'
  const teacher = await visit()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  const callId = await teacher.evaluate(() => sessionStorage.getItem('calling.caller.callId'))
  await expect.poll(() => lease.get(callId).state).toBe('active')
  blockIce = true
  await teacher.reload()
  await expect(teacher.getByText('Reconnecting', { exact: true })).toBeVisible({ timeout: 10000 })
  await teacher.waitForTimeout(61000)
  await expect(teacher.getByText('Reconnecting', { exact: true })).toBeVisible()
  expect(lease.hasActive('den-tv')).toBe(true)
  blockIce = false
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 25000 })
  await expect.poll(() => moving(teacher, 'Camera in Den TV'), { timeout: 10000 }).toBe(true)
  await teacher.getByRole('button', { name: 'End', exact: true }).click()
  await expect(tv.getByText('Den TV menu')).toBeVisible()
})

test('closing the tab while the station holds the resume response releases the screen', async () => {
  answer = 'drop-in'
  const teacher = await visit()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  let release
  const pending = new Promise(resolve => { release = resolve })
  const received = new Promise(resolve => { holdResume = () => { resolve(); return pending } })
  try {
    await teacher.reload()
    await received
    expect(lease.hasActive('den-tv')).toBe(true)
    const closed = Date.now()
    await teacher.close()
    await expect(tv.getByText(/^The (call ended|connection was lost)\.$/)).toBeVisible({ timeout: 10000 - (Date.now() - closed) })
    expect(lease.hasActive('den-tv')).toBe(false)
  } finally { release() }
})

test('a muted caller who stopped the camera resumes without opening either device', async () => {
  answer = 'drop-in'
  const teacher = await visit()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  await teacher.getByRole('button', { name: 'Mute', exact: true }).click()
  await teacher.getByRole('button', { name: 'Stop camera' }).click()
  await teacher.reload()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  expect(await teacher.evaluate(() => window.opened)).toBe(0)
  await expect.poll(() => latestReport.voice).toBe(false)
  await teacher.getByRole('button', { name: 'Unmute', exact: true }).click()
  await expect.poll(() => latestReport.voice).toBe(true)
  expect(await teacher.evaluate(() => window.cameras)).toBe(0)
  await teacher.getByRole('button', { name: 'Show my face' }).click()
  await expect(tv.locator('.call-video').first()).toHaveAttribute('data-showing', 'true', { timeout: 20000 })
  await teacher.getByRole('button', { name: 'End', exact: true }).click()
})

test('going back and restoring a cached caller both resume the call and End still works', async () => {
  answer = 'drop-in'
  const teacher = await visit()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  const resume = () => teacher.waitForResponse(response => response.url().endsWith('/lesson/resume'), { timeout: 8000 })
  await teacher.goto(origin + '/session')
  await Promise.all([resume(), teacher.goBack()])
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 8000 })
  await teacher.getByRole('button', { name: 'Unmute', exact: true }).click()
  await teacher.getByRole('button', { name: 'Show my face' }).click()
  await expect(teacher.getByRole('button', { name: 'Stop camera' })).toBeVisible()
  const opened = await teacher.evaluate(() => window.opened)
  // Chromium can evict a WebRTC page on navigation. Also exercise an in-place
  // restore with the persisted lifecycle events, without a new document.
  await Promise.all([resume(), teacher.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  })])
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 8000 })
  expect(await teacher.evaluate(() => window.opened)).toBe(opened)
  await expect(teacher.getByRole('button', { name: 'Unmute', exact: true })).toBeEnabled()
  await expect(teacher.getByRole('button', { name: 'Show my face' })).toBeEnabled()
  await teacher.getByRole('button', { name: 'End', exact: true }).click()
  await expect(tv.getByText('The call ended.')).toBeVisible({ timeout: 2000 })
  await expect(tv.getByText('Den TV menu')).toBeVisible({ timeout: 10000 })
  await expect(teacher.getByRole('heading', { name: 'Drop in' })).toBeVisible()
  expect(lease.hasActive('den-tv')).toBe(false)
})

const choose = async teacher => {
  if (!await teacher.getByRole('button', { name: 'Choose what to share' }).isVisible()) await teacher.getByRole('button', { name: /^Share my screen/ }).click()
  await teacher.getByRole('button', { name: 'Choose what to share' }).click()
}
async function dropIn() {
  answer = 'drop-in'
  const teacher = await visit()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  await expect.poll(() => moving(tv, 'Jordan'), { timeout: 20000 }).toBe(true)
  await teacher.getByRole('button', { name: 'Read together' }).click()
  // Keep what the page captures, so that a test can see it let go.
  await teacher.evaluate(() => {
    const media = navigator.mediaDevices, open = media.getDisplayMedia.bind(media)
    media.getDisplayMedia = async wanted => { window.captured = await open(wanted); return window.captured }
  })
  return teacher
}
const filming = teacher => teacher.evaluate(() => window.captured.getTracks().some(track => track.readyState === 'live'))

test('a shared screen moves beside both faces, goes on while hidden, and stopping it leaves the call', async ({}, info) => {
  const teacher = await dropIn()
  await choose(teacher)
  await expect.poll(() => moving(tv, 'Shared screen'), { timeout: 20000 }).toBe(true)
  await expect.poll(() => moving(tv, 'Jordan')).toBe(true)
  await expect.poll(() => moving(teacher, 'Camera in Den TV')).toBe(true)
  await expect(teacher.getByText('They see this')).toBeVisible()
  // Its sound is a level that the screen reports, takes from the caller and does not save.
  const saved = await tv.evaluate(() => JSON.stringify(localStorage))
  const loudness = teacher.getByLabel('Shared screen', { exact: true }).and(teacher.locator('input'))
  await expect(loudness).toBeEnabled()
  await loudness.fill('30')
  await expect.poll(() => latestReport.levels.find(level => level.label === 'Shared screen')?.value).toBe(30)
  await expect.poll(() => tv.getByLabel('Shared screen').evaluate(video => video.volume)).toBeLessThan(0.2)
  expect(await tv.evaluate(() => JSON.stringify(localStorage))).toBe(saved)
  // Nobody leads it, and it is not kept for another day.
  await expect(teacher.getByRole('button', { name: /Take back|Let them/ })).toHaveCount(0)
  expect(await teacher.evaluate(() => localStorage.getItem('instruct.visit.lineup'))).not.toContain('homeline.screen')
  await teacher.screenshot({ path: info.outputPath('teacher-sharing.png') })
  await tv.screenshot({ path: info.outputPath('tv-sharing.png') })

  // A second share is refused while this one is open, and lets its own capture go.
  const first = await teacher.evaluateHandle(() => window.captured)
  await choose(teacher)
  await expect(teacher.getByRole('alert')).toContainText('already shared')
  expect(await filming(teacher)).toBe(false)
  expect(await first.evaluate(stream => stream.getVideoTracks()[0].readyState)).toBe('live')

  const video = await tv.getByLabel('Shared screen').elementHandle()
  await teacher.getByRole('button', { name: 'Faces', exact: true }).click()
  await expect(tv.getByLabel('Shared screen')).toBeHidden()
  const hidden = await video.evaluate(node => node.currentTime)
  await expect.poll(() => video.evaluate(node => node.currentTime), { timeout: 20000 }).toBeGreaterThan(hidden)
  await teacher.getByRole('button', { name: 'Screen and faces' }).click()
  await expect.poll(() => moving(tv, 'Shared screen')).toBe(true)
  expect(await video.evaluate(node => node === document.querySelector('[aria-label="Shared screen"]'))).toBe(true)

  await teacher.getByRole('button', { name: 'Stop sharing' }).click()
  await expect(tv.getByLabel('Shared screen')).toHaveCount(0)
  await expect.poll(() => first.evaluate(stream => stream.getVideoTracks()[0].readyState)).toBe('ended')
  await expect.poll(() => moving(tv, 'Jordan')).toBe(true)
  await expect(teacher.getByText('On the line')).toBeVisible()
  expect(lease.hasActive('den-tv')).toBe(true)
})

test('a screen is not offered while it rings, and stopping lets the capture go also when the station is away', async () => {
  const teacher = await visit()
  await expect(tv.getByRole('button', { name: 'Answer' })).toBeVisible({ timeout: 20000 })
  await teacher.getByRole('button', { name: 'Read together' }).click()
  await expect(teacher.getByRole('button', { name: /^Count down/ })).toBeVisible()
  await expect(teacher.getByRole('button', { name: /^Share my screen/ })).toHaveCount(0)
  await tv.getByRole('button', { name: 'Answer' }).click()
  await teacher.evaluate(() => {
    const media = navigator.mediaDevices, open = media.getDisplayMedia.bind(media)
    media.getDisplayMedia = async wanted => { window.captured = await open(wanted); return window.captured }
  })
  await choose(teacher)
  await expect.poll(() => moving(tv, 'Shared screen'), { timeout: 20000 }).toBe(true)
  await context.setOffline(true)
  await teacher.evaluate(() => window.dropSocket())
  await teacher.getByRole('button', { name: 'Stop sharing' }).click()
  await expect.poll(() => filming(teacher)).toBe(false)
  await context.setOffline(false)
  await teacher.evaluate(() => window.restoreSocket())
  await expect(tv.getByLabel('Shared screen')).toHaveCount(0, { timeout: 20000 })
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })

  // Leaving the picker while the station still thinks about it ends the capture at once, and nothing opens.
  let answerShare
  await context.route(/\/share$/, async route => { await new Promise(done => { answerShare = done }); await route.continue() })
  await choose(teacher)
  await expect.poll(() => Boolean(answerShare)).toBe(true)
  expect(await filming(teacher)).toBe(true)
  await teacher.getByRole('button', { name: 'Share my screen' }).click()
  await expect.poll(() => filming(teacher)).toBe(false)
  const ended = teacher.waitForResponse(/\/share\/end$/)
  answerShare()
  expect((await ended).status()).toBe(200)
  await context.unroute(/\/share$/)
  await choose(teacher)
  await expect.poll(() => moving(tv, 'Shared screen'), { timeout: 20000 }).toBe(true)
})

test('the browser’s own stop closes only the stage, and a cancelled choice opens nothing', async () => {
  const teacher = await dropIn()
  const asked = []
  context.on('request', request => { if (request.url().includes('/share')) asked.push(request.url()) })
  await teacher.evaluate(() => {
    const media = navigator.mediaDevices, open = media.getDisplayMedia
    media.getDisplayMedia = async () => { media.getDisplayMedia = open; throw new DOMException('Permission denied', 'NotAllowedError') }
  })
  await choose(teacher)
  await expect(teacher.getByText('this computer is giving it no pictures')).toBeVisible()
  expect(asked).toEqual([])
  await expect(teacher.getByRole('button', { name: 'Choose what to share' })).toBeEnabled()

  await choose(teacher)
  await expect.poll(() => moving(tv, 'Shared screen'), { timeout: 20000 }).toBe(true)
  await teacher.evaluate(() => { const [track] = window.captured.getVideoTracks(); track.stop(); track.dispatchEvent(new Event('ended')) })
  await expect(tv.getByLabel('Shared screen')).toHaveCount(0)
  await expect.poll(() => filming(teacher)).toBe(false)
  await expect(teacher.getByText('On the line')).toBeVisible()
})

test('ending the call ends the share, and so does a reload of the caller', async () => {
  const teacher = await dropIn()
  await choose(teacher)
  await expect.poll(() => moving(tv, 'Shared screen'), { timeout: 20000 }).toBe(true)
  await teacher.reload()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  await expect(tv.getByLabel('Shared screen')).toHaveCount(0)
  await teacher.evaluate(() => {
    const media = navigator.mediaDevices, open = media.getDisplayMedia.bind(media)
    media.getDisplayMedia = async wanted => { window.captured = await open(wanted); return window.captured }
  })
  await choose(teacher)
  await expect.poll(() => moving(tv, 'Shared screen'), { timeout: 20000 }).toBe(true)
  await teacher.getByRole('button', { name: 'End', exact: true }).click()
  await expect(tv.getByText('Den TV menu')).toBeVisible({ timeout: 20000 })
  await expect.poll(() => filming(teacher)).toBe(false)
})

test('the whole-screen call fits a television, a wall screen and a phone in every view', async ({}, info) => {
  const teacher = await visit()
  await expect(tv.getByRole('button', { name: 'Answer' })).toBeVisible({ timeout: 20000 })
  const sizes = { wall: [1280, 800], tv: [1920, 1080], phone: [390, 844] }
  const look = async view => {
    for (const [name, [width, height]] of Object.entries(sizes)) {
      await tv.setViewportSize({ width, height })
      await tv.waitForTimeout(400)
      await tv.screenshot({ path: info.outputPath(`${view}-${name}.png`) })
      // Nothing is cut off, nothing scrolls, and everything can be pressed with a finger.
      const wrong = await tv.evaluate(() => {
        const inside = box => box.left >= 0 && box.top >= 0 && box.right <= innerWidth + 0.5 && box.bottom <= innerHeight + 0.5
        const seen = [...document.querySelectorAll('.call-shell button, .call-shell--ring h1, .call-shell__faces figure')].filter(node => node.checkVisibility())
        const boxes = seen.filter(node => node.tagName === 'BUTTON' && !node.closest('.call-shell__stage')).map(node => node.getBoundingClientRect())
        return [
          ...seen.filter(node => !inside(node.getBoundingClientRect())).map(node => 'outside: ' + node.textContent),
          ...boxes.filter(box => box.width < 44 || box.height < 44).map(() => 'small'),
          ...(document.documentElement.scrollWidth > innerWidth ? ['scrolls'] : []),
        ]
      })
      expect(wrong, `${view} on ${name}`).toEqual([])
    }
  }
  await look('ring')
  await tv.getByRole('button', { name: 'Answer' }).click()
  await expect.poll(() => moving(tv, 'Jordan'), { timeout: 20000 }).toBe(true)
  await look('side-by-side')
  await tv.getByRole('button', { name: 'One large' }).click()
  await expect(tv.locator('.call-shell')).toHaveAttribute('data-view', 'focus')
  await look('focus')
  await teacher.getByRole('button', { name: 'Stop camera' }).click()
  await expect(tv.getByLabel('Jordan', { exact: true })).toBeHidden()
  await look('portrait')
  await teacher.getByRole('button', { name: 'Read', exact: true }).click()
  await expect(shown(tv).first()).toBeVisible({ timeout: 20000 })
  await teacher.getByRole('button', { name: 'Let them turn pages' }).click()
  await expect(tv.getByText('You turn the pages')).toBeVisible()
  await look('beside')
  await tv.getByRole('button', { name: 'Book only' }).click()
  await expect(tv.locator('.call-shell')).toHaveAttribute('data-view', 'full')
  await look('full')
  await expect(tv.getByRole('button', { name: 'Leave' })).not.toBeInViewport({ timeout: 10000 })
  await tv.keyboard.press('ArrowDown')
  await expect(tv.locator('footer button:focus')).toBeInViewport()

  // Without a line the stage still turns, and both ends say what happens.
  blockIce = true
  await tv.evaluate(() => window.peers.at(-1).close())
  await expect(tv.getByText('Reconnecting')).toBeVisible({ timeout: 20000 })
  await tv.getByRole('button', { name: 'Book and faces' }).click()
  await look('reconnecting')
  const page = await shown(tv).first().getAttribute('alt')
  await tv.keyboard.press('PageDown')
  await expect(shown(tv).first()).not.toHaveAttribute('alt', page)
  const turned = await shown(tv).first().getAttribute('alt')
  await expect.poll(async () => (await shown(teacher).evaluateAll(all => all.map(img => img.alt))).includes(turned)).toBe(true)
})

test('a call joins the app on a page that stays open, and moves to the full call when the app cannot show it', async ({}, info) => {
  const gym = await context.newPage()
  await gym.goto(origin + '/gym?app')
  const coach = await context.newPage()
  await coach.setViewportSize({ width: 1440, height: 900 })
  await coach.goto(origin + '/teacher')
  await coach.getByRole('button', { name: /^Count down/ }).click()
  await coach.getByRole('button', { name: '2 minutes', exact: true }).click()
  await coach.getByRole('button', { name: 'Call Gym' }).click()
  await gym.getByRole('button', { name: 'Answer' }).click({ timeout: 20000 })
  const inApp = gym.getByText('In the workout with Jordan')
  const where = name => coach.getByRole('group', { name: 'Where the call shows' }).getByRole('button', { name })
  await expect(inApp).toBeVisible()
  await expect(gym.locator('.call-shell')).toHaveCount(0)
  await expect(where('In Fitness')).toHaveAttribute('aria-pressed', 'true')
  // The voice plays without the call's own page.
  await expect.poll(() => gym.locator('audio').evaluate(audio => Boolean(audio.srcObject) && !audio.paused)).toBe(true)
  await expect.poll(() => moving(coach, 'Camera in Gym'), { timeout: 20000 }).toBe(true)

  await coach.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(gym.locator('.gym-stage').getByRole('timer')).toHaveText('2:00')
  const timer = await gym.getByRole('timer').elementHandle()
  await where('Full call').click()
  await expect(gym.locator('.call-shell')).toBeVisible()
  await expect(inApp).toHaveCount(0)
  await expect(where('Full call')).toHaveAttribute('aria-pressed', 'true')
  expect(await timer.evaluate(node => node === document.querySelector('.call-shell [role="timer"]'))).toBe(true)
  await where('In Fitness').click()
  await expect(inApp).toBeVisible()

  // An emergency forbids the full call: nothing to choose.
  await gym.evaluate(() => window.setGym({ canShell: false }))
  await expect(coach.getByRole('group', { name: 'Where the call shows' })).toHaveCount(0)
  await gym.evaluate(() => window.setGym({ canShell: true }))
  await expect(where('In Fitness')).toHaveAttribute('aria-pressed', 'true')

  // The app closes in the middle.
  await gym.evaluate(() => window.setGym({ open: false }))
  await expect(gym.locator('.call-shell').getByRole('timer')).toHaveText('2:00')
  await expect(coach.getByRole('group', { name: 'Where the call shows' })).toHaveCount(0)
  await gym.evaluate(() => window.setGym({ open: true }))
  await expect(inApp).toBeVisible()
  await gym.getByRole('button', { name: 'Leave the call' }).click()
  await expect(coach.getByText('They ended the call.')).toBeVisible({ timeout: 20000 })
  await expect(gym.getByText('Gym page')).toBeVisible()
  await expect(inApp).toHaveCount(0)
})

test('the caller’s page fits a computer and a phone in every state', async ({}, info) => {
  answer = 'drop-in'
  const teacher = await visit()
  const sizes = { desk: [1440, 900], phone: [390, 844] }
  const look = async state => {
    for (const [name, [width, height]] of Object.entries(sizes)) {
      await teacher.setViewportSize({ width, height })
      await teacher.waitForTimeout(400)
      await teacher.screenshot({ path: info.outputPath(`${state}-${name}.png`), fullPage: true })
      const wrong = await teacher.evaluate(() => [
        ...(document.documentElement.scrollWidth > innerWidth ? ['scrolls sideways'] : []),
        ...[...document.querySelectorAll('.call-console button, .call-console input')].filter(node => node.checkVisibility())
          .filter(node => { const box = node.getBoundingClientRect(); return box.left < 0 || box.right > innerWidth + 0.5 }).map(node => 'outside: ' + node.textContent),
      ])
      expect(wrong, `${state} on ${name}`).toEqual([])
    }
  }
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 30000 })
  await expect.poll(() => moving(teacher, 'Camera in Den TV'), { timeout: 20000 }).toBe(true)
  await look('nothing')
  await teacher.getByRole('button', { name: 'Read', exact: true }).click()
  await expect(shown(teacher).first()).toBeVisible({ timeout: 20000 })
  await look('book')
  blockIce = true
  await teacher.evaluate(() => window.peers.at(-1).close())
  await expect(teacher.getByText('Reconnecting')).toBeVisible({ timeout: 20000 })
  await look('reconnecting')
})
