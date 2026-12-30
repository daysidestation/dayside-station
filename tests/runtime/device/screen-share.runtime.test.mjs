// A computer's screen, shown on a household screen: two real pages, a real peer connection, and the real
// lease and routes between them. The household screen is a page here; no device is touched.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { resolve as absolute } from 'node:path'
import { readFileSync } from 'node:fs'
import { test, expect, chromium } from '@playwright/test'
import { build as bundle } from 'esbuild'
import { sassPlugin } from './sassText.mjs'
import express from 'express'
import { WebSocketServer } from 'ws'
import { homelineCallKinds } from '../../../__app_modules/household/homeline/server/composition.mjs'
import { CallLeaseService } from '../../../__capabilities/calling/server/application/CallLeaseService.mjs'
import { createHomelineRouter } from '../../../__app_modules/household/homeline/server/api/homeline.mjs'

let server, origin, browser, startStation, lease, opened, refuseWake, inCharge
const sockets = new Map()

test.beforeAll(async () => {
  const { outputFiles } = await bundle({
    stdin: { resolveDir: absolute('frontend'), loader: 'jsx', contents: `
      import '@mantine/core/styles.css'
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import ScreenShare from '../__app_modules/household/homeline/browser/screen-share.mjs'
      import ScreenView from '../__app_modules/household/homeline/browser/screen-view.mjs'
      const root = createRoot(document.getElementById('app'))
      const tv = location.pathname.startsWith('/den-')
      if (tv) window.__DAYSIDE_DEVICE_ID = location.pathname.slice(1) // as a rendered screen names itself
      root.render(tv ? <ScreenView device="den-tv" clear={() => { root.render(<p>Home page</p>) }} /> : <ScreenShare />)
    ` },
    alias: { '@shared-contracts': absolute('shared/contracts'), '@shared-interaction': absolute('shared/interaction'), '@': absolute('frontend/src'), react: absolute('frontend/node_modules/react'),
      'react-dom': absolute('frontend/node_modules/react-dom'), '@mantine': absolute('frontend/node_modules/@mantine') },
    nodePaths: [absolute('frontend/node_modules')],
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    loader: { '.js': 'jsx', '.svg': 'dataurl', '.woff2': 'dataurl' }, plugins: [sassPlugin()],
    jsx: 'automatic', write: false, bundle: true, minify: true, outdir: '/out',
  })
  const file = end => outputFiles.find(f => f.path.endsWith(end))?.text ?? ''
  const app = express()
  app.use(express.json(), (req, _res, next) => { req.isLocal = true; next() })
  app.get('/app.js', (_req, res) => res.type('js').send(file('.js')))
  app.get('/app.css', (_req, res) => res.type('css').send(file('.css')))
  app.get('/icon.svg', (_req, res) => res.type('svg').send(readFileSync('frontend/public/icon.svg')))
  app.get('/api/v1/device', (_req, res) => res.json({ ok: true, devices: [
    { id: 'den-tv', name: 'Den TV', capabilities: { screen: true } },
    { id: 'hall-speaker', name: 'Hall Speaker', capabilities: { screen: false } }] }))
  // The den has two screens, a TV and a monitor: one device, two pages.
  app.get('/api/v1/device/:id/screens', (_req, res) => res.json(screensNow()))
  app.use('/api/v1/homeline', (req, res, next) => createHomelineRouter({ leaseService: lease })(req, res, next))
  app.use('/api', (_req, res) => res.json({}))
  app.get(/.*/, (_req, res) => res.type('html').send('<!doctype html><link rel=stylesheet href=/app.css><div id=app></div><script src=/app.js></script>'))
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
  // Chromium's own test picture stands in for the picker and the screen.
  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] })
})
test.afterAll(async () => { await browser?.close(); server?.closeAllConnections(); server?.close() })

