// What two people do together in a call through an app of its own: a game of chess and a video. The pages, the peer
// connection, the lease and the chess server are the real ones. No device is touched.
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test, expect, chromium } from '@playwright/test'
import express from 'express'
import { createHomelineRouter } from '../../../__app_modules/household/homeline/server/api/homeline.mjs'
import { LiveChessService } from '../../../__app_modules/games/chess/server/application/LiveChessService.mjs'
import { createLiveChessRouter } from '../../../__app_modules/games/chess/server/api/liveChess.mjs'
import { BROWSER_ARGS, bundlePages, createCallLease, lessonRoutes, PAGE, POST_JS, serveCallBus } from './callStation.mjs'

let server, origin, browser, lease, context, tv, answer, chess, metered, plays
const sockets = new Map()

test.beforeAll(async () => {
  const file = await bundlePages(`
      import '@mantine/core/styles.css'
      import React, { useState } from 'react'
      import { createRoot } from 'react-dom/client'
      import { MantineProvider } from '@mantine/core'
      import { MemoryRouter, Route, Routes } from 'react-router-dom'
      import InstructApp from '../__app_modules/learning/instruct/browser/InstructApp.jsx'
      import CallShell from '../__capabilities/calling/browser/shell.mjs'
      import KidPage from './src/composition/tablet/KidPage.jsx'
      import { stageProviders as ours } from './src/composition/stageProviders.js'
      // Something nobody here has heard of. It is named in this list only.
      const tally = { label: 'Keep a tally', about: 'A made-up one', icon: () => null, start: () => ({ n: 0 }), readPlace: raw => (Number.isInteger(raw?.n) ? { n: raw.n } : null),
        words: { name: 'Tally', start: 'Count', give: 'Let them count', take: 'Count myself', leading: 'counting', close: 'Close tally' },
        Picker: ({ onPick }) => <button type="button" onClick={() => onPick({ id: 'birds', title: 'Birds' })}>Add Birds</button>,
        View: ({ place, leading, onMove }) => <button type="button" disabled={!leading} onClick={() => onMove({ n: place.n + 1 })}>{'Birds: ' + place.n}</button> }
      const stageProviders = new Map([...ours, ['sample.tally', tally]])
      const post = ${POST_JS}
      const place = (id, name, kind) => ({ id, name, location: 'Den', answer: 'ask', kind, busy: false, people: [] })
      const calls = { start: post('start'), resume: post('resume'), leaving: post('leaving'), ring: post('ring'), end: post('end'), Tutor: () => null,
        places: async () => ({ places: [place('den-tv', 'Den TV', 'screen'), place('tablet', 'Tablet', 'page')] }) }
      const at = location.pathname
      if (at === '/den-tv') window.__DAYSIDE_DEVICE_ID = 'den-tv'
      function Screen() { const [open, setOpen] = useState(true); return open ? <CallShell providers={stageProviders} device="den-tv" clear={() => setOpen(false)} /> : <p>Den TV menu</p> }
      createRoot(document.getElementById('app')).render(<MantineProvider>{at === '/den-tv' ? <Screen />
        : at === '/tablet' ? <MemoryRouter initialEntries={['/kid/robin']}><Routes><Route path="/kid/:userId" element={<KidPage />} /></Routes></MemoryRouter>
        : <MemoryRouter initialEntries={['/instruct?view=live']}><InstructApp api={{ sessions: async () => ({ sessions: [] }), calls, stageProviders }} /></MemoryRouter>}</MantineProvider>)
    `)
  const app = express()
  app.use(express.json(), (req, _res, next) => { req.isLocal = true; next() })
  app.get('/app.js', (_req, res) => res.type('js').send(file('.js')))
  app.get('/app.css', (_req, res) => res.type('css').send(file('.css')))
  lessonRoutes(app, { lease: () => lease, detail: () => ({ name: 'Jordan', person: 'jordan', answer }), kindOf: id => (id === 'tablet' ? 'page-visit' : 'visit') })
  app.use('/api/v1/homeline', (req, res, next) => createHomelineRouter({ leaseService: lease })(req, res, next))
  app.use('/api/v1/piano-games/chess/live', (req, res, next) => createLiveChessRouter({ liveChess: chess })(req, res, next))
  app.get('/api/v1/household/roster', (_req, res) => res.json({ users: [['alex', 'Alex'], ['robin', 'Robin'], ['jordan', 'Jordan']].map(([id, name]) => ({ id, name })) }))
  app.get('/api/v1/static/img/users/:id', (_req, res) => res.type('svg').send('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" width="512" height="512"><rect width="9" height="9" fill="#7ab"/><circle cx="4.5" cy="3.5" r="2" fill="#fff"/><circle cx="4.5" cy="9" r="3.5" fill="#fff"/></svg>'))
  const videos = [['plex:7', 'Sample Film', 'movie', 'leaf'], ['plex:8', 'Sample Song', 'track']].map(([id, title, type, itemType]) => ({ id, title, itemType, metadata: { type } }))
  app.get('/api/v1/content/query/search', (_req, res) => res.json({ items: videos }))
  app.get('/film.webm', (_req, res) => res.sendFile(resolve('tests/_fixtures/media/video/moving.webm'), { dotfiles: 'allow' }))
  app.get('/api/v1/play/:ref', (req, res) => { plays.push(req.query.resume); res.json({ id: 'plex:7', contentId: 'plex:7', title: 'Sample Film', mediaType: 'video', format: 'video', mediaUrl: '/film.webm', duration: 90 }) })
  app.get('/api/v1/queue/:ref', (_req, res) => res.json({ items: [{ id: 'plex:7', contentId: 'plex:7', title: 'Sample Film', mediaType: 'video' }] }))
  app.use('/api', (req, res) => { if (/play\/log/.test(req.url)) plays.push('log'); res.json({}) })
  app.get(/.*/, (_req, res) => res.type('html').send(PAGE))
  server = createServer(app)
  serveCallBus(server, { sockets, lease: () => lease })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  origin = `http://localhost:${server.address().port}`
  browser = await chromium.launch({ args: BROWSER_ARGS })
})
test.afterAll(async () => { await browser?.close(); server?.closeAllConnections(); server?.close() })

