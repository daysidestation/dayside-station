import { DISPATCH_KEY, extensionOrigin } from '../../../shared/contracts/devices/dispatchExtension.mjs'
import { createServer } from 'node:https'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { test, expect as assert, chromium } from '@playwright/test'
import { build as bundle } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { resolve as absolute } from 'node:path'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { pairScreens } from '../../../tools/cli/pair-screens.cli.mjs'
import { build } from '../../../tools/device/build.mjs'
import { registry } from '../../../tools/device/registry.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'

const video = 'https://youtu.be/amlOe66kYTw?t=62&x=a%2Bb#part'

// Each step opens a real extension tab, which can pass 5 s on a busy machine.
const expect = assert.configure({ timeout: 15000 })
let server, origin, sent = [], kept = [], asked = [], pictures = [], headline = null
let tidied = [], tidy = { title: null, body: null }
// `down`: the station does not answer. `cookie`: whether the browser is signed in to it. `stationKey`: the paired client's.
let down = false, cookie = true, stationKey = null
const signedIn = req => cookie || req.headers.authorization === 'Bearer owner-token'
const answers = {
  '/api/v1/device/config': { devices: { tv: { name: 'Library', fleet: true } } },
  '/api/v1/share/preview': { kind: 'video', title: 'Overture', contentId: 'youtube:amlOe66kYTw' },
  '/api/v1/notes/notebooks': { notebook: { id: 'inbox', title: 'Inbox' }, created: false, notebooks: [{ id: 'inbox', title: 'Inbox' }, { id: 'reading', title: 'Reading list' }] },
  '/api/v1/share/targets': { targets: [{ id: 'reading', device: 'tv' }] },
}
const note = page => page.getByRole('textbox', { name: 'Note', exact: true })
test.use({ ignoreHTTPSErrors: true })
// Each test builds an extension and starts a browser or two; the usual 30 s is not enough on a busy computer.
test.describe.configure({ timeout: 240_000 })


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
    if (req.url.startsWith('/api/')) asked.push({ path: req.url, method: req.method, origin: req.headers.origin, device: req.headers['x-dayside-device'], auth: req.headers.authorization })
    if (down) { res.writeHead(502, { 'Content-Type': 'text/html' }); return res.end('<h1>Bad gateway</h1>') }
    if (/^\/api\/v1\/(auth|device\/station|notes)/.test(req.url)) {
      let body = ''
      req.on('data', part => { body += part })
      return req.on('end', () => {
        const json = (status, answer) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)) }
        const data = body && req.headers['content-type']?.includes('json') ? JSON.parse(body) : {}
        const challenge = 'dayside.station.session.v1~home~browser.study~1'
        if (req.url.endsWith('/station/challenge')) return json(200, { challenge })
        if (req.url.endsWith('/station/session')) return stationKey && verify('sha256', Buffer.from(challenge), createPublicKey({ key: Buffer.from(stationKey, 'base64'), format: 'der', type: 'spki' }), Buffer.from(data.signature, 'base64'))
          ? json(200, { credential: 'dss1~five-minutes', expiresAt: 1 }) : json(401, {})
        if (req.url.endsWith('/auth/device-session')) return req.headers.authorization === 'Bearer dss1~five-minutes' && req.headers['x-dayside-device'] === 'fleet:study'
          ? json(200, { user: 'pat', renewed: true, token: 'owner-token' }) : json(401, {})
        if (req.url.endsWith('/auth/context')) return json(200, { user: signedIn(req) ? { sub: 'pat' } : null })
        if (!signedIn(req)) return json(401, {})
        if (req.url === '/api/v1/notes/tidy') { tidied.push(data.text); return json(200, tidy) }
        if (req.url === '/api/v1/notes/pictures/title') return json(200, { title: headline })
        if (req.url === '/api/v1/notes/pictures') { pictures.push(data); return json(201, { id: data.id, type: 'image/png' }) }
        if (req.url === '/api/v1/notes') { if (!kept.some(({ id }) => id === data.id)) kept.push(data); return json(201, { id: data.id }) }
        return json(200, answers[req.url] ?? { sessions: [] })
      })
    }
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
  sent = []; kept = []; asked = []; down = false; cookie = true; stationKey = null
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

/** One build of the extension, unpacked. Chrome's own question cannot be answered from a test, so it has the access it asks for. */
async function unpack(profiles, info, { asks = false, station } = {}) {
  const m = resolve({ id: 'browser', platform: 'chromium', variant: 'extension', buildable: true,
    profiles, include: [], exclude: [], settings: {}, ...(station && { record: { station } }) }, discover('.', 'chromium'), new Map(), [])
  const artifact = await build(m, registry.get('chromium').adapter, info.outputPath('out'))
  const folder = info.outputPath('unpacked')
  execFileSync('unzip', ['-q', artifact.path, '-d', folder])
  const manifest = JSON.parse(readFileSync(folder + '/manifest.json'))
  if (!asks) writeFileSync(folder + '/manifest.json', JSON.stringify({ ...manifest, host_permissions: ['https://127.0.0.1/*'] }))
  return { folder, manifest }
}

