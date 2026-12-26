import { createServer } from 'node:https'
import { test, expect as assert, chromium } from '@playwright/test'
import { build as bundle } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { resolve as absolute } from 'node:path'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { build } from '../../../tools/device/build.mjs'
import { registry } from '../../../tools/device/registry.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'

const video = 'https://youtu.be/amlOe66kYTw?t=62&x=a%2Bb#part'

// Each step opens a real extension tab, which can pass 5 s on a busy machine.
const expect = assert.configure({ timeout: 15000 })
let server, origin, sent = []
const answers = {
  '/api/v1/device/config': { devices: { tv: { name: 'Library', fleet: true } } },
  '/api/v1/share/preview': { kind: 'video', title: 'Overture', contentId: 'youtube:amlOe66kYTw' },
  '/api/v1/share/targets': { targets: [{ id: 'reading', device: 'tv' }] },
}
const note = page => page.getByRole('textbox', { name: 'Note', exact: true })
test.use({ ignoreHTTPSErrors: true })


test.beforeAll(async () => {
  // Mount the production share surface and fragment reader in isolation.
  const result = await bundle({
    stdin: { resolveDir: absolute('frontend'), loader: 'jsx', contents: `
      import { takeShareEntry } from './src/shareEntry.js'
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { BrowserRouter } from 'react-router-dom'
      import Share from './src/composition/share.jsx'
      localStorage.setItem('auth_token', 'synthetic')
      if (location.pathname.startsWith('/share')) createRoot(document.getElementById('app')).render(<BrowserRouter><Share takeEntry={takeShareEntry} /></BrowserRouter>)
    ` },
    alias: { '@shared-contracts': absolute('shared/contracts'), '@': absolute('frontend/src'), react: absolute('frontend/node_modules/react'),
      'react-dom': absolute('frontend/node_modules/react-dom'), '@mantine': absolute('frontend/node_modules/@mantine') },
    nodePaths: [absolute('frontend/node_modules')],
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    loader: { '.scss': 'empty', '.css': 'empty', '.js': 'jsx', '.svg': 'dataurl' },
    jsx: 'automatic', write: false, bundle: true, minify: true,
  })
  const script = result.outputFiles[0].contents
  // Chromium starts tabs created by extensions before Playwright can
  // intercept the navigation. Serve the entry document on loopback.
  const pem = execFileSync('openssl', ['req', '-newkey', 'rsa:2048', '-x509', '-nodes',
    '-subj', '/CN=127.0.0.1', '-days', '1', '-keyout', '-', '-out', '-'], { stdio: ['ignore','pipe','pipe'] })
  server = createServer({ key: pem, cert: pem }, (req, res) => {
    if (req.url === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript' })
      return res.end(script)
    }
    // Asked as soon as a page opens, which can be before Playwright intercepts it.
    if (req.url === '/api/v1/share/sort' || req.url === '/api/v1/share/link' || answers[req.url]) {
      let body = ''
      req.on('data', part => { body += part })
      return req.on('end', () => {
        if (req.url === '/api/v1/share/link') sent.push(JSON.parse(body))
        const nothing = req.url.endsWith('/preview') && body.includes('example.org')
        res.writeHead(nothing ? 404 : 200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(nothing ? { error: 'no_handler' } : answers[req.url] ?? { ok: true, destination: body.includes('eggs') ? 'food' : 'note' }))
      })
    }
    if (req.url === '/sw.js') {
      // The site's own worker passes the share page through to the network.
      res.writeHead(200, { 'Content-Type': 'application/javascript' })
      return res.end("self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', e => e.waitUntil(clients.claim())); self.addEventListener('fetch', e => { if (e.request.mode === 'navigate') e.respondWith(fetch(e.request)) })")
    }
    // The headers the station sends.
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "frame-ancestors 'self'",
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' })
    res.end('<div id="app"></div><script src="/app.js"></script>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = 'https://127.0.0.1:' + server.address().port
})

test.afterAll(() => {
  server?.close()
})

async function station(context) {
  sent = []
  await context.routeWebSocket('**/*', () => {})
  await context.route(/^https?:/, route => {
    const request = route.request()
    const { pathname, hostname } = new URL(request.url())
    if (hostname.endsWith('.youtube.com')) return route.fulfill({ contentType: 'text/html',
      body: `<yt-unified-share-panel-renderer><div id="share-targets"></div><input readonly value="${video}"></yt-unified-share-panel-renderer>` })
    if (hostname !== '127.0.0.1') return route.abort()
    if (pathname === '/share' || pathname === '/app.js') return route.continue()
    if (answers[pathname] || pathname === '/api/v1/share/sort' || pathname === '/api/v1/share/link') return route.continue()
    return route.fulfill({ json: { ok: true } })
  })
}

test('standalone /share accepts manual text without an extension', async ({ page }) => {
  await station(page.context())
  await page.goto(origin + '/share')
  await page.getByLabel('Link or text').fill('Manual entry')
  await page.getByText('Continue').click()
  await expect(note(page)).toHaveValue('Manual entry')
})

for (const name of ['share', 'youtube']) test('fresh ' + name + ' extension', async ({}, info) => {
  const m = resolve({ id: 'browser', platform: 'chromium', variant: 'extension', buildable: true,
    profiles: ['share/' + name], include: [], exclude: [], settings: {} }, discover('.', 'chromium'), new Map(), [])
  const artifact = await build(m, registry.get('chromium').adapter, info.outputPath('out'))
  const folder = info.outputPath('unpacked')
  execFileSync('unzip', ['-q', artifact.path, '-d', folder])
  expect(readdirSync(folder).filter(path => path.includes('youtube')).sort())
    .toEqual(name === 'share' ? [] : ['youtube-worker.js', 'youtube.js'])
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', ignoreHTTPSErrors: true, args: ['--ignore-certificate-errors', '--allow-insecure-localhost', '--disable-extensions-except=' + folder, '--load-extension=' + folder],
  })
  try {
    await station(context)
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    const options = () => context.pages().find(page => page.url().endsWith('/options.html'))
    await expect.poll(() => Boolean(options())).toBe(true)
    const form = options()
    await form.waitForLoadState()
    const address = form.getByLabel('Station address')
    await expect(address).toHaveValue('')
    await address.fill(origin)
    await form.getByText('Save station').click()
    await expect(form.getByRole('status')).toContainText('Saved')
    await worker.evaluate(() => chrome.storage.local.set({ surface: 'window' }))
    // Native Chrome menus live outside the page. Dispatch through Chromium's
    // registered event objects in the real extension service worker.
    const opened = context.waitForEvent('page')
    await worker.evaluate(() => chrome.contextMenus.onClicked.dispatch({
      menuItemId: 'share/send', selectionText: 'Selected + café', pageUrl: 'https://example.org'
    }))
    await expect(note(await opened)).toHaveValue('Selected + café')
    const routed = context.waitForEvent('page')
    await worker.evaluate(url => chrome.contextMenus.onClicked.dispatch({ menuItemId: 'share/send', linkUrl: url, pageUrl: 'https://example.org' }), video)
    const page = await routed
    const library = page.getByRole('button', { name: 'Library', exact: true })
    await expect(library).toBeVisible()
    expect(sent).toEqual([])
    await library.click()
    await expect(page.getByText('Sent to Library')).toBeVisible()
    expect(sent).toEqual([{ url: video, target: 'reading' }])
    // The toolbar button: media offers screens, any other page is a note.
    const press = async tab => {
      const before = context.pages()
      await worker.evaluate(async ([url, base]) => {
        await chrome.storage.session.set({ popout: base + '/share#url=' + encodeURIComponent(url) })
        await chrome.tabs.create({ url: 'popup.html' })
      }, [tab.url, origin])
      let panel
      await expect.poll(() => Boolean(panel = context.pages().find(page => !before.includes(page) && page.url().startsWith(origin)))).toBe(true)
      return panel
    }
    await expect((await press({ title: 'Overture', url: video })).getByRole('button', { name: 'Library', exact: true })).toBeVisible()
    await expect(note(await press({ title: 'A story', url: 'https://example.org/story' }))).toHaveValue('https://example.org/story')
    expect(sent).toHaveLength(1)
    for (const host of ['www', 'music']) {
      const site = await context.newPage()
      await site.goto('https://' + host + '.youtube.com/watch')
      const button = site.getByRole('button', { name: 'Share to Dayside' })
      if (name === 'share') await expect(button).toHaveCount(0)
      else {
        const shared = context.waitForEvent('page')
        await button.click()
        await expect((await shared).getByText('Overture')).toBeVisible()
      }
    }
  } finally {
    await context.close()
  }
})

test('one extension carries every feature, and the build decides which', async ({}, info) => {
  const m = resolve({ id: 'browser', platform: 'chromium', variant: 'extension', buildable: true,
    profiles: ['share/youtube', 'notes/capture', 'computer-activity/browser'],
    include: [], exclude: [], settings: {} }, discover('.', 'chromium'), new Map(), [])
  const artifact = await build(m, registry.get('chromium').adapter, info.outputPath('out'))
  const folder = info.outputPath('unpacked')
  execFileSync('unzip', ['-q', artifact.path, '-d', folder])
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', ignoreHTTPSErrors: true, args: ['--ignore-certificate-errors', '--allow-insecure-localhost', '--disable-extensions-except=' + folder, '--load-extension=' + folder],
  })
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    const errors = []
    context.on('weberror', e => errors.push(e.error().message))
    const page = await context.newPage()
    await page.goto(new URL('options.html', worker.url()).href)
    await expect(page.getByRole('heading', { name: 'Address bar' })).toBeVisible()
    await expect(page.getByText('Activity log: nothing is collected yet')).toBeVisible()
    await page.getByLabel('Station address').fill(origin)
    await page.getByText('Save station').click()
    await expect(page.getByRole('status')).toHaveText('Saved.')
    // The bookmark, run on a page as the browser would run it.
    const code = await page.getByRole('link', { name: 'Share to Dayside' }).getAttribute('href')
    const place = await context.newPage()
    await place.goto(origin + '/plain')
    const [asked, screen] = await place.evaluate(href => {
      let asked
      window.open = (...args) => { asked = args }
      ;(0, eval)(href.slice('javascript:'.length))
      const { availLeft, availTop, availWidth, availHeight } = window.screen
      return [asked, { availLeft, availTop, availWidth, availHeight }]
    }, code)
    expect(asked[0]).toBe(origin + '/share#url=' + encodeURIComponent(origin + '/plain') + '&title=')
    const at = Object.fromEntries(asked[2].split(',').map(part => part.split('=')))
    expect([at.width, at.height]).toEqual(['440', '680'])
    expect(Number(at.left) + 220).toBe(Math.round(screen.availLeft + screen.availWidth / 2))
    expect(Number(at.top) + 340).toBe(Math.round(screen.availTop + screen.availHeight / 2))
    await place.close()
    await worker.evaluate(() => chrome.storage.local.set({ surface: 'window' }))
    await page.screenshot({ path: info.outputPath('settings.png'), fullPage: true })
    const type = text => worker.evaluate(value => chrome.omnibox.onInputEntered.dispatch(value, 'currentTab'), text)
    let opened = context.waitForEvent('page')
    await type('Two eggs and toast')
    const typed = await opened
    await expect(typed.getByRole('tab', { name: 'Food' })).toHaveAttribute('aria-selected', 'true')
    await expect(typed.getByLabel('Food log')).toHaveValue('Two eggs and toast')
    await typed.getByRole('tab', { name: 'Journal' }).click()
    await expect(typed.getByLabel('Journal entry')).toHaveValue('Two eggs and toast')
    await typed.screenshot({ path: info.outputPath('typed.png') })
    // With nowhere to send it, what was typed stays on screen.
    await worker.evaluate(() => chrome.storage.local.remove('station'))
    opened = context.waitForEvent('page', page => page.url().includes('unsent.html'))
    await type('j Kept')
    const kept = await opened
    await expect(kept.getByLabel('Text to send')).toHaveValue('j Kept')
    await kept.setViewportSize({ width: 340, height: 330 })
    await kept.screenshot({ path: info.outputPath('unsent.png') })
    expect(await worker.evaluate(async () => { const all = await chrome.permissions.getAll(); return { origins: all.origins, permissions: all.permissions.sort() } })).toEqual({ origins: ['https://music.youtube.com/*', 'https://www.youtube.com/*'],
      permissions: ['activeTab', 'contextMenus', 'declarativeNetRequestWithHostAccess', 'storage'] })
    expect(errors).toEqual([])
  } finally {
    await context.close()
  }
})