let context
test.beforeEach(async () => {
  refuseWake = false
  inCharge = 'den-tv'
  opened = []
  context = await browser.newContext({ viewport: { width: 460, height: 620 } })
  // The two ends find each other in the house: no outside server is ever named to the browser.
  await context.addInitScript(() => {
    const Real = window.RTCPeerConnection
    window.outside = []
    window.connections = []
    const capture = navigator.mediaDevices?.getDisplayMedia?.bind(navigator.mediaDevices)
    if (capture) navigator.mediaDevices.getDisplayMedia = wanted => { window.asked = wanted; return capture(wanted) }
    window.RTCPeerConnection = class extends Real { constructor(config) { super(config); window.connections.push(this); window.outside.push(...(config?.iceServers ?? [])) } }
  })
  const device = { getState: async () => ({ power: { state: 'on' } }) }
  startStation = () => { lease = new CallLeaseService({
    kinds: homelineCallKinds,
    deviceService: { get: id => (id === 'den-tv' ? device : null) },
    wakeAndLoadService: { execute: async (id, query) => {
      if (refuseWake) return { ok: false, error: 'Screen not connected' }
      expect(query).toEqual({ display: 'app:screen-view/den-tv' })
      const tv = await context.newPage()
      await tv.setViewportSize({ width: 1280, height: 720 })
      await tv.goto(origin + '/' + inCharge)
      opened.push(tv)
      return { ok: true }
    } },
    deviceOf: id => (id === 'den-monitor' ? 'den-tv' : id),
    logger: { info() {}, warn() {} },
    clock: { now: () => Date.now() },
    scheduler: { after: (ms, run) => { const t = setTimeout(run, ms); return () => clearTimeout(t) }, wait: async () => {} },
    identityIssuer: { newCallId: randomUUID, newDispatchId: randomUUID, newTvPeerId: randomUUID, newCredential: randomUUID },
  }) }
  startStation()
})
test.afterEach(() => context.close())

const picture = page => page.evaluate(() => { const v = document.querySelector('video'); return v && { w: v.videoWidth, t: v.currentTime } })
async function share() {
  const page = await context.newPage()
  await page.goto(origin + '/share/screen')
  // Only what can show a picture is offered.
  await page.getByRole('button', { name: 'Screen: Den TV' }).click()
  await expect(page.getByRole('menuitem')).toHaveText(['Den TV'])
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Share on Den TV' }).click()
  return page
}