test.beforeEach(async () => {
  answer = 'drop-in'; tv = null; metered = []; plays = []
  let next = 0
  chess = new LiveChessService({ idFactory: () => `g${next += 1}`,
    guestBudget: { open: async session => { metered.push(session); return { enabled: false } } },
    announcer: { announce: message => { for (const socket of sockets.values()) if (socket.asked.has('chess-live')) socket.send(JSON.stringify({ topic: 'chess-live', ...message })) } } })
  context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  lease = createCallLease({ sockets, devices: ['den-tv', 'tablet'], open: async () => { tv = await context.newPage(); await tv.goto(origin + '/den-tv') } })
})
test.afterEach(() => context.close())

async function caller(offer, place = 'Den TV') {
  const page = await context.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(origin + '/teacher')
  if (offer) await page.getByRole('button', { name: offer }).click()
  await page.getByRole('button', { name: 'Call ' + place }).click()
  return page
}
const square = (page, at) => page.locator(`[data-square="${at}"]`)
const move = async (page, from, to) => { await square(page, from).click(); await square(page, to).click() }
const stands = (page, at, piece) => expect(square(page, at)).toHaveAttribute('aria-label', `${at} — ${piece}`, { timeout: 15000 })

test('two people play chess in a call, through hiding, reloads and closing', async ({}, info) => {
  const teacher = await caller()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 30000 })
  await teacher.getByRole('button', { name: /^Play chess/ }).click()
  await teacher.screenshot({ path: info.outputPath('picker.png') })
  await expect(teacher.getByRole('button', { name: 'Jordan' })).toHaveCount(0)
  await teacher.getByRole('button', { name: 'Alex' }).click()
  for (const page of [teacher, tv]) await stands(page, 'e2', 'wP')
  await move(tv, 'e2', 'e4'); await stands(teacher, 'e4', 'wP')
  await move(teacher, 'e7', 'e5'); await stands(tv, 'e5', 'bP')
  await teacher.screenshot({ path: info.outputPath('teacher-board.png') })
  await tv.screenshot({ path: info.outputPath('tv-board.png') })

  await teacher.getByRole('button', { name: 'Faces', exact: true }).click()
  await expect(tv.locator('.call-shell')).toHaveAttribute('data-view', 'side-by-side')
  await teacher.getByRole('button', { name: 'Board and faces' }).click()
  await expect(square(tv, 'g1')).toBeVisible()
  await move(tv, 'g1', 'f3'); await stands(teacher, 'f3', 'wN')
  await move(teacher, 'b8', 'c6'); await stands(tv, 'c6', 'bN')

  await tv.reload(); await stands(tv, 'c6', 'bN')
  await teacher.reload(); await stands(teacher, 'f3', 'wN')
  await move(tv, 'f1', 'b5'); await stands(teacher, 'b5', 'wB')

  await teacher.getByRole('button', { name: 'Put the board away' }).click()
  await expect(tv.locator('.shared-chess')).toHaveCount(0)
  expect(chess.list()).toMatchObject([{ id: 'live-g1', state: 'playing' }])
  expect(metered).toEqual([])
  await teacher.getByRole('button', { name: /^Play chess/ }).click()
  await teacher.getByRole('button', { name: 'Alex' }).click()
  await stands(tv, 'b5', 'wB')
  expect(chess.list()).toHaveLength(1)
})