test('the popout frames the station, signed in, and no other page can', async ({}, info) => {
  const m = resolve({ id: 'browser', platform: 'chromium', variant: 'extension', buildable: true,
    profiles: ['share/share'], include: [], exclude: [], settings: {} }, discover('.', 'chromium'), new Map(), [])
  const artifact = await build(m, registry.get('chromium').adapter, info.outputPath('out'))
  const folder = info.outputPath('unpacked')
  execFileSync('unzip', ['-q', artifact.path, '-d', folder])
  const launch = async () => {
    const context = await chromium.launchPersistentContext('', { channel: 'chromium', ignoreHTTPSErrors: true,
      args: ['--ignore-certificate-errors', '--allow-insecure-localhost', '--disable-extensions-except=' + folder, '--load-extension=' + folder] })
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    const base = new URL('.', worker.url()).href
    const open = async (hash, station = origin) => {
      const page = await context.newPage()
      await page.setViewportSize({ width: 440, height: 600 })
      await page.goto(base + 'options.html')
      await page.evaluate(([station, hash]) => Promise.all([chrome.storage.local.set({ station }), chrome.storage.session.set({ popout: station + '/share' + hash })]), [station, hash])
      await page.goto(base + 'popup.html')
      return page
    }
    return { context, open }
  }
  const fresh = await launch()
  const asking = await fresh.open('#text=Hello')
  await expect(asking.getByRole('button', { name: 'Allow' })).toBeVisible()
  await asking.screenshot({ path: info.outputPath('popout-ask.png') })
  await fresh.context.close()
  // Chrome's own question cannot be answered from a test, so the build is given the access it asks for.
  const manifest = JSON.parse(readFileSync(folder + '/manifest.json'))
  writeFileSync(folder + '/manifest.json', JSON.stringify({ ...manifest, host_permissions: ['https://127.0.0.1/*'] }))
  const { context, open } = await launch()
  try {
    // A person who signed in on the station's own page, where its worker is installed.
    const site = await context.newPage()
    await site.goto(origin + '/share')
    await site.evaluate(async () => { localStorage.setItem('signed-in-here', 'yes'); await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready })

    const popout = await open('#text=Hello')
    const inside = popout.frameLocator('iframe')
    await expect(inside.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('Hello')
    const frame = popout.frames().find(f => f.url().startsWith(origin))
    expect(await frame.evaluate(() => [localStorage.getItem('signed-in-here'), Boolean(navigator.serviceWorker.controller)])).toEqual(['yes', true])
    await popout.screenshot({ path: info.outputPath('popout.png') })

    // A station that moved forwards from its old address: the popout says so instead of showing a refused frame.
    const old = createServer({ key: server.key, cert: server.cert }, (req, res) => { res.writeHead(307, { Location: origin + req.url }); res.end() })
    await new Promise(done => old.listen(0, '127.0.0.1', done))
    const moved = await open('#text=Hello', 'https://127.0.0.1:' + old.address().port)
    await expect(moved.getByRole('button', { name: 'Open Settings' })).toBeVisible()
    await expect(moved.locator('iframe')).toHaveCount(0)
    await moved.screenshot({ path: info.outputPath('popout-moved.png') })
    old.close()

    // The refusal still stands for everyone else.
    const other = createServer({ key: server.key, cert: server.cert }, (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<iframe src="${origin}/share"></iframe>`) })
    await new Promise(done => other.listen(0, 'localhost', done))
    const thief = await context.newPage()
    await thief.goto('https://localhost:' + other.address().port)
    await thief.waitForTimeout(1000)
    expect(thief.frames().some(f => f.url().startsWith(origin))).toBe(false)
    other.close()
  } finally {
    await context.close()
  }
})
