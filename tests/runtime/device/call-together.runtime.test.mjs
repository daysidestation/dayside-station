// What two people do together in a call through an app of its own: a game of chess and a video. The pages, the peer
// connection, the lease and the chess server are the real ones. No device is touched.
import { createServer } from 'node:http'
import { test, expect, chromium } from '@playwright/test'
import express from 'express'
import { createHomelineRouter } from '../../../__app_modules/household/homeline/server/api/homeline.mjs'
import { LiveChessService } from '../../../__app_modules/games/chess/server/application/LiveChessService.mjs'
import { createLiveChessRouter } from '../../../__app_modules/games/chess/server/api/liveChess.mjs'
import { BROWSER_ARGS, bundlePages, createCallLease, lessonRoutes, PAGE, POST_JS, serveCallBus } from './callStation.mjs'

let server, origin, browser, lease, context, tv, answer, chess, metered
const sockets = new Map()

test.beforeAll(async () => {
  const file = await bundlePages(`
      import '@mantine/core/styles.css'
      import React, { useState } from 'react'
      import { createRoot } from 'react-dom/client'
      import { MantineProvider } from '@mantine/core'
      import { MemoryRouter, Route, Routes } from 'react-router-dom'
      import InstructApp from '../__app_modules/learning/instruct/browser/InstructApp.jsx'
      import CallScreen from './src/composition/callScreen.jsx'
      import KidPage from './src/composition/tablet/KidPage.jsx'
      import { stageProviders } from './src/composition/stageProviders.js'
      const post = ${POST_JS}
      const place = (id, name, kind) => ({ id, name, location: 'Den', answer: 'ask', kind, busy: false, people: [] })
      const calls = { start: post('start'), resume: post('resume'), leaving: post('leaving'), ring: post('ring'), end: post('end'), Tutor: () => null,
        places: async () => ({ places: [place('den-tv', 'Den TV', 'screen'), place('tablet', 'Tablet', 'page')] }) }
      const at = location.pathname
      if (at === '/den-tv') window.__DAYSIDE_DEVICE_ID = 'den-tv'
      function Screen() { const [open, setOpen] = useState(true); return open ? <CallScreen device="den-tv" clear={() => setOpen(false)} /> : <p>Den TV menu</p> }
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
  app.use('/api', (_req, res) => res.json({}))
  app.get(/.*/, (_req, res) => res.type('html').send(PAGE))
  server = createServer(app)
  serveCallBus(server, { sockets, lease: () => lease })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  origin = `http://localhost:${server.address().port}`
  browser = await chromium.launch({ args: BROWSER_ARGS })
})
test.afterAll(async () => { await browser?.close(); server?.closeAllConnections(); server?.close() })

test.beforeEach(async () => {
  answer = 'drop-in'; tv = null; metered = []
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
