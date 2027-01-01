// An instructor calls the garage while someone works out: the real Fitness page with a video that plays, riders with
// heart rates, and a real peer connection. The station is a stand-in, so no device is touched.
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test, expect, chromium } from '@playwright/test'
import express from 'express'
import { createHomelineRouter } from '../../../__app_modules/household/homeline/server/api/homeline.mjs'
import { BROWSER_ARGS, bundlePages, createCallLease, lessonRoutes, PAGE, POST_JS, serveCallBus } from './callStation.mjs'

const sockets = new Map()
const RIDERS = [['rider-a', 'Alex', 101, 128], ['rider-b', 'Robin', 102, 131]]
const zone = (id, min, color) => ({ id, name: id, min, color, rings: 1 })
const FITNESS = {
  users: { primary: RIDERS.map(([id, name, hr]) => ({ id, name, hr })) },
  ant_devices: { hr: Object.fromEntries(RIDERS.map(([id, , device]) => [device, id])) },
  zones: [zone('cool', 0, 'blue'), zone('active', 100, 'green'), zone('warm', 140, 'yellow'), zone('hot', 160, 'orange'), zone('fire', 180, 'red')],
  content_source: 'plex',
  content: { nav_items: [] },
  screens: { home: { layout: { direction: 'row', children: [] } } },
  governance: { governed_labels: ['cardio'], grace_period_seconds: 1, policies: { default: { base_requirement: [{ active: 'all' }] } } },
}
let server, origin, browser, context, lease, report, saved, labels, hearts, rates

test.beforeAll(async () => {
  const file = await bundlePages(`
      import '@mantine/core/styles.css'
      import { createRoot } from 'react-dom/client'
      import { MantineProvider } from '@mantine/core'
      import { MemoryRouter, BrowserRouter } from 'react-router-dom'
      import InstructApp from '../__app_modules/learning/instruct/browser/InstructApp.jsx'
      import FitnessStation from './src/composition/fitnessStation.jsx'
      import { stageProviders } from './src/composition/stageProviders.js'
      import { getMixStore } from '../__capabilities/audio-mix/browser/runtime/mixStore.js'
      window.mix = getMixStore
      const post = ${POST_JS}
      const calls = { start: post('start'), resume: post('resume'), leaving: post('leaving'), ring: post('ring'), end: post('end'), Tutor: () => null,
        places: async () => ({ places: [{ id: 'gym', name: 'Gym', location: 'Garage', answer: 'ask', kind: 'page', busy: false, people: [] }] }) }
      createRoot(document.getElementById('app')).render(<MantineProvider>{location.pathname.startsWith('/fitness')
        ? <BrowserRouter><FitnessStation /></BrowserRouter>
        : <MemoryRouter initialEntries={['/instruct?view=live']}><InstructApp api={{ sessions: async () => ({ sessions: [] }), calls, stageProviders }} /></MemoryRouter>}</MantineProvider>)
    `)
  const app = express()
  app.use(express.json({ limit: '9mb' }), (req, _res, next) => { req.isLocal = true; next() })
  app.get('/app.js', (_req, res) => res.type('js').send(file('.js')))
  app.get('/app.css', (_req, res) => res.type('css').send(file('.css') + 'html,body,#app{height:100%;margin:0}'))
  app.get('/moving.webm', (_req, res) => res.sendFile(resolve('tests/_fixtures/media/video/moving.webm'), { dotfiles: 'allow' }))
  lessonRoutes(app, { lease: () => lease, detail: () => ({ name: 'Jordan', person: 'jordan', answer: 'ask' }) })
  app.use('/api/v1/homeline', (req, res, next) => createHomelineRouter({ leaseService: lease })(req, res, next))
  app.get('/api/v1/fitness', (_req, res) => res.json(FITNESS))
  const episode = () => ({ id: 'plex:7', title: 'Ride together', type: 'episode', labels, duration: 90, mediaUrl: origin + '/moving.webm', mediaType: 'video', format: 'video', metadata: { labels, type: 'episode' } })
  app.get('/api/v1/info/plex/:id', (_req, res) => res.json(episode()))
  app.get(['/api/v1/queue/:ref', '/api/v1/queue/plex/:id'], (_req, res) => res.json({ items: [episode()] }))
  app.get(['/api/v1/play/:ref', '/api/v1/play/plex/:id'], (_req, res) => res.json(episode()))
  app.get(['/api/v1/static/img/*path', '/api/v1/display/*path'], (_req, res) => res.type('svg').send('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" width="512" height="512"><rect width="9" height="9" fill="#7ab"/><circle cx="4.5" cy="3.5" r="2" fill="#fff"/></svg>'))
  app.use('/api', (req, res) => {
    if (req.method !== 'GET' && /mix|volume|level/i.test(req.path)) saved.push(req.path)
    res.json({})
  })
  app.get(/.*/, (_req, res) => res.type('html').send(PAGE))
  server = createServer(app)
  serveCallBus(server, { sockets, lease: () => lease, heard: message => { if (message?.type === 'report') report = message.payload } })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  origin = `http://localhost:${server.address().port}`
  browser = await chromium.launch({ args: BROWSER_ARGS })
})
test.afterAll(async () => { await browser?.close(); server?.closeAllConnections(); server?.close() })