test('the shared picture plays on the screen, and Stop gives the screen back', async ({}, info) => {
  const page = await share()
  await expect(page.getByText('Showing on Den TV')).toBeVisible({ timeout: 20000 })
  const [tv] = opened
  // This browser allows sound, so the share keeps its own.
  expect(await tv.evaluate(() => document.querySelector('video').muted)).toBe(false)
  // The whole picture goes out, and a busy computer may not shrink it.
  await expect.poll(() => page.evaluate(() => window.connections.at(-1).getSenders().find(s => s.track?.kind === 'video').getParameters().degradationPreference)).toBe('maintain-resolution')
  expect(await page.evaluate(() => window.asked)).toMatchObject({ video: { width: { max: 1920 }, height: { max: 1080 } } })
  for (const end of [page, tv]) expect(await end.evaluate(() => window.outside)).toEqual([])
  await expect.poll(async () => (await picture(tv))?.w, { timeout: 15000 }).toBeGreaterThan(0)
  const before = (await picture(tv)).t
  await expect.poll(async () => (await picture(tv)).t).toBeGreaterThan(before)
  await expect.poll(() => lease.hasActive('den-tv')).toBe(true)
  await page.screenshot({ path: info.outputPath('sharing.png') })
  await tv.screenshot({ path: info.outputPath('tv.png') })
  await page.getByRole('button', { name: 'Stop sharing' }).click()
  await expect(page.getByRole('status')).toHaveText('Stopped sharing to Den TV.')
  await expect(tv.getByText('Home page')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Share on Den TV' })).toBeVisible()
  await expect.poll(() => lease.hasActive('den-tv')).toBe(false)
  await page.screenshot({ path: info.outputPath('choose.png') })
})

test('closing the window gives the screen back', async () => {
  const page = await share()
  await expect(page.getByText('Showing on Den TV')).toBeVisible({ timeout: 20000 })
  await page.close({ runBeforeUnload: true })
  await expect(opened[0].getByText('Home page')).toBeVisible()
  await expect.poll(() => lease.hasActive('den-tv')).toBe(false)
})

test('a screen that cannot be opened says so, and can be tried again', async ({}, info) => {
  refuseWake = true
  const page = await share()
  await expect(page.getByRole('alert')).toContainText('could not be opened')
  await page.screenshot({ path: info.outputPath('failed.png') })
  refuseWake = false
  await page.getByRole('button', { name: 'Share on Den TV' }).click()
  await expect(page.getByText('Showing on Den TV')).toBeVisible({ timeout: 20000 })
})

test('a computer that does not start capturing says so; pressing Cancel opens what to do when there was nothing to pick', async () => {
  const page = await browser.newPage()
  await page.goto(origin + '/share/screen')
  const refuse = (name, words = 'Timeout starting video source') => page.evaluate(([as, why]) => { navigator.mediaDevices.getDisplayMedia = async () => { throw new DOMException(why, as) } }, [name, words])
  const help = page.getByText('this computer is giving it no pictures')
  await expect(page.getByText('Nothing to pick, or Share is grey?')).toBeVisible()
  await expect(help).toBeHidden()
  await refuse('NotAllowedError', 'Permission denied')
  await page.getByRole('button', { name: 'Share on Den TV' }).click()
  await expect(page.getByRole('button', { name: 'Share on Den TV' })).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(help).toBeVisible()
  await refuse('NotAllowedError', 'Permission denied by system')
  await page.getByRole('button', { name: 'Share on Den TV' }).click()
  await expect(page.getByRole('alert')).toContainText('does not let Chrome record the screen')
  await refuse('AbortError')
  await page.getByRole('button', { name: 'Share on Den TV' }).click()
  await expect(page.getByRole('alert')).toContainText('did not start capturing')
  expect(lease.hasActive('den-tv')).toBe(false)
  await page.close()
})

test('a station that restarts mid-share leaves the picture up, and Stop still gives the screen back', async () => {
  const page = await share()
  await expect(page.getByText('Showing on Den TV')).toBeVisible({ timeout: 20000 })
  const [tv] = opened
  // The new station knows nothing of the share, and every live connection drops.
  startStation()
  for (const socket of sockets.values()) socket.terminate()
  const before = (await picture(tv)).t
  await expect.poll(async () => (await picture(tv)).t, { timeout: 15000 }).toBeGreaterThan(before + 3)
  const stopped = Date.now()
  await page.getByRole('button', { name: 'Stop sharing' }).click()
  await expect(page.getByRole('button', { name: 'Share on Den TV' })).toBeVisible()
  await expect(tv.getByText('Home page')).toBeVisible({ timeout: 60000 })
  expect(Date.now() - stopped).toBeLessThan(15000)
})

let revision = 0
const screensNow = () => ({ ready: true, epoch: 'boot', revision, companion: null,
  screens: ['den-tv', 'den-monitor'].map(page => ({ id: page, name: page, page, power: 'on', role: page === inCharge ? 'main' : 'sidecar' })) })
/** The station's word that the other screen now has charge. */
const handOver = to => {
  inCharge = to
  revision += 1
  for (const id of ['den-tv', 'den-monitor']) for (const socket of sockets.values()) {
    socket.send(JSON.stringify({ topic: `device-screens:${id}`, ...screensNow() }))
  }
}

test('a TV switched off mid-share ends it and says why; sharing again opens on the monitor', async () => {
  const page = await share()
  await expect(page.getByText('Showing on Den TV')).toBeVisible({ timeout: 20000 })
  handOver('den-monitor')
  await expect(opened[0].getByText('Home page')).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('the other screen in the room took over')
  await expect.poll(() => lease.hasActive('den-tv')).toBe(false)
  // The device stays on offer with its TV off.
  await page.getByRole('button', { name: 'Share on Den TV' }).click()
  await expect(page.getByText('Showing on Den TV')).toBeVisible({ timeout: 20000 })
  expect(new URL(opened[1].url()).pathname).toBe('/den-monitor')
  await expect.poll(async () => (await picture(opened[1]))?.w, { timeout: 15000 }).toBeGreaterThan(0)
})