async function browse(folder, { ready = false } = {}) {
  const context = await chromium.launchPersistentContext('', { channel: 'chromium', ignoreHTTPSErrors: true,
    args: ['--ignore-certificate-errors', '--allow-insecure-localhost', '--disable-extensions-except=' + folder, '--load-extension=' + folder] })
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  // A fresh extension opens its Settings by itself, over whatever tab is in front.
  if (!ready) await expect.poll(() => context.pages().some(page => page.url().endsWith('/options.html')), { timeout: 45_000 }).toBe(true)
  const base = new URL('.', worker.url()).href
  // The browser makes the id the station knows, wherever the files lie.
  expect(base).toBe(extensionOrigin(createHash('sha256').update(Buffer.from(DISPATCH_KEY, 'base64')).digest('hex')) + '/')
  /** The popout's own page in a tab, opened with what `ds` or a menu would have left for it. */
  const open = async (hash, at = origin) => {
    const page = await context.newPage()
    await page.setViewportSize({ width: 440, height: 500 })
    await worker.evaluate(([station, hash]) => Promise.all([chrome.storage.local.set({ station }), chrome.storage.session.set({ popout: station + '/share' + hash })]), [at, hash])
    await page.goto(base + 'popup.html')
    return page
  }
  return { context, worker, base, open }
}
const save = page => page.getByRole('button', { name: 'Save', exact: true })

test('standalone /share accepts manual text without an extension', async ({ page }) => {
  await station(page.context())
  await page.goto(origin + '/share')
  await page.getByLabel('Link or text').fill('Manual entry')
  await page.getByText('Continue').click()
  await expect(note(page)).toHaveValue('Manual entry')
})

for (const name of ['share', 'youtube']) test('fresh ' + name + ' extension', async ({}, info) => {
  const { folder } = await unpack(['share/' + name], info)
  expect(readdirSync(folder).filter(path => path.includes('youtube')).sort())
    .toEqual(name === 'share' ? [] : ['youtube-worker.js', 'youtube.js'])
  const { context, worker } = await browse(folder)
  try {
    await station(context)
    const form = context.pages().find(page => page.url().endsWith('/options.html'))
    await form.waitForLoadState()
    await expect(form.getByLabel('Station address')).toHaveValue('')
    // Asked for something before it has a station, it says what is missing.
    await worker.evaluate(() => chrome.contextMenus.onClicked.dispatch({ menuItemId: 'share/send', selectionText: 'Early', pageUrl: 'https://example.org' }))
    await expect(form.getByText('Dispatch needs your station')).toBeVisible()
    await worker.evaluate(station => chrome.storage.local.set({ station, surface: 'window' }), origin)
    // Native Chrome menus live outside the page. Dispatch through Chromium's
    // registered event objects in the real extension service worker.
    const opened = context.waitForEvent('page')
    await worker.evaluate(() => chrome.contextMenus.onClicked.dispatch({
      menuItemId: 'share/send', selectionText: 'Selected + café', pageUrl: 'https://example.org'
    }))
    const own = await opened
    await expect(note(own)).toHaveValue('Selected + café')
    expect(own.url()).toMatch(/^chrome-extension:.*popup\.html/)
    const routed = context.waitForEvent('page')
    await worker.evaluate(url => chrome.contextMenus.onClicked.dispatch({ menuItemId: 'share/send', linkUrl: url, pageUrl: 'https://example.org' }), video)
    const page = await routed
    // Chrome takes every address pattern of the item for pages that can play, and then the ones a person taught it.
    // `update` fails on an item that was not registered.
    const registered = () => worker.evaluate(() => chrome.contextMenus.update('share/screen', { title: 'Send to a screen' }).then(() => true, () => false))
    await expect.poll(registered).toBe(true)
    const library = page.getByRole('button', { name: 'Play now on Library' })
    await expect(library).toBeVisible()
    expect(sent).toEqual([])
    await library.click()
    await expect(page.getByText('Sent to Library')).toBeVisible()
    expect(sent).toEqual([{ url: video, target: 'reading' }])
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
  const { folder, manifest } = await unpack(['share/youtube', 'notes/capture', 'computer-activity/browser'], info)
  const { context, worker, base } = await browse(folder)
  try {
    const errors = []
    context.on('weberror', e => errors.push(e.error().message))
    const page = await context.newPage()
    await page.goto(base + 'options.html')
    await expect(page.getByRole('heading', { name: 'Address bar' })).toBeVisible()
    await expect(page.getByText('Activity log: nothing is collected yet')).toBeVisible()
    await worker.evaluate(station => chrome.storage.local.set({ station }), origin)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'This browser' })).toBeVisible()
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
    // Typed and entered: it is a note already, whatever it is about.
    await expect(typed.getByRole('status')).toHaveText('Saved to your notes.')
    await expect(typed.getByText('Two eggs and toast')).toBeVisible()
    await expect(typed.getByRole('link', { name: 'Open note', exact: true })).toHaveAttribute('href', new RegExp('^' + origin + '/notes/[A-Za-z0-9_-]{10}$'))
    expect(kept.map(({ body }) => body)).toEqual(['Two eggs and toast'])
    await typed.setViewportSize({ width: 440, height: 500 })
    await typed.screenshot({ path: info.outputPath('typed.png') })
    await typed.close()
    // With nowhere to send it, what was typed stays on screen.
    await worker.evaluate(() => chrome.storage.local.remove('station'))
    opened = context.waitForEvent('page', page => page.url().includes('unsent.html'))
    await type('j Kept')
    const unsent = await opened
    await expect(unsent.getByLabel('Text to send')).toHaveValue('j Kept')
    await expect(unsent.getByRole('status')).toContainText('needs your station’s address first')
    await expect(unsent.getByRole('button', { name: 'Open Settings' })).toBeVisible()
    await expect(unsent.getByRole('button', { name: 'Send to Dayside' })).toBeHidden()
    await unsent.setViewportSize({ width: 340, height: 330 })
    await unsent.screenshot({ path: info.outputPath('unsent.png') })
    // A station is saved: the same page can send it, and says why when it cannot.
    await worker.evaluate(station => chrome.storage.local.set({ station }), origin)
    await expect(unsent.getByRole('button', { name: 'Send to Dayside' })).toBeVisible()
    await expect(unsent.getByRole('button', { name: 'Open Settings' })).toBeHidden()
    await unsent.getByLabel('Text to send').fill('x'.repeat(16385))
    await unsent.getByRole('button', { name: 'Send to Dayside' }).click()
    await expect(unsent.getByRole('status')).toHaveText('Not sent. It is too long to send this way.')
    expect(manifest.permissions).toEqual(['activeTab', 'alarms', 'contextMenus', 'scripting', 'storage'])
    expect(manifest.host_permissions).toBeUndefined()
    expect(errors).toEqual([])
  } finally {
    await context.close()
  }
})