const tell = message => { for (const socket of sockets.values()) if (socket.asked.has(message.topic)) socket.send(JSON.stringify(message)) }
test.beforeEach(async () => {
  report = null; saved = []; labels = []; rates = new Map(RIDERS.map(([, , device, rate]) => [device, rate]))
  context = await browser.newContext({ viewport: { width: 1920, height: 1080 } })
  // The video plays through an amplifier, so its loudness is that node's and never the element's.
  await context.addInitScript(() => {
    const wrap = AudioContext.prototype.createMediaElementSource, gain = BaseAudioContext.prototype.createGain
    AudioContext.prototype.createMediaElementSource = function (element) { this.plays = element; return wrap.call(this, element) }
    BaseAudioContext.prototype.createGain = function () {
      const node = gain.call(this)
      if (this.plays?.tagName === 'VIDEO') window.amplifier = node
      return node
    }
  })
  lease = createCallLease({ sockets, devices: ['gym'] })
  let beat = 0
  hearts = setInterval(() => {
    beat += 1
    for (const [device, rate] of rates) tell({ topic: 'fitness', type: 'ant', profile: 'HR', deviceId: device, timestamp: new Date().toISOString(), data: { ComputedHeartRate: rate, BeatCount: beat % 256, BeatTime: (beat * 700) % 65536, DeviceID: device } })
  }, 1000)
})
test.afterEach(async () => { clearInterval(hearts); await context.close() })

async function gymAt(path = '', more = '') {
  const gym = await context.newPage()
  gym.on('pageerror', error => console.error('gym:', error.message))
  await gym.goto(origin + '/fitness' + path + '?device=gym' + more)
  return gym
}
async function coachCalls(offer = async page => { await page.getByRole('button', { name: /^Count down/ }).click(); await page.getByRole('button', { name: '2 minutes', exact: true }).click() }) {
  const coach = await context.newPage()
  await coach.setViewportSize({ width: 1440, height: 900 })
  await coach.goto(origin + '/teacher')
  await offer(coach)
  await coach.getByRole('button', { name: 'Call Gym' }).click()
  return coach
}
const card = page => page.locator('.call-participant')
const video = page => page.locator('video[src*="moving"], .fitness-player-frame__content video').first()
const at = page => video(page).evaluate(v => v.currentTime)
const plays = page => video(page).evaluate(async v => { const from = v.currentTime; await new Promise(done => setTimeout(done, 900)); return !v.paused && v.currentTime > from })
const loudness = page => page.evaluate(() => window.amplifier.gain.value)
const answer = async (gym, coach) => {
  await card(gym).getByRole('button', { name: 'Answer' }).click({ timeout: 30000 })
  await expect(coach.getByText('On the line')).toBeVisible({ timeout: 30000 })
}

