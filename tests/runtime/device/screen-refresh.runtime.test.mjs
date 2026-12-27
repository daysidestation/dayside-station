// An open screen takes a new build by itself: a real page, a real reload, and a stand-in station that is deployed to.
import { createServer } from 'node:http'
import { resolve as absolute } from 'node:path'
import { test, expect, chromium } from '@playwright/test'
import { build as bundle } from 'esbuild'
import { WebSocketServer } from 'ws'

let server, origin, browser, live, served, sockets
test.beforeAll(async () => {
  const { outputFiles } = await bundle({
    stdin: { resolveDir: absolute('frontend'), loader: 'jsx', contents: `
      import React, { useState } from 'react'
      import { createRoot } from 'react-dom/client'
      import { ScreenRefresh } from '../__capabilities/screen-host/browser/refresh.mjs'
      import { useDeviceActivity } from './src/lib/deviceActivity/useDeviceActivity.js'
      import { wsService } from './src/services/WebSocketService.js'
      wsService.connect()
      const running = document.querySelector('meta[name=running]').content
      const reading = { schema: 'reading.session', payload: { workId: 'a-document' } }
      function Screen() {
        const [open, setOpen] = useState(location.search === '?open')
        useDeviceActivity(open ? reading : null)
        return <><p>Running {running}</p>{open && <button onClick={() => setOpen(false)}>Close</button>}
          <ScreenRefresh enabled={location.pathname !== '/off'} running={running} /></>
      }
      createRoot(document.getElementById('app')).render(<Screen />)
    ` },
    alias: { '@shared-contracts': absolute('shared/contracts'), '@shared-interaction': absolute('shared/interaction'), '@': absolute('frontend/src'),
      react: absolute('frontend/node_modules/react'), 'react-dom': absolute('frontend/node_modules/react-dom') },
    nodePaths: [absolute('frontend/node_modules')],
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    loader: { '.js': 'jsx', '.svg': 'dataurl', '.woff2': 'dataurl', '.css': 'empty', '.scss': 'empty' },
    jsx: 'automatic', write: false, bundle: true, minify: true, outdir: '/out',
  })
  const script = outputFiles.find(({ path }) => path.endsWith('.js')).text
  server = createServer((req, res) => {
    if (req.url === '/app.js') return res.setHeader('content-type', 'text/javascript').end(script)
    if (req.url.startsWith('/api/')) return res.setHeader('content-type', 'application/json').end('{}')
    res.setHeader('content-type', 'text/html').end(`<!doctype html><meta name="dayside-build" content="${live}" />
      <meta name="running" content="${served ?? live}"><div id=app></div><script src=/app.js></script>`)
  })
  sockets = new Set()
  new WebSocketServer({ server }).on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  origin = `http://localhost:${server.address().port}`
  browser = await chromium.launch()
})
test.afterAll(async () => { await browser?.close(); server?.closeAllConnections(); server?.close() })

let context
test.beforeEach(async () => { live = 'one'; served = null; context = await browser.newContext() })
test.afterEach(() => context.close())

async function open(path = '/') {
  const page = await context.newPage()
  await page.clock.install()
  await page.goto(origin + path)
  await expect(page.getByText('Running one')).toBeVisible()
  await expect.poll(() => sockets.size).toBe(1)
  return page
}
/** The station restarts on a new build, and the screen finds it again. */
async function deploy(page, build) {
  live = build
  for (const socket of sockets) socket.terminate()
  await expect.poll(async () => { await page.clock.runFor(1000); return sockets.size }, { timeout: 20000 }).toBe(1)
}
const minutes = async (page, count) => { for (let i = 0; i < count * 4; i += 1) await page.clock.runFor(15_000) }

test('a screen left alone comes back on the new build', async () => {
  const page = await open()
  await deploy(page, 'two')
  await expect(page.getByText('Running one')).toBeVisible()
  await minutes(page, 8)
  await expect(page.getByText('Running two')).toBeVisible()
})

test('an open document keeps the page until it is closed and left', async () => {
  const page = await open('/?open')
  await deploy(page, 'two')
  await minutes(page, 20)
  await expect(page.getByText('Running one')).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()
  await minutes(page, 4)
  await expect(page.getByText('Running one')).toBeVisible()
  await minutes(page, 4)
  await expect(page.getByText('Running two')).toBeVisible()
})

test('a page that comes back old is not reloaded again', async () => {
  const page = await open()
  let loads = 0
  page.on('load', () => { loads += 1 })
  served = 'one'
  await deploy(page, 'two')
  await minutes(page, 8)
  await expect.poll(() => loads).toBe(1)
  await expect.poll(() => sockets.size).toBe(1)
  await minutes(page, 30)
  expect(loads).toBe(1)
})

test('a screen without the setting stays as it is', async () => {
  const page = await open('/off')
  await deploy(page, 'two')
  await minutes(page, 20)
  await expect(page.getByText('Running one')).toBeVisible()
})