test('asks for the one address before it talks to the station', async ({}, info) => {
  const { folder } = await unpack(['share/share'], info, { asks: true })
  const { context, open } = await browse(folder)
  try {
    asked = []
    const page = await open('#text=Hello')
    await expect(page.getByRole('button', { name: 'Allow' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('ask.png') })
    expect(asked).toEqual([])
  } finally { await context.close() }
})

test('opens and saves with the station away, and delivers it once when the station is back', async ({}, info) => {
  const { folder } = await unpack(['share/share', 'notes/capture'], info)
  const { context, worker, open } = await browse(folder)
  try {
    await station(context)
    await context.unroute(/^https?:/)
    const first = await open('#url=' + encodeURIComponent(video) + '&title=Overture')
    await expect(first.getByRole('button', { name: 'Play now on Library' })).toBeVisible()
    await first.close()

    down = true
    const page = await open('#text=Fix+the+tap&to=note')
    await expect(note(page)).toHaveValue('Fix the tap')
    // One size, whatever is in it.
    expect(await page.evaluate(() => [document.body.offsetWidth, document.body.offsetHeight])).toEqual([440, 500])
    await save(page).click()
    await expect(page.getByText('Kept in the outbox. It goes to your station by itself once it answers.')).toBeVisible()
    await page.getByRole('button', { name: 'Outbox, 1 not sent' }).click()
    await expect(page.getByText('Waiting for your station')).toBeVisible()
    await page.screenshot({ path: info.outputPath('outbox.png') })
    expect(await worker.evaluate(() => chrome.action.getBadgeText({}))).toBe('1')
    // The popout is closed. The worker has a clock for it.
    await page.close()
    expect(kept).toEqual([])
    expect(await worker.evaluate(() => chrome.alarms.get('outbox'))).toMatchObject({ periodInMinutes: 1 })

    // A screen is offered from last time. A play waits two minutes and no longer.
    const film = await open('#url=' + encodeURIComponent('https://youtu.be/another') + '&title=Another')
    await film.getByRole('button', { name: 'Play now on Library' }).click()
    await expect(film.getByText('Your station is not answering. Library starts this if it is back within two minutes.')).toBeVisible()
    await film.screenshot({ path: info.outputPath('play-away.png') })
    await film.evaluate(() => new Promise(done => { const open = indexedDB.open('dispatch-outbox'); open.onsuccess = () => {
      const items = open.result.transaction('items', 'readwrite').objectStore('items'), all = items.getAll()
      all.onsuccess = () => { for (const item of all.result) if (item.until) items.put({ ...item, until: 1 }); done() } } }))
    await film.close()

    down = false
    await worker.evaluate(() => chrome.alarms.onAlarm.dispatch({ name: 'outbox' }))
    await expect.poll(() => kept.length).toBe(1)
    expect(kept[0]).toEqual({ id: assert.stringMatching(/^[0-9a-f]{32}$/), title: 'Fix the tap', body: 'Fix the tap', notebookId: 'inbox' })
    await expect.poll(() => worker.evaluate(() => chrome.action.getBadgeText({}))).toBe('1')
    expect(sent).toEqual([])
    const late = await open('#text=x')
    await late.getByRole('button', { name: 'Outbox, 1 not sent' }).click()
    await expect(late.getByText('Not started on Library. Play it now?')).toBeVisible()
    await late.screenshot({ path: info.outputPath('outbox-late.png') })
    await late.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(late.getByText('Everything has been sent.')).toBeVisible()
    expect(sent).toEqual([{ url: 'https://youtu.be/another', target: 'reading', details: { tabTitle: 'Another' } }])
    // What was being written is still there behind it.
    await late.getByRole('button', { name: 'Close the outbox' }).click()
    await expect(note(late)).toHaveValue('x')
    expect(await worker.evaluate(() => chrome.action.getBadgeText({}))).toBe('')
    expect(kept).toHaveLength(1)
  } finally { await context.close() }
})

test('is paired by the program that installs it, and signs in as its owner without a cookie', async ({}, info) => {
  const { folder } = await unpack(['share/share', 'notes/capture'], info)
  const { context, worker, base, open } = await browse(folder)
  try {
    await station(context)
    await context.unroute(/^https?:/)
    cookie = false
    const before = await open('#text=Before&to=note')
    await save(before).click()
    await expect(before.getByText('Pair this browser in Settings to send it.')).toBeVisible()
    await before.close()

    const said = []
    const pairing = pairScreens({ fleet: { server: ['server'], screens: { study: { chrome: folder } } }, log: line => said.push(line), wait: 30_000,
      run: async (_, args) => { stationKey = args[args.indexOf('--key') + 1]; return { stdout: '{"householdId":"home","credentialId":"browser.study"}' } } })
    await expect.poll(() => existsSync(folder + '/pair.json')).toBe(true)
    const press = await open('#text=x')
    expect([await pairing, ...said]).toEqual([[], 'study: press the Dispatch button in the browser', 'study: paired'])
    await press.close()
    expect(existsSync(folder + '/pair.json')).toBe(false)
    // What waited for a sign-in goes out by itself.
    await expect.poll(() => kept.map(({ title }) => title)).toEqual(['Before'])
    const page = await open('#text=After&to=note')
    await save(page).click()
    await expect(page.getByText('Saved to your notes.')).toBeVisible()
    expect(kept).toHaveLength(2)
    const written = asked.filter(({ path, method }) => path === '/api/v1/notes' && method === 'POST').at(-1)
    expect(written.auth).toBe('Bearer owner-token')
    // The key cannot be read, and nothing that signs in is kept beyond the browser's own session.
    expect(JSON.stringify(await worker.evaluate(() => chrome.storage.local.get()))).not.toMatch(/token|dss1/)
    const settings = await context.newPage()
    await settings.goto(base + 'options.html')
    await expect(settings.getByText('Paired as study. It is signed in as pat.')).toBeVisible()
    await settings.screenshot({ path: info.outputPath('paired.png'), fullPage: true })
    await settings.getByRole('button', { name: 'Unpair' }).click()
    await expect(settings.getByRole('button', { name: 'Pair this browser' })).toBeVisible()
    const after = await open('#text=Gone&to=note')
    await save(after).click()
    await expect(after.getByText('Pair this browser in Settings to send it.')).toBeVisible()
  } finally { await context.close() }
})

test('the button keeps the page as its article, and selected words as a note from it', async ({}, info) => {
  const { folder } = await unpack(['share/share'], info)
  // Its words are only there once its script has run, as on many sites: the station could not have fetched them.
  const paper = createServer({ key: server.key, cert: server.cert }, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(`<!doctype html><title>How bees dance</title><nav>Shop</nav><article></article><script>document.querySelector('article').innerHTML = '<h1>How bees dance</h1>' +
      Array.from({ length: 6 }, (_, n) => '<p id="p' + n + '">Part ' + n + '. A forager that has found flowers comes home and shows the others where they are, by the angle and the length of her run across the <a href="/comb">comb</a>.</p>').join('')</script>`)
  })
  await new Promise(done => paper.listen(0, '127.0.0.1', done))
  const address = 'https://127.0.0.1:' + paper.address().port + '/bees'
  const { context, worker, base } = await browse(folder)
  try {
    kept = []; down = false; cookie = true
    await worker.evaluate(station => chrome.storage.local.set({ station }), origin)
    const site = await context.newPage()
    await site.goto(address)
    // The popout's own page in a tab, told that the tab under it is the article's.
    const press = async () => {
      const tab = await worker.evaluate(async url => { const [{ id, title }] = await chrome.tabs.query({ url }); return { id, title, url } }, address)
      const page = await context.newPage()
      await page.setViewportSize({ width: 440, height: 500 })
      await page.addInitScript(tab => { if (globalThis.chrome?.tabs) chrome.tabs.query = async () => [tab] }, tab)
      await page.goto(base + 'popup.html')
      return page
    }
    const popout = await press()
    await expect(popout.getByRole('region', { name: 'Article' })).toContainText('Part 5.')
    await expect(popout.getByRole('link', { name: 'Open Notes' })).toHaveAttribute('href', origin + '/notes')
    await expect(popout.getByRole('tab', { selected: true })).toHaveText('Note')
    await popout.screenshot({ path: info.outputPath('popout-article.png') })
    expect(kept).toEqual([])
    await popout.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(popout.getByText('Saved to your notes.')).toBeVisible()
    expect(kept).toEqual([{ id: assert.any(String), title: 'How bees dance', notebookId: 'inbox', sourceUrl: address, body: assert.stringMatching(/^(?!.*Shop)[^]*Part 0\.[^]*Part 5\./) }])

    tidy = { title: 'How a forager shows the way', body: 'Not asked for' }
    await site.evaluate(() => getSelection().setBaseAndExtent(document.querySelector('#p2'), 0, document.querySelector('#p3'), 3))
    const words = await press()
    await expect(words.getByRole('textbox', { name: 'Title' })).toHaveValue('How a forager shows the way')
    // Laid out here, from the part of the page they stand in: its links stay.
    await expect(words.getByRole('region', { name: 'Note' }).locator('.article-clip__link')).toHaveText(['comb', 'comb'])
    await expect(words.getByText('127.0.0.1')).toBeVisible()
    // It is asked with the lines as they stand in the page.
    expect(tidied.at(-1)).toMatch(/^Part 2\. .*comb\.\n+Part 3\. .*comb\.$/)
    await words.screenshot({ path: info.outputPath('popout-text.png') })
    expect(await words.evaluate(() => { const page = document.querySelector('.share-page'); return page.scrollHeight - page.clientHeight })).toBeLessThanOrEqual(0)
    await words.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(words.getByText('Saved to your notes.')).toBeVisible()
    expect(kept[1]).toMatchObject({ title: tidy.title, sourceUrl: address, body: assert.stringMatching(/^Part 2\. .* the \[comb\]\(https:\/\/127\.0\.0\.1:\d+\/comb\)\.\n\nPart 3\. .*\/comb\)\.$/) })
    await expect(words.getByRole('link', { name: 'Open note', exact: true })).toHaveAttribute('href', new RegExp('/notes/' + Buffer.from(kept[1].id, 'hex').toString('base64url').slice(0, 10) + '$'))

    // As it was copied, line for line, with a title of the person's own.
    const other = await press()
    await expect(other.getByRole('textbox', { name: 'Title' })).toHaveValue(tidy.title)
    await other.getByText('As copied', { exact: true }).click()
    await other.getByRole('textbox', { name: 'Title' }).fill('Bees')
    await other.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(other.getByText('Saved to your notes.')).toBeVisible()
    expect(kept[2]).toMatchObject({ title: 'Bees', body: assert.stringMatching(/^Part 2\. .*comb\.\s+Part 3\. .*comb\.$/) })

    // The same page as a bookmark, in another notebook, with a word about it.
    await site.evaluate(() => getSelection().removeAllRanges())
    const mark = await press()
    await expect(mark.getByRole('region', { name: 'Article' })).toBeVisible()
    await mark.getByText('Bookmark', { exact: true }).click()
    await mark.getByRole('textbox', { name: 'Notebook' }).click()
    await mark.getByRole('option', { name: 'Reading list' }).click()
    await mark.getByRole('textbox', { name: 'Comment' }).fill('For the lesson')
    await mark.screenshot({ path: info.outputPath('popout-bookmark.png') })
    // Everything there is to press is in the popout without scrolling.
    expect(await mark.evaluate(() => { const page = document.querySelector('.share-page'); return page.scrollHeight - page.clientHeight })).toBeLessThanOrEqual(0)
    await mark.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(mark.getByText('Saved to your notes.')).toBeVisible()
    expect(kept[3]).toEqual({ id: assert.any(String), title: 'How bees dance', notebookId: 'reading', sourceUrl: address, body: assert.stringMatching(/^For the lesson\n\n---\n\nPart 0\. [^\n]*\n\n<https:.*\/bees>$/) })
  } finally {
    await context.close()
    paper.close()
  }
})