test('a call joins the workout, and the video goes on', async ({}, info) => {
  const gym = await gymAt('/play/7')
  await expect.poll(() => plays(gym), { timeout: 30000 }).toBe(true)
  await expect(gym.locator('.fitness-sidebar-devices')).toBeVisible()
  await gym.waitForTimeout(1000)
  const before = await loudness(gym)
  expect(before).toBeGreaterThan(0)
  // The page has told the station what it can play. From here on it saves nothing.
  saved = []
  const coach = await coachCalls()
  await expect(card(gym).getByRole('button', { name: 'Answer' })).toBeVisible({ timeout: 30000 })
  await gym.screenshot({ path: info.outputPath('ring.png') })
  expect(await plays(gym)).toBe(true)
  await answer(gym, coach)
  await expect(card(gym)).toHaveCount(1)
  expect(await plays(gym)).toBe(true)
  await expect.poll(() => report?.way).toBe('app')
  // Above the riders, whose heart rates stay, and over nothing of the video.
  const [face, riders, picture] = [await card(gym).boundingBox(), await gym.locator('.fitness-sidebar-devices').boundingBox(), await video(gym).boundingBox()]
  expect(face.y + face.height).toBeLessThanOrEqual(riders.y + 1)
  expect(face.x >= picture.x + picture.width - 1 || face.x + face.width <= picture.x + 1).toBe(true)
  await expect(gym.locator('.fitness-sidebar-devices')).toContainText('128')
  await expect(gym.locator('.fitness-sidebar-devices')).toContainText('131')
  await gym.screenshot({ path: info.outputPath('joined.png') })

  // What the caller sees of the sound here, and nothing of it is saved.
  await expect.poll(() => report?.levels?.map(level => level.id)).toEqual(['voice', 'plex:7'])
  await coach.screenshot({ path: info.outputPath('coach.png') })
  // The test microphone beeps once a second. The video dips under it and comes back.
  const volumes = await gym.evaluate(async () => { const seen = []; for (let i = 0; i < 80; i++) { seen.push(window.amplifier.gain.value); await new Promise(done => setTimeout(done, 100)) } return seen })
  expect(Math.min(...volumes)).toBeLessThan(before * 0.6)
  await coach.getByRole('slider', { name: 'Ride together' }).fill('30')
  await expect.poll(() => loudness(gym)).toBeLessThan(before * 0.3)
  await gym.waitForTimeout(1500)
  expect(saved).toEqual([])

  // The way out shows for a few seconds, and leaving leaves the workout alone.
  await expect(gym.getByRole('button', { name: 'Leave the call' })).toHaveCount(0)
  await card(gym).getByRole('button', { name: /Jordan/ }).click()
  await expect(gym.getByRole('button', { name: 'Leave the call' })).toBeVisible()
  await gym.screenshot({ path: info.outputPath('way-out.png') })
  await expect(gym.getByRole('button', { name: 'Leave the call' })).toHaveCount(0, { timeout: 7000 })
  await card(gym).getByRole('button', { name: /Jordan/ }).click()
  await gym.getByRole('button', { name: 'Leave the call' }).click()
  await expect(card(gym)).toHaveCount(0)
  expect(await plays(gym)).toBe(true)
  await expect.poll(() => loudness(gym)).toBeCloseTo(before, 3)
})

test('what the coach opens takes the video\'s place, and gives it back at the same second', async ({}, info) => {
  const gym = await gymAt('/play/7')
  await expect.poll(() => plays(gym), { timeout: 30000 }).toBe(true)
  const coach = await coachCalls()
  await answer(gym, coach)
  await coach.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(card(gym).locator('.call-participant__stage')).toBeVisible({ timeout: 20000 })
  await gym.screenshot({ path: info.outputPath('timer-small.png') })
  expect(await plays(gym)).toBe(true)

  await coach.getByRole('button', { name: /only$/ }).click()
  await expect(gym.locator('.fitness-call-stage')).toBeVisible({ timeout: 20000 })
  await expect.poll(() => video(gym).evaluate(v => v.paused)).toBe(true)
  const held = await at(gym)
  await expect(gym.locator('.fitness-sidebar-devices')).toBeVisible()
  await gym.screenshot({ path: info.outputPath('timer-main.png') })
  await gym.waitForTimeout(1500)
  expect(Math.abs(await at(gym) - held)).toBeLessThan(0.3)
  await coach.getByRole('button', { name: 'Faces', exact: true }).click()
  await expect(gym.locator('.fitness-call-stage')).toHaveCount(0)
  await expect.poll(() => plays(gym), { timeout: 10000 }).toBe(true)
  expect(await at(gym) - held).toBeLessThan(8)
})