test('a caller sits at the partner’s place, and the game on the tablet goes on', async ({}, info) => {
  answer = 'ask'
  const offer = await chess.offer({ host: { id: 'alex', name: 'Alex' }, deviceId: 'piano' })
  await chess.join(offer.id, { player: { id: 'robin', name: 'Robin' }, deviceId: 'tablet' })
  const tablet = await context.newPage()
  await tablet.setViewportSize({ width: 1024, height: 640 })
  await tablet.goto(origin + '/tablet?device=tablet')
  await stands(tablet, 'e2', 'wP')
  const teacher = await caller(null, 'Tablet')
  const seat = tablet.locator('.caller-seat')
  await expect(seat.getByRole('button', { name: 'Answer' })).toBeVisible({ timeout: 20000 })
  await expect(tablet.locator('.call-shell')).toHaveCount(0)
  await tablet.screenshot({ path: info.outputPath('ring.png') })
  await seat.getByRole('button', { name: 'Answer' }).click()
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 20000 })
  await expect.poll(() => seat.locator('video').evaluate(video => video.videoWidth), { timeout: 20000 }).toBeGreaterThan(0)
  await chess.move(offer.id, { by: 'alex', ply: 0, from: 'e2', to: 'e4' })
  await stands(tablet, 'e4', 'wP')
  await move(tablet, 'e7', 'e5')
  await expect.poll(() => chess.get(offer.id).fen).toContain('4p3')
  await tablet.screenshot({ path: info.outputPath('call.png') })
  await seat.getByRole('button', { name: 'Leave the call' }).click()
  await expect(seat).toHaveCount(0)
  await stands(tablet, 'e5', 'bP')
})

test('a made-up provider works, and nothing goes on after the call', async () => {
  await context.addInitScript(() => {
    const made = window.made = { tracks: [], peers: [], timers: new Set() }
    const media = navigator.mediaDevices, open = media.getUserMedia.bind(media), Peer = window.RTCPeerConnection
    media.getUserMedia = async wanted => { const stream = await open(wanted); made.tracks.push(...stream.getTracks()); return stream }
    window.RTCPeerConnection = class extends Peer { constructor(config) { super(config); made.peers.push(this) } }
    const start = window.setInterval.bind(window), stop = window.clearInterval.bind(window)
    window.setInterval = (run, ms, ...rest) => { const id = start(run, ms, ...rest); made.timers.add(id); return id }
    window.clearInterval = id => { made.timers.delete(id); stop(id) }
  })
  const teacher = await caller(/^Keep a tally/)
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 30000 })
  await teacher.getByRole('button', { name: 'Add Birds' }).click()
  await teacher.getByRole('button', { name: 'Count', exact: true }).click()
  await teacher.getByRole('button', { name: 'Birds: 0' }).click()
  await expect(tv.getByRole('button', { name: 'Birds: 1' })).toBeDisabled()
  await teacher.getByRole('button', { name: 'Let them count' }).click()
  await tv.getByRole('button', { name: 'Birds: 1' }).click()
  await expect(teacher.getByRole('button', { name: 'Birds: 2' })).toBeDisabled()

  await teacher.getByRole('button', { name: 'End', exact: true }).click()
  await expect(tv.getByText('Den TV menu')).toBeVisible({ timeout: 20000 })
  const left = page => page.evaluate(() => ({ live: window.made.tracks.filter(track => track.readyState === 'live').length, open: window.made.peers.filter(peer => peer.connectionState !== 'closed').length, used: window.made.tracks.length > 0 && window.made.peers.length > 0 }))
  for (const page of [teacher, tv]) await expect.poll(() => left(page), { timeout: 10000 }).toEqual({ live: 0, open: 0, used: true })
  // The page's own go on: each looks after its line to the station, and the teacher's asks for the list of lessons.
  await expect.poll(() => teacher.evaluate(() => window.made.timers.size)).toBeLessThanOrEqual(2)
  await expect.poll(() => tv.evaluate(() => window.made.timers.size)).toBeLessThanOrEqual(1)
})