test('a picture that was right-clicked is kept in a note, whatever its page does to hold on to it', async ({}, info) => {
  const { folder } = await unpack(['share/share', 'notes/capture'], info, { station: origin })
  // A right-click gives access to its tab, which no test can press: this has the same access from the start.
  const manifest = JSON.parse(readFileSync(folder + '/manifest.json'))
  writeFileSync(folder + '/manifest.json', JSON.stringify({ ...manifest, host_permissions: ['https://127.0.0.1/*', '<all_urls>'] }))
  const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="300" height="420" fill="#1d4e5f"/><text x="30" y="80" fill="#fff" font-size="28">Open house</text></svg>'
  const site = createServer({ key: server.key, cert: server.cert }, (req, res) => {
    if (req.url === '/guarded.svg' && req.headers['sec-fetch-dest'] !== 'image') { res.writeHead(403); return res.end() }
    if (req.url.endsWith('.svg')) { res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); return res.end(drawing) }
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "require-trusted-types-for 'script'; default-src 'self' 'unsafe-inline'; img-src 'self' https://localhost:* blob: data:" })
    // As a chat does: its address is given up as soon as the picture is there, and is of use to nobody else.
    res.end(`<!doctype html><title>Messages</title><body style="margin:20px"><svg width="20" height="20"><path d="M0 0h9v9z"/></svg><div id="host"></div><p id="said">Two eggs<br>One lemon</p><img id="plain" src="/drawing.svg" alt="Image"><script>
      const image = new Image(); image.id = 'chat'; image.alt = 'You are invited to an open house'
      host.attachShadow({ mode: 'open' }).append(image)
      const canvas = document.createElement('canvas'); canvas.width = 300; canvas.height = 420
      const brush = canvas.getContext('2d'); brush.fillStyle = '#c5cdd0'; brush.fillRect(0, 0, 300, 420); brush.fillStyle = '#0b3d4a'; brush.font = '28px sans-serif'; brush.fillText('OPEN HOUSE', 50, 120); brush.fillText('8 JAN', 100, 240)
      canvas.toBlob(blob => { image.onload = () => { URL.revokeObjectURL(image.src); document.body.dataset.ready = 1 }; image.src = URL.createObjectURL(blob) })
    </script>`)
  })
  await new Promise(done => site.listen(0, '127.0.0.1', done))
  const address = 'https://127.0.0.1:' + site.address().port + '/chat'
  // It is made for one station, so nobody has to type an address first.
  const { context, worker, base } = await browse(folder, { ready: true })
  try {
    kept = []; pictures = []; down = false; cookie = true; headline = 'Miller Open House 8 Jan 4:30pm'
    await worker.evaluate(() => chrome.storage.local.set({ surface: 'window' }))
    const page = await context.newPage()
    await page.goto(address)
    await page.locator('body[data-ready]').waitFor()
    const press = async (srcUrl, more = {}) => {
      const opened = context.waitForEvent('page', { predicate: one => one.url().startsWith(base + 'popup.html') })
      await worker.evaluate(async ([address, srcUrl, more]) => {
        const [tab] = await chrome.tabs.query({ url: address })
        await chrome.windows.update(tab.windowId, { focused: true })
        chrome.contextMenus.onClicked.dispatch({ menuItemId: 'notes/picture', mediaType: 'image', srcUrl, pageUrl: address, frameId: 0, ...more }, tab)
      }, [address, srcUrl, more])
      const popout = await opened
      await popout.setViewportSize({ width: 440, height: 500 })
      return popout
    }
    const title = popout => popout.getByRole('textbox', { name: 'Title' })
    // Chrome's menu gives selected words on one line; the note gets them as they stand.
    tidy = { title: 'Shopping', body: null }
    await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('#said')))
    const words = await press(undefined, { menuItemId: 'notes/text', mediaType: undefined, selectionText: 'Two eggs One lemon' })
    await expect(title(words)).toHaveValue('Shopping')
    expect(tidied.at(-1)).toBe('Two eggs\nOne lemon')
    await words.close()
    const chat = await press(await page.evaluate(() => host.shadowRoot.querySelector('img').src))
    await expect(title(chat)).toHaveValue('Miller Open House 8 Jan 4:30pm')
    await expect.poll(() => chat.getByRole('img', { name: 'You are invited' }).evaluate(image => [image.naturalWidth, image.naturalHeight])).toEqual([300, 420])
    // Only a note takes a picture, so there is nothing to choose between.
    await expect(chat.getByRole('tab')).toHaveCount(1)
    await chat.getByRole('textbox', { name: 'Comment' }).fill('RSVP by Friday')
    await chat.screenshot({ path: info.outputPath('popout-picture.png') })
    expect(await chat.evaluate(() => { const page = document.querySelector('.share-page'); return page.scrollHeight - page.clientHeight })).toBeLessThanOrEqual(0)
    expect(pictures).toEqual([])
    await save(chat).click()
    await expect(chat.getByText('Saved to your notes.')).toBeVisible()
    const [{ id, data }] = pictures
    expect(Buffer.from(data, 'base64').subarray(1, 4).toString()).toBe('PNG')
    expect(kept).toEqual([{ id: assert.any(String), title: 'Miller Open House 8 Jan 4:30pm', notebookId: 'inbox', sourceUrl: address, body: `![Miller Open House 8 Jan 4:30pm](:/${id})\n\nRSVP by Friday` }])
    await chat.close()

    headline = null
    // A drawing is kept as pixels. One word says nothing, so the page names it.
    const drawn = await press(address.replace('chat', 'drawing.svg'))
    await expect(title(drawn)).toHaveValue('Messages')
    await save(drawn).click()
    await expect(drawn.getByText('Saved to your notes.')).toBeVisible()
    expect(Buffer.from(pictures[1].data, 'base64').subarray(1, 4).toString()).toBe('PNG')
    await drawn.close()

    // One that is nowhere to be found.
    const gone = await press('blob:https://chat.example/gone')
    await expect(gone.getByRole('alert')).toContainText('could not be taken')
    await gone.close()

    // Another site's picture, which that site gives to nothing but a page that shows it: it is taken as it is shown.
    await page.bringToFront()
    const guarded = address.replace('127.0.0.1', 'localhost').replace('chat', 'guarded.svg')
    await page.evaluate(src => new Promise(done => { const next = new Image(); next.id = 'plain'; next.onload = done; next.src = src; document.querySelector('#plain').replaceWith(next) }), guarded)
    const shown = await press(guarded)
    await expect(shown.getByText('saved as it was shown')).toBeVisible()
    expect(await shown.getByRole('img', { name: 'The picture to save' }).evaluate(image => image.naturalWidth / image.naturalHeight)).toBeCloseTo(300 / 420, 1)
    await shown.screenshot({ path: info.outputPath('popout-picture-shown.png') })
  } finally {
    await context.close()
    site.close()
  }
})