test('someone who had paused finds it paused', async () => {
  const gym = await gymAt('/play/7')
  await expect.poll(() => plays(gym), { timeout: 30000 }).toBe(true)
  const coach = await coachCalls()
  await answer(gym, coach)
  await video(gym).evaluate(v => v.pause())
  await coach.getByRole('button', { name: 'Open', exact: true }).click()
  await coach.getByRole('button', { name: /only$/ }).click()
  await expect(gym.locator('.fitness-call-stage')).toBeVisible({ timeout: 20000 })
  await coach.getByRole('button', { name: 'Faces', exact: true }).click()
  await expect(gym.locator('.fitness-call-stage')).toHaveCount(0)
  await gym.waitForTimeout(1500)
  expect(await video(gym).evaluate(v => v.paused)).toBe(true)
})

test('an emergency covers the call, and the call cannot cover the emergency', async ({}, info) => {
  const gym = await gymAt('/play/7')
  await expect.poll(() => plays(gym), { timeout: 30000 }).toBe(true)
  const coach = await coachCalls()
  await answer(gym, coach)
  tell({ topic: 'fitness.emergency.locked', lockedUntil: null, lockedBy: 'rider-a' })
  await expect(gym.locator('.emergency-overlay')).toBeVisible()
  await expect.poll(() => report?.canShell).toBe(false)
  await gym.screenshot({ path: info.outputPath('emergency.png') })
  const top = await gym.evaluate(() => { const { x, y, width, height } = document.querySelector('.call-participant, .call-shell')?.getBoundingClientRect() ?? { x: 0, y: 0, width: 9, height: 9 }; return Boolean(document.elementFromPoint(x + width / 2, y + height / 2)?.closest('.emergency-overlay')) })
  expect(top).toBe(true)
  await expect.poll(() => video(gym).evaluate(v => v.paused)).toBe(true)
  // A stream that comes back may start the video by itself. Not during an emergency.
  await video(gym).evaluate(v => { void v.play().catch(() => {}) })
  await gym.waitForTimeout(1000)
  expect(await video(gym).evaluate(v => v.paused)).toBe(true)
})

const showsOnly = async (coach, gym) => {
  await coach.getByRole('button', { name: 'Open', exact: true }).click()
  await coach.getByRole('button', { name: /only$/ }).click()
  await expect(gym.locator('.fitness-call-stage')).toBeVisible({ timeout: 20000 })
}
const facesAgain = async (coach, gym) => {
  await coach.getByRole('button', { name: 'Faces', exact: true }).click()
  await expect(gym.locator('.fitness-call-stage')).toHaveCount(0)
}

test('putting away what is open during an emergency does not start the video under it', async () => {
  const gym = await gymAt('/play/7')
  await expect.poll(() => plays(gym), { timeout: 30000 }).toBe(true)
  const coach = await coachCalls()
  await answer(gym, coach)
  await showsOnly(coach, gym)
  tell({ topic: 'fitness.emergency.locked', lockedUntil: null, lockedBy: 'rider-a' })
  await expect(gym.locator('.emergency-overlay')).toBeVisible()
  await facesAgain(coach, gym)
  await gym.waitForTimeout(1500)
  expect(await video(gym).evaluate(v => v.paused)).toBe(true)
  tell({ topic: 'fitness.emergency.released', by: 'rider-a', at: 1 })
  await expect(gym.locator('.emergency-overlay')).toHaveCount(0)
  await expect.poll(() => plays(gym), { timeout: 10000 }).toBe(true)
})

test('a video that the riders unlock under an open item plays, with its sound, when the item goes', async () => {
  labels = ['cardio']
  for (const [, , device] of RIDERS) rates.set(device, 75)
  const gym = await gymAt('/play/7', '&kiosk')
  await expect(gym.locator('.fitness-sidebar-devices')).toContainText('75', { timeout: 30000 })
  const coach = await coachCalls()
  await answer(gym, coach)
  await showsOnly(coach, gym)
  await gym.waitForTimeout(6000)
  for (const [, , device] of RIDERS) rates.set(device, 128)
  await gym.waitForTimeout(8000)
  expect(await video(gym).evaluate(v => v.paused)).toBe(true)
  await facesAgain(coach, gym)
  await expect.poll(() => plays(gym), { timeout: 20000 }).toBe(true)
  expect(await video(gym).evaluate(v => v.muted)).toBe(false)
})

