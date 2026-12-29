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
let server, origin, sent = [], kept = []
// Set while the station is made to answer nothing.
let hold = null, release
const answers = {
  '/api/v1/device/config': { devices: { tv: { name: 'Library', fleet: true } } },
  '/api/v1/share/preview': { kind: 'video', title: 'Overture', contentId: 'youtube:amlOe66kYTw' },
  '/api/v1/notes/notebooks': { notebook: { id: 'inbox', title: 'Inbox' }, created: false },
  '/api/v1/notes': { id: 'n' },
  '/api/v1/share/targets': { targets: [{ id: 'reading', device: 'tv' }] },
}
const note = page => page.getByRole('textbox', { name: 'Note', exact: true })
test.use({ ignoreHTTPSErrors: true })
// Each test builds an extension and starts a browser or two; the usual 30 s is not enough on a busy computer.
test.describe.configure({ timeout: 120_000 })


test.beforeAll(async () => {
  // Mount the production share surface and fragment reader in isolation.
  const result = await bundle({
    stdin: { resolveDir: absolute('frontend'), loader: 'jsx', contents: `
      import { takeShareEntry } from './src/shareEntry.js'
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { BrowserRouter } from 'react-router-dom'
      import Share from './src/composition/share.jsx'
      localStorage.setItem('ds_token', 'synthetic')
      if (location.pathname === '/share') createRoot(document.getElementById('app')).render(<BrowserRouter><Share takeEntry={takeShareEntry} /></BrowserRouter>)
    ` },
    alias: { '@shared-contracts': absolute('shared/contracts'), '@shared-interaction': absolute('shared/interaction'), '@': absolute('frontend/src'), react: absolute('frontend/node_modules/react'),
      'react-dom': absolute('frontend/node_modules/react-dom'), '@mantine': absolute('frontend/node_modules/@mantine') },
    nodePaths: [absolute('frontend/node_modules')],
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    loader: { '.scss': 'empty', '.css': 'empty', '.js': 'jsx', '.svg': 'dataurl' },
    // Vite's `?raw`: the file as text, and `?url`: its address, for the PDF reader that the remote's player can load.
    plugins: [{ name: 'raw', setup: b => b.onLoad({ filter: /./, namespace: 'file' }, args => args.suffix === '?raw' ? { contents: readFileSync(args.path, 'utf8'), loader: 'text' }
      : args.suffix === '?url' ? { contents: 'export default ""', loader: 'js' } : null) }],
    jsx: 'automatic', write: false, bundle: true, minify: true,
  })
  const script = result.outputFiles[0].contents
  // Chromium starts tabs created by extensions before Playwright can
  // intercept the navigation. Serve the entry document on loopback.
  const pem = execFileSync('openssl', ['req', '-newkey', 'rsa:2048', '-x509', '-nodes',
    '-subj', '/CN=127.0.0.1', '-days', '1', '-keyout', '-', '-out', '-'], { stdio: ['ignore','pipe','pipe'] })
  server = createServer({ key: pem, cert: pem }, async (req, res) => {
    if (hold) await hold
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
        if (req.url === '/api/v1/notes') kept.push(JSON.parse(body))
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
    // A fresh browser on a busy computer has taken 12 s to open it.
    await expect.poll(() => Boolean(options()), { timeout: 45_000 }).toBe(true)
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
    const library = page.getByRole('button', { name: 'Play now on Library' })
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
    await expect((await press({ title: 'Overture', url: video })).getByRole('button', { name: 'Play now on Library' })).toBeVisible()
    // No tab holds this one, and the station finds no article in it: its link can be kept.
    await expect((await press({ title: 'A story', url: 'https://example.org/story' })).getByRole('button', { name: 'Save link' })).toBeVisible()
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
    await expect(kept.getByRole('status')).toContainText('needs your station’s address first')
    await expect(kept.getByRole('button', { name: 'Open Settings' })).toBeVisible()
    await expect(kept.getByRole('button', { name: 'Send to Dayside' })).toBeHidden()
    await kept.setViewportSize({ width: 340, height: 330 })
    await kept.screenshot({ path: info.outputPath('unsent.png') })
    // A station is saved: the same page can send it, and says why when it cannot.
    await worker.evaluate(station => chrome.storage.local.set({ station }), origin)
    await expect(kept.getByRole('button', { name: 'Send to Dayside' })).toBeVisible()
    await expect(kept.getByRole('button', { name: 'Open Settings' })).toBeHidden()
    await kept.getByLabel('Text to send').fill('x'.repeat(16385))
    await kept.getByRole('button', { name: 'Send to Dayside' }).click()
    await expect(kept.getByRole('status')).toHaveText('Not sent. It is too long to send this way.')
    expect(await worker.evaluate(async () => { const all = await chrome.permissions.getAll(); return { origins: all.origins, permissions: all.permissions.sort() } })).toEqual({ origins: ['https://music.youtube.com/*', 'https://www.youtube.com/*'],
      permissions: ['activeTab', 'contextMenus', 'declarativeNetRequestWithHostAccess', 'scripting', 'storage', 'webRequest'] })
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

    // What is being shared is there at once, before the station has answered anything.
    hold = new Promise(done => { release = done })
    const early = await open('#url=https%3A%2F%2Fyoutu.be%2Faqz-KE-bpKQ&title=A+film')
    await expect(early.locator('#about')).toHaveText('A film')
    await expect(early.locator('#from')).toHaveText('youtu.be')
    await expect(early.locator('.pill').first()).toBeVisible()
    await early.screenshot({ path: info.outputPath('popout-early.png') })
    // An address no screen is known to play is drawn as an article: no picture, no send button.
    const plain = await open('#url=https%3A%2F%2Fexample.org%2Fa&title=A+page')
    await expect(plain.locator('#page')).toHaveText('A page')
    await expect(plain.locator('#page-from')).toHaveText('example.org')
    await expect(plain.locator('.sheet')).toBeVisible()
    await expect(plain.locator('#waiting .well')).toBeHidden()
    await expect(plain.locator('.pill').first()).toBeHidden()
    await plain.screenshot({ path: info.outputPath('popout-early-page.png') })
    release(); hold = null
    await expect(early.locator('#about')).toBeHidden()
    await expect(early.locator('iframe')).toBeVisible()
    await early.close()
    await plain.close()
    const popout = await open('#text=Hello')
    const inside = popout.frameLocator('iframe')
    await expect(inside.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('Hello')
    const frame = popout.frames().find(f => f.url().startsWith(origin))
    expect(await frame.evaluate(() => [localStorage.getItem('signed-in-here'), Boolean(navigator.serviceWorker.controller)])).toEqual(['yes', true])
    // One size, whatever is in it.
    const size = () => popout.evaluate(() => [document.body, document.querySelector('iframe')].map(e => [e.offsetWidth, e.offsetHeight]))
    expect(await size()).toEqual([[440, 420], [440, 420]])
    await frame.evaluate(() => { document.querySelector('.share-page__fit').style.paddingBottom = '900px' })
    expect(await size()).toEqual([[440, 420], [440, 420]])
    await popout.screenshot({ path: info.outputPath('popout.png') })
    // Screen sharing gets a window of its own, because this one closes at the first press elsewhere.
    const [own] = await Promise.all([context.waitForEvent('page'), inside.getByRole('button', { name: 'Share your screen' }).click()])
    // Once its scripts have run: the share page's own entry script must leave this address alone.
    await own.waitForLoadState('load')
    expect(own.url()).toBe(origin + '/share/screen')
    await own.close()

    // A station that moved forwards from its old address: one press takes the new one, and what was shared comes along.
    let to = url => origin + url
    const old = createServer({ key: server.key, cert: server.cert }, (req, res) => { res.writeHead(307, { Location: to(req.url) }); res.end() })
    await new Promise(done => old.listen(0, '127.0.0.1', done))
    const moved = await open('#text=Hello', 'https://127.0.0.1:' + old.address().port)
    await expect(moved.getByText('Your station has moved to 127.0.0.1')).toBeVisible()
    await expect(moved.locator('iframe')).toHaveCount(0)
    await moved.screenshot({ path: info.outputPath('popout-moved.png') })
    await moved.getByRole('button', { name: 'Use the new address' }).click()
    await expect(moved.frameLocator('iframe').getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('Hello')
    expect(await moved.evaluate(() => chrome.storage.local.get('station'))).toEqual({ station: origin })
    // A sign-in in front of the station is not a move.
    to = () => origin + '/login?next=share'
    const gate = await open('#text=Hello', 'https://127.0.0.1:' + old.address().port)
    await expect(gate.getByRole('button', { name: 'Open in a window' })).toBeVisible()
    await expect(gate.getByRole('button', { name: 'Use the new address' })).toBeHidden()
    // A station that is restarting: the popout waits, and opens it when it is back.
    let down = true
    old.removeAllListeners('request')
    old.on('request', (req, res) => { if (down) { res.writeHead(502, { 'Content-Type': 'text/html' }); res.end('<h1>Bad gateway</h1>') } else { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<h1>Back again</h1>') } })
    const waiting = await open('#text=Hello', 'https://127.0.0.1:' + old.address().port)
    await expect(waiting.getByText('Your station is not answering')).toBeVisible()
    await expect(waiting.locator('iframe')).toHaveCount(0)
    down = false
    await expect(waiting.frameLocator('iframe').getByText('Back again')).toBeVisible()
    await expect(waiting.getByText('Your station is not answering')).toBeHidden()
    old.close()

    // Files replaced under a running extension: its pages are new and its manifest is old. It reloads itself, once.
    // Developer mode, as wherever a person loads one: Chrome disables an unpacked extension that reloads without it.
    const chromePage = await context.newPage()
    await chromePage.goto('chrome://extensions')
    await chromePage.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }))
    const newer = JSON.parse(readFileSync(folder + '/manifest.json'))
    writeFileSync(folder + '/manifest.json', JSON.stringify({ ...newer, permissions: [...newer.permissions, 'alarms'] }))
    const stale = await open('#text=Hello')
    const closed = stale.waitForEvent('close')
    await expect(stale.getByText('Dispatch was updated. Press its button again.')).toBeVisible()
    await closed
    await expect(async () => {
      const again = await open('#text=Hello')
      await expect(again.frameLocator('iframe').getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('Hello', { timeout: 5000 })
      expect(await again.evaluate(() => chrome.runtime.getManifest().permissions)).toContain('alarms')
    }).toPass({ timeout: 30_000 })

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

test('the button keeps the page as its article, and selected words as a note from it', async ({}, info) => {
  const m = resolve({ id: 'browser', platform: 'chromium', variant: 'extension', buildable: true,
    profiles: ['share/share'], include: [], exclude: [], settings: {} }, discover('.', 'chromium'), new Map(), [])
  const artifact = await build(m, registry.get('chromium').adapter, info.outputPath('out'))
  const folder = info.outputPath('unpacked')
  execFileSync('unzip', ['-q', artifact.path, '-d', folder])
  const manifest = JSON.parse(readFileSync(folder + '/manifest.json'))
  writeFileSync(folder + '/manifest.json', JSON.stringify({ ...manifest, host_permissions: ['https://127.0.0.1/*'] }))
  // Its words are only there once its script has run, as on many sites: the station could not have fetched them.
  const paper = createServer({ key: server.key, cert: server.cert }, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(`<!doctype html><title>How bees dance</title><nav>Shop</nav><article></article><script>document.querySelector('article').innerHTML = '<h1>How bees dance</h1>' +
      Array.from({ length: 6 }, (_, n) => '<p id="p' + n + '">Part ' + n + '. A forager that has found flowers comes home and shows the others where they are, by the angle and the length of her run across the comb.</p>').join('')</script>`)
  })
  await new Promise(done => paper.listen(0, '127.0.0.1', done))
  const address = 'https://127.0.0.1:' + paper.address().port + '/bees'
  const context = await chromium.launchPersistentContext('', { channel: 'chromium', ignoreHTTPSErrors: true,
    args: ['--ignore-certificate-errors', '--allow-insecure-localhost', '--disable-extensions-except=' + folder, '--load-extension=' + folder] })
  try {
    kept = []
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    await worker.evaluate(station => chrome.storage.local.set({ station }), origin)
    // A fresh extension opens its Settings by itself, over whatever tab is in front.
    await expect.poll(() => context.pages().some(page => page.url().endsWith('/options.html')), { timeout: 45_000 }).toBe(true)
    const site = await context.newPage()
    await site.goto(address)
    // The popout's own page in a tab, told that the tab under it is the article's.
    const press = async () => {
      const tab = await worker.evaluate(async url => { const [{ id, title }] = await chrome.tabs.query({ url }); return { id, title, url } }, address)
      const page = await context.newPage()
      await page.setViewportSize({ width: 440, height: 420 })
      await page.addInitScript(tab => { if (globalThis.chrome?.tabs) chrome.tabs.query = async () => [tab] }, tab)
      await page.goto(new URL('popup.html', worker.url()).href)
      return page
    }
    const popout = await press()
    const inside = popout.frameLocator('iframe')
    await expect(inside.getByRole('region', { name: 'Article' })).toContainText('Part 5.')
    await expect(inside.getByRole('tab', { selected: true })).toHaveText('Note')
    await popout.screenshot({ path: info.outputPath('popout-article.png') })
    expect(kept).toEqual([])
    await inside.getByRole('button', { name: 'Save article' }).click()
    await expect(inside.getByText('Saved to your notes.')).toBeVisible()
    expect(kept).toEqual([{ title: 'How bees dance', notebookId: 'inbox', sourceUrl: address, body: assert.stringMatching(/^(?!.*Shop)[^]*Part 0\.[^]*Part 5\./) }])

    await site.evaluate(() => getSelection().selectAllChildren(document.querySelector('#p2')))
    const words = (await press()).frameLocator('iframe')
    await expect(words.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue(/^Part 2\. A forager/)
    await expect(words.getByText('From 127.0.0.1')).toBeVisible()
    await words.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(words.getByText('Saved to your notes.')).toBeVisible()
    expect(kept[1]).toMatchObject({ sourceUrl: address, body: assert.stringMatching(/^Part 2\. .*comb\.$/) })
  } finally {
    await context.close()
    paper.close()
  }
})

test('a site is shared using only the mapping a person wrote', async ({}, info) => {
  const m = resolve({ id: 'browser', platform: 'chromium', variant: 'extension', buildable: true,
    profiles: ['share/share'], include: [], exclude: [], settings: {} }, discover('.', 'chromium'), new Map(), [])
  const artifact = await build(m, registry.get('chromium').adapter, info.outputPath('out'))
  const folder = info.outputPath('unpacked')
  execFileSync('unzip', ['-q', artifact.path, '-d', folder])
  // Chrome's own question cannot be answered from a test, so the build starts with the access it would ask for.
  const manifest = JSON.parse(readFileSync(folder + '/manifest.json'))
  writeFileSync(folder + '/manifest.json', JSON.stringify({ ...manifest, host_permissions: ['https://127.0.0.1/*'] }))
  // A page someone made, on their own site. The second copy has lost its title and cover.
  const page = extra => `<!doctype html><title>Tab title</title>${extra}<video poster="/still.jpg"><source src="/films/one.mp4"></video>`
  const mine = createServer({ key: server.key, cert: server.cert }, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(page(req.url.includes('bare') ? '' : '<meta property="og:image" content="/cover.jpg"><h1> My  film </h1>').replace(req.url.includes('bare') ? ' poster="/still.jpg"' : '\0', ''))
  })
  await new Promise(done => mine.listen(0, '127.0.0.1', done))
  const site = 'https://127.0.0.1:' + mine.address().port
  const context = await chromium.launchPersistentContext('', { channel: 'chromium', ignoreHTTPSErrors: true,
    args: ['--ignore-certificate-errors', '--allow-insecure-localhost', '--disable-extensions-except=' + folder, '--load-extension=' + folder] })
  try {
    sent = []
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    const settings = await context.newPage()
    await settings.goto(new URL('options.html', worker.url()).href)
    await worker.evaluate(station => chrome.storage.local.set({ station, surface: 'window' }), origin)
    const film = await context.newPage()
    await film.goto(site + '/watch/one')

    // A file is the usual way in; one can also be written here.
    const photos = info.outputPath('photos.yml')
    writeFileSync(photos, `site: ${site}/*photos/{id}\nplay: immich:{id}\n`)
    const picking = settings.waitForEvent('filechooser')
    await settings.getByRole('button', { name: 'Choose file' }).click()
    await (await picking).setFiles(photos)
    await expect(settings.getByText('Plays from Immich')).toBeVisible()
    await settings.getByRole('button', { name: 'Write one' }).click()
    await settings.getByRole('textbox', { name: 'New mapping' }).fill(`site: ${site}/watch/*
read:
  file: video source @src
  name: h1
  cover:
    - meta[property="og:image"] @content
    - video @poster
play: url:{file}
title: "{name}"
cover: "{cover}"`)
    await settings.getByRole('button', { name: 'Test', exact: true }).click()
    await expect(settings.getByText(site + '/films/one.mp4')).toBeVisible()
    await expect(settings.getByText('Found by video source @src')).toBeVisible()
    await settings.screenshot({ path: info.outputPath('mapping-test.png'), fullPage: true })
    expect(sent).toEqual([])
    await settings.getByRole('button', { name: 'Save site' }).click()
    await expect(settings.getByRole('status').last()).toContainText('Saved.')
    await settings.screenshot({ path: info.outputPath('mappings.png'), fullPage: true })

    const share = async (tab, item = {}) => {
      const opened = context.waitForEvent('page')
      const id = await worker.evaluate(async url => (await chrome.tabs.query({ url: url + '*' }))[0]?.id, tab)
      await worker.evaluate(([id, url, item]) => chrome.contextMenus.onClicked.dispatch({ menuItemId: 'share/send', pageUrl: url, ...item }, { id, title: 'Tab title' }), [id, tab, item])
      const view = await opened
      await view.getByRole('button', { name: 'Play now on Library' }).click()
      await expect(view.getByText('Sent to Library')).toBeVisible()
      return sent.at(-1)
    }
    expect(await share(site + '/watch/one')).toEqual({ url: site + '/watch/one', target: 'reading', play: ['url:' + site + '/films/one.mp4'],
      details: { title: 'My film', cover: site + '/cover.jpg', tabTitle: 'Tab title' } })
    await film.goto(site + '/watch/bare')
    expect(await share(site + '/watch/bare')).toEqual({ url: site + '/watch/bare', target: 'reading', play: ['url:' + site + '/films/one.mp4'], details: { tabTitle: 'Tab title' } })
    await film.goto(site + '/albums/7/photos/abc-1')
    expect((await share(site + '/albums/7/photos/abc-1')).play).toEqual(['immich:abc-1'])
    // A link to a page that is not open: only its address can be used, and that is no failure.
    expect(await share(site + '/watch/one', { linkUrl: site + '/photos/abc-2' })).toEqual({ url: site + '/photos/abc-2', target: 'reading', play: ['immich:abc-2'], details: {} })

    // Export and import carry the same text; delete can be undone; a mistake names its line.
    const download = settings.waitForEvent('download')
    await settings.getByRole('button', { name: 'Export' }).click()
    const saved = await (await download).path()
    const mistake = info.outputPath('mistake.txt')
    writeFileSync(mistake, 'site: a.example/{id}\nplay: immich:{other}\n')
    await settings.locator('input[type=file]').setInputFiles(mistake)
    await expect(settings.getByRole('status').last()).toContainText('Nothing was added. There is a mistake in a.example/{id}. Line 2:')
    const rows = settings.getByRole('button', { name: /^Edit / })
    for (const left of [1, 0]) {
      await rows.first().click()
      await settings.getByRole('button', { name: 'Delete' }).click()
      await expect(rows).toHaveCount(left)
    }
    await settings.getByRole('button', { name: 'Undo' }).click()
    await expect(rows).toHaveCount(1)
    // Dropped anywhere on the section, a file counts as chosen.
    const dropped = await settings.evaluateHandle(text => { const data = new DataTransfer(); data.items.add(new File([text], 'sites.txt')); return data }, readFileSync(saved, 'utf8'))
    await settings.locator('.drop').dispatchEvent('drop', { dataTransfer: dropped })
    await expect(settings.getByRole('status').last()).toContainText('Added 2 sites.')
    await expect(rows).toHaveCount(2)

    // “Fix mapping” leads to the mapping it is about.
    const fix = await context.newPage()
    await fix.goto(new URL('options.html', worker.url()).href + '#' + encodeURIComponent(site + '/watch/one'))
    await expect(fix.getByRole('textbox', { name: 'Mapping for 127.0.0.1' })).toHaveValue(/og:image/)
  } finally {
    await context.close()
    mine.close()
  }
})