test('a magazine or a photo on a screen is worked by its pages, and a film by its player', async ({}, info) => {
  const { folder } = await unpack(['share/share'], info)
  const { context, open } = await browse(folder)
  const book = 'https://mags.example/book/0SPBDBKKV4S4H', shot = 'https://photos.example/photos/0e436445-0000-4000-8000-000000000001'
  const pages = Array.from({ length: 5 }, (_, n) => ({ index: n + 1, url: `/api/v1/proxy/komga/page/0SPBDBKKV4S4H/${n + 1}`, thumbnail: `/api/v1/proxy/komga/page/0SPBDBKKV4S4H/${n + 1}?w=300`, width: 900, height: 1200, label: `Page ${n + 1}`, description: `Page ${n + 1}` }))
  const items = {
    [book]: { contentId: 'komga:0SPBDBKKV4S4H', format: 'readable_paged', title: 'The Bee Journal, with every dance the foragers of the northern hives were seen to make' },
    [shot]: { contentId: 'immich:0e436445-0000-4000-8000-000000000001', format: 'image', title: 'At the lake' },
  }
  const film = 'https://archive.org/details/pharaoh'
  const told = [], drawn = []
  let on = null, page = 1, seen = { zoom: 1, x: 0.5, y: 0.5 }
  const sockets = new Set()
  const report = () => JSON.stringify({ topic: 'device-state:tv', deviceId: 'tv', ts: new Date().toISOString(), reason: 'change', snapshot: { sessionId: 's', state: on.format === 'image' ? 'playing' : 'paused', currentItem: on, position: 0,
    queue: { items: [{ ...on, queueItemId: 'q', ...(on.format !== 'image' && { page }) }], currentIndex: 0, upNextCount: 0 }, config: { volume: 50, ...(on === items[film] && { fit: 'zoom', picture: seen }) }, meta: { ownerId: 'tv', updatedAt: new Date().toISOString() } } })
  const tell = () => { for (const socket of sockets) socket.send(report()) }
  try {
    await station(context)
    await context.routeWebSocket('**/*', socket => { sockets.add(socket); socket.onMessage(() => { if (on) socket.send(report()) }) })
    await context.route(/\/api\/v1\/(device\/config|share\/(preview|targets)|content\/manifest|info\/immich|proxy|device\/tv\/(reading|session\/(picture|fit)))/, route => {
      const request = route.request(), { pathname, searchParams, host } = new URL(request.url())
      if (pathname.endsWith('/config')) return route.fulfill({ json: { devices: { tv: { name: 'Library', fleet: true }, pc: { name: 'Study', fleet: true } } } })
      if (pathname.endsWith('/targets')) return route.fulfill({ json: { targets: [{ id: 'reading', device: 'tv', default: true }, { id: 'study', device: 'pc' }] } })
      if (pathname.includes('/proxy/')) {
        drawn.push(host)
        const [w, h] = pathname.includes('immich') ? [1500, 1000] : [900, 1200]
        return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#d8d2c2"/><text x="80" y="300" font-size="220">${pathname.split('/').at(-1).slice(0, 2)}</text></svg>` })
      }
      if (pathname.endsWith('/reading')) {
        const { commandId, origin: from, ...command } = request.postDataJSON()
        told.push(command)
        if (command.action === 'goTo') { page = command.page; tell() }
        for (const socket of sockets) socket.send(JSON.stringify({ topic: 'device-ack:tv', deviceId: 'tv', commandId, ok: true }))
        return route.fulfill({ json: { ok: true, commandId } })
      }
      if (pathname.includes('/session/')) {
        const { commandId, origin: from, ...asks } = request.postDataJSON()
        told.push(asks)
        if (asks.zoom) { seen = asks; tell() }
        return route.fulfill({ json: { ok: true, commandId } })
      }
      if (pathname.includes('/manifest/')) return route.fulfill({ json: { title: 'The Bee Journal', totalPages: 5, readingDirection: 'ltr', pages } })
      if (pathname.includes('/info/')) return route.fulfill({ json: { imageUrl: '/api/v1/proxy/immich/assets/lake', metadata: { width: 1500, height: 1000 } } })
      const { url } = request.postDataJSON() ?? { url: searchParams.get('url') }
      return route.fulfill({ json: { kind: 'video', title: items[url].title, contentId: items[url].contentId, format: items[url].format, thumbnail: '/api/v1/proxy/komga/cover' } })
    })
    const fits = async popout => {
      // The page and its tools do not run into the pages below them.
      expect(await popout.evaluate(() => { const body = document.querySelector('.page-remote__body'); return body.scrollHeight - body.clientHeight })).toBeLessThanOrEqual(0)
      expect(await popout.evaluate(() => { const page = document.querySelector('.share-page'); return page.scrollHeight - page.clientHeight })).toBeLessThanOrEqual(0)
    }
    const show = async url => {
      on = null
      const popout = await open('#url=' + encodeURIComponent(url))
      await expect(popout.getByRole('button', { name: `${items[url].format === 'image' ? 'Show' : 'Read'} on Library` })).toBeVisible()
      // Its cover comes from the station, not from the extension's own address.
      await expect(popout.locator('.share-page__cover[data-there]')).toBeVisible()
      await popout.screenshot({ path: info.outputPath(items[url].format + '-offer.png') })
      on = items[url]; tell()
      await expect(popout.getByTestId('page-frame').or(popout.getByRole('button', { name: 'Fit to width' })).first()).toBeVisible()
      for (const name of ['Play', 'Pause', 'Stop', 'Volume']) await expect(popout.getByRole('button', { name, exact: true })).toHaveCount(0)
      return popout
    }

    const magazine = await show(book)
    await expect(magazine.getByText('1 of 5')).toBeVisible()
    await expect(magazine.locator('.page-remote__pages img')).toHaveJSProperty('complete', true)
    await expect(magazine.getByRole('button', { name: 'Screen: Library' })).toBeVisible()
    await magazine.screenshot({ path: info.outputPath('magazine.png') })
    await fits(magazine)
    // A wide screen shows two pages side by side after the cover.
    await magazine.getByRole('button', { name: 'Next page' }).click()
    await expect(magazine.getByText('2–3 of 5')).toBeVisible()
    // Two open pages are as wide as the popout leaves beside their tools.
    expect((await magazine.locator('.page-remote__pages').boundingBox()).width).toBeGreaterThan(340)
    await magazine.screenshot({ path: info.outputPath('spread.png') })
    await expect.poll(() => told).toEqual([{ action: 'goTo', page: 2 }])
    await magazine.getByRole('button', { name: 'Pages 4 and 5' }).click()
    await expect.poll(() => told.at(-1)).toEqual({ action: 'goTo', page: 4 })
    // Turned at the screen, it is followed here.
    page = 1
    await magazine.waitForTimeout(2600)
    tell()
    await expect(magazine.getByText('1 of 5')).toBeVisible()
    await magazine.getByRole('button', { name: 'Fit to width' }).click()
    await expect.poll(() => told.at(-1)).toMatchObject({ action: 'view', page: 1, zoom: assert.closeTo(2.37, 1), x: 0.5 })
    const top = told.at(-1).y
    // The frame is dragged down the page, and the screen ends where it was let go.
    const frame = await magazine.getByTestId('page-frame').boundingBox()
    await magazine.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2)
    await magazine.mouse.down()
    await magazine.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2 + 60, { steps: 8 })
    await magazine.mouse.up()
    await expect.poll(() => told.at(-1).y).toBeGreaterThan(top + 0.2)
    await magazine.screenshot({ path: info.outputPath('magazine-near.png') })
    await fits(magazine)
    const { x, y, width, height } = await magazine.locator('.page-remote__pages').boundingBox()
    await magazine.getByRole('button', { name: 'Whole page' }).click()
    await magazine.mouse.move(x + width / 2, y + height / 4)
    await magazine.mouse.wheel(0, -240)
    await expect.poll(() => told.at(-1).zoom).toBeGreaterThan(1.5)
    await magazine.getByRole('button', { name: 'Next page' }).click()
    await expect.poll(() => told.at(-1)).toMatchObject({ action: 'view', page: 2, zoom: 1 })
    await magazine.getByRole('button', { name: 'Close on Library' }).click()
    await expect.poll(() => told.at(-1)).toEqual({ action: 'close' })

    const photo = await show(shot)
    await expect(photo.getByRole('button', { name: 'Next page' })).toHaveCount(0)
    const picture = await photo.locator('.page-remote__pages').boundingBox()
    await photo.mouse.click(picture.x + picture.width / 4, picture.y + picture.height / 2)
    await expect.poll(() => told.at(-1)).toMatchObject({ action: 'view', page: 1, zoom: 2.5, y: assert.closeTo(0.5, 1) })
    await photo.screenshot({ path: info.outputPath('photo.png') })
    await fits(photo)

    // Something else is on: the question stands where the button was, and nothing below it moves.
    on = { contentId: 'plex:9', format: 'video', title: 'Cigars of the Pharaoh' }
    const busy = await open('#url=' + encodeURIComponent(shot))
    const button = busy.getByRole('button', { name: 'Show on Library' })
    tell()
    await expect(busy.getByText('Cigars of the Pharaoh').first()).toBeVisible()
    await busy.screenshot({ path: info.outputPath('busy.png') })
    await button.click()
    await expect(busy.getByRole('button', { name: 'Show this instead' })).toBeVisible()
    await busy.screenshot({ path: info.outputPath('replace.png') })
    await busy.getByRole('button', { name: 'Keep it' }).click()
    await busy.getByRole('button', { name: 'Screen: Library' }).click()
    await expect(busy.getByRole('menuitem', { name: /Study/ })).toBeVisible()
    await busy.screenshot({ path: info.outputPath('screens.png') })

    // A film: every control in one view, without scrolling.
    items[film] = { contentId: 'plex:9', format: 'video', title: 'Cigars of the Pharaoh' }
    on = Object.assign(items[film], { duration: 2400 })
    const player = await open('#url=' + encodeURIComponent(film))
    tell()
    await expect(player.getByRole('region', { name: 'Remote for Library' })).toBeVisible()
    await player.screenshot({ path: info.outputPath('film.png') })
    // It is zoomed at the pointer and moved by its frame, and the screen is told each time.
    const cover = await player.locator('.page-remote__pages').boundingBox()
    expect(cover.width).toBeGreaterThan(200)
    told.length = 0
    await player.mouse.move(cover.x + cover.width / 4, cover.y + cover.height / 2)
    await player.mouse.wheel(0, -240)
    await expect.poll(() => told.at(-1)?.zoom).toBeGreaterThan(1.5)
    await expect.poll(() => told.at(-1).x).toBeLessThan(0.45)
    await player.screenshot({ path: info.outputPath('film-near.png') })
    await player.getByRole('button', { name: 'Whole picture' }).click()
    await expect.poll(() => told.slice(-2)).toEqual(assert.arrayContaining([{ zoom: 1, x: 0.5, y: 0.5 }, { mode: 'fit' }]))
    expect(await player.evaluate(() => { const page = document.querySelector('.share-page'); return page.scrollHeight - page.clientHeight })).toBeLessThanOrEqual(0)
    expect(new Set(drawn)).toEqual(new Set([new URL(origin).host]))
  } finally { await context.close() }
})