test('a chart that fills the screen does not hide the caller', async ({}, info) => {
  const gym = await gymAt('/users')
  await gym.locator('.fitness-session-app__main').click({ timeout: 30000 })
  await expect(gym.locator('.fitness-session-app.fullscreen-mode')).toBeVisible()
  const coach = await coachCalls()
  await answer(gym, coach)
  const top = await card(gym).evaluate(node => { const { x, y, width, height } = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(x + width / 2, y + height / 2)) })
  expect(top).toBe(true)
  await gym.screenshot({ path: info.outputPath('chart.png') })
})

test('heart rates still lock and unlock a governed video during a call', async () => {
  labels = ['cardio']
  // A rider's zone counts from the first cool reading on.
  for (const [, , device] of RIDERS) rates.set(device, 75)
  const gym = await gymAt('/play/7', '&kiosk')
  await expect(gym.locator('.fitness-sidebar-devices')).toContainText('75', { timeout: 30000 })
  await gym.waitForTimeout(8000)
  expect(await video(gym).evaluate(v => v.paused).catch(() => true)).toBe(true)
  for (const [, , device] of RIDERS) rates.set(device, 128)
  await expect.poll(() => plays(gym), { timeout: 60000 }).toBe(true)
  const coach = await coachCalls()
  await answer(gym, coach)
  expect(await plays(gym)).toBe(true)
  for (const [, , device] of RIDERS) rates.set(device, 75)
  await expect.poll(() => video(gym).evaluate(v => v.paused), { timeout: 60000 }).toBe(true)
  await expect(card(gym)).toHaveCount(1)
  for (const [, , device] of RIDERS) rates.set(device, 128)
  await expect.poll(() => plays(gym), { timeout: 60000 }).toBe(true)
})

test('the call follows the page: the menu, a reload, and back', async ({}, info) => {
  const gym = await gymAt()
  await expect(gym.locator('.sidebar-footer')).toBeVisible({ timeout: 30000 })
  const coach = await coachCalls()
  await expect(card(gym).getByText('Jordan is calling')).toBeInViewport({ timeout: 30000 })
  await gym.screenshot({ path: info.outputPath('menu-ring.png') })
  await answer(gym, coach)
  await expect(gym.locator('.sidebar-footer .call-participant')).toBeVisible()
  await expect(card(gym)).toHaveCount(1)
  expect(await gym.evaluate(() => Boolean(document.activeElement.closest('.call-participant')))).toBe(true)
  // Not inside the card that reloads the screen when it is held.
  await expect(gym.locator('.device-container .call-participant')).toHaveCount(0)
  await coach.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(gym.locator('.fitness-call-stage')).toBeVisible({ timeout: 20000 })
  await gym.screenshot({ path: info.outputPath('menu-timer.png') })
  await gym.reload()
  await expect(gym.locator('.fitness-call-stage')).toBeVisible({ timeout: 40000 })
  await expect(card(gym)).toHaveCount(1)
  await expect.poll(() => report?.answered).toBe(true)
  await coach.getByRole('button', { name: 'End', exact: true }).click()
  await expect(card(gym)).toHaveCount(0, { timeout: 15000 })
  await expect(gym.locator('.fitness-call-stage')).toHaveCount(0)
})

test('with the player on the whole screen, the caller is a small card in a corner', async ({}, info) => {
  const gym = await gymAt('/play/7')
  await expect.poll(() => plays(gym), { timeout: 30000 }).toBe(true)
  const coach = await coachCalls()
  await answer(gym, coach)
  const picture = await video(gym).boundingBox()
  await gym.mouse.click(picture.x + picture.width / 2, picture.y + picture.height / 2)
  await expect(gym.locator('.call-participant--float')).toBeVisible({ timeout: 10000 })
  await expect(card(gym)).toHaveCount(1)
  await gym.screenshot({ path: info.outputPath('fullscreen.png') })
  expect(await plays(gym)).toBe(true)
  await coach.getByRole('button', { name: 'Full call', exact: true }).click()
  await expect(gym.locator('.call-shell')).toBeVisible({ timeout: 10000 })
  await expect(card(gym)).toHaveCount(0)
  // It covers the video, which waits.
  await expect.poll(() => video(gym).evaluate(v => v.paused)).toBe(true)
  await coach.getByRole('button', { name: 'In Fitness', exact: true }).click()
  await expect(card(gym)).toHaveCount(1)
  await expect(gym.locator('.call-shell')).toHaveCount(0)
  await expect.poll(() => plays(gym), { timeout: 10000 }).toBe(true)
})