const film = page => page.locator('.visit-video video').first()
const at = page => film(page).evaluate(video => video.currentTime)
const paused = page => film(page).evaluate(video => video.paused)
const apart = async (one, other) => { const [a, b] = await Promise.all([at(one), at(other)]); return Math.abs(a - b) }

test('two people watch a video in step, each with their own copy', async ({}, info) => {
  // This screen's clock is 40 seconds ahead of the caller's.
  await context.addInitScript(() => { if (location.pathname === '/den-tv') { const now = Date.now.bind(Date); Date.now = () => now() + 40_000 } })
  const teacher = await caller(/^Watch together/)
  await expect(teacher.getByText('On the line')).toBeVisible({ timeout: 30000 })
  await teacher.getByLabel('Find a video').fill('sample')
  await expect(teacher.getByText('Sample Song')).toHaveCount(0)
  await teacher.getByRole('button', { name: 'Add Sample Film' }).click()
  await teacher.getByRole('button', { name: 'Watch', exact: true }).click()
  for (const page of [teacher, tv]) await expect.poll(() => paused(page), { timeout: 30000 }).toBe(false)
  await expect.poll(() => apart(teacher, tv), { timeout: 15000 }).toBeLessThan(1)
  await expect(tv.getByRole('button', { name: 'Pause' })).toHaveCount(0)
  await teacher.screenshot({ path: info.outputPath('teacher-video.png') })
  await tv.screenshot({ path: info.outputPath('tv-video.png') })

  // Each end has its own loudness, for the length of the call.
  await teacher.getByLabel('Sample Film there').fill('30')
  const loud = page => film(page).evaluate(video => video.volume)
  await expect.poll(() => loud(tv)).toBeLessThan(0.5)
  await teacher.getByLabel('Sample Film here').fill('20')
  await expect.poll(() => loud(teacher)).toBeLessThan(0.3)

  await teacher.getByRole('button', { name: 'Pause' }).click()
  for (const page of [teacher, tv]) await expect.poll(() => paused(page)).toBe(true)
  await tv.waitForTimeout(2500)
  expect(await loud(tv)).toBeLessThan(0.5)
  expect(await apart(teacher, tv)).toBeLessThan(1)
  await teacher.getByRole('button', { name: 'Forward 10 seconds' }).click()
  await teacher.getByRole('button', { name: 'Forward 10 seconds' }).click()
  await expect.poll(() => at(tv)).toBeGreaterThan(18)
  await teacher.getByRole('button', { name: 'Play', exact: true }).click()
  for (const page of [teacher, tv]) await expect.poll(() => paused(page)).toBe(false)

  // Either page comes back within a second of the other.
  for (const page of [tv, teacher]) {
    await page.reload()
    await expect(film(page)).toBeAttached({ timeout: 30000 })
    await expect.poll(async () => !await paused(page) && await apart(teacher, tv) < 1, { timeout: 20000 }).toBe(true)
  }

  // Hidden, it goes on. The lead changes hands, and the one who gave it away has no buttons left.
  await teacher.getByRole('button', { name: 'Faces', exact: true }).click()
  await expect(tv.locator('.call-shell')).toHaveAttribute('data-view', 'side-by-side')
  const before = await at(tv)
  await expect.poll(() => at(tv)).toBeGreaterThan(before + 1)
  await teacher.getByRole('button', { name: 'Video and faces' }).click()
  await teacher.getByRole('button', { name: 'Let them lead' }).click()
  await expect(teacher.locator('.visit-video button')).toHaveCount(0)
  await film(teacher).evaluate(video => video.pause())
  await expect.poll(() => paused(teacher)).toBe(false)
  expect(await paused(tv)).toBe(false)
  await tv.getByRole('button', { name: 'Pause' }).click()
  await expect.poll(() => paused(teacher)).toBe(true)
  await tv.getByRole('button', { name: 'Play', exact: true }).click()

  // It stops at the end by itself, and starts again from the beginning.
  await tv.getByLabel('Place in the video').fill('88')
  await tv.getByLabel('Place in the video').blur()
  for (const page of [teacher, tv]) await expect.poll(async () => await at(page) > 88 && paused(page), { timeout: 15000 }).toBe(true)
  await tv.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => at(teacher)).toBeLessThan(10)
  expect(new Set(plays)).toEqual(new Set(['false']))
  await teacher.getByRole('button', { name: 'Close video' }).click()
  await expect(tv.locator('video[src*="film"]')).toHaveCount(0)
})