test('reloads itself once after its files are replaced', async ({}, info) => {
  const { folder } = await unpack(['share/share'], info)
  const { context, base, open } = await browse(folder)
  try {
    down = false; cookie = true
    // Developer mode, as wherever a person loads one: Chrome disables an unpacked extension that reloads without it.
    const chromePage = await context.newPage()
    await chromePage.goto('chrome://extensions')
    await chromePage.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }))
    const newer = JSON.parse(readFileSync(folder + '/manifest.json'))
    writeFileSync(folder + '/manifest.json', JSON.stringify({ ...newer, version: '0.0.2.99' }))
    const stale = await open('#text=Hello')
    const closed = stale.waitForEvent('close')
    await expect(stale.getByText('Dispatch was updated. Press its button again.')).toBeVisible()
    await closed
    await expect(async () => {
      const page = await context.newPage()
      await page.goto(base + 'options.html')
      await page.evaluate(station => chrome.storage.session.set({ popout: station + '/share#text=Hello' }), origin)
      await page.goto(base + 'popup.html')
      await expect(note(page)).toHaveValue('Hello', { timeout: 5000 })
      expect(await page.evaluate(() => chrome.runtime.getManifest().version)).toBe('0.0.2.99')
    }).toPass({ timeout: 30_000 })
  } finally { await context.close() }
})

test('a site is shared using only the mapping a person wrote', async ({}, info) => {
  const { folder } = await unpack(['share/share'], info)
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

test('another station address restarts the extension, and Settings comes back', async ({}, info) => {
  const { folder } = await unpack(['share/share'], info)
  const { context, base } = await browse(folder)
  try {
    down = false; cookie = true
    const chromePage = await context.newPage()
    await chromePage.goto('chrome://extensions')
    await chromePage.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }))
    const settings = await context.newPage()
    await settings.goto(base + 'options.html')
    await settings.evaluate(() => chrome.storage.local.set({ station: 'https://127.0.0.1:9' }))
    await settings.reload()
    await settings.getByLabel('Station address').fill(origin)
    const before = context.pages()
    const closed = settings.waitForEvent('close')
    await settings.getByRole('button', { name: 'Save station' }).click()
    await closed
    let back
    await expect.poll(() => Boolean(back = context.pages().find(page => !before.includes(page) && page.url().endsWith('/options.html'))), { timeout: 45_000 }).toBe(true)
    await expect(back.getByLabel('Station address')).toHaveValue(origin)
    await expect(back.getByRole('button', { name: 'Pair this browser' })).toBeVisible()
  } finally { await context.close() }
})
