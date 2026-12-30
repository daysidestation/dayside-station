import { createServer } from 'node:https'
import { createPublicKey, verify } from 'node:crypto'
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
let server, origin, sent = [], kept = [], asked = []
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
async function unpack(profiles, info, { asks = false } = {}) {
  const m = resolve({ id: 'browser', platform: 'chromium', variant: 'extension', buildable: true,
    profiles, include: [], exclude: [], settings: {} }, discover('.', 'chromium'), new Map(), [])
  const artifact = await build(m, registry.get('chromium').adapter, info.outputPath('out'))
  const folder = info.outputPath('unpacked')
  execFileSync('unzip', ['-q', artifact.path, '-d', folder])
  const manifest = JSON.parse(readFileSync(folder + '/manifest.json'))
  if (!asks) writeFileSync(folder + '/manifest.json', JSON.stringify({ ...manifest, host_permissions: ['https://127.0.0.1/*'] }))
  return { folder, manifest }
}

async function browse(folder) {
  const context = await chromium.launchPersistentContext('', { channel: 'chromium', ignoreHTTPSErrors: true,
    args: ['--ignore-certificate-errors', '--allow-insecure-localhost', '--disable-extensions-except=' + folder, '--load-extension=' + folder] })
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  // A fresh extension opens its Settings by itself, over whatever tab is in front.
  await expect.poll(() => context.pages().some(page => page.url().endsWith('/options.html')), { timeout: 45_000 }).toBe(true)
  const base = new URL('.', worker.url()).href
  /** The popout's own page in a tab, opened with what `ds` or a menu would have left for it. */
  const open = async (hash, at = origin) => {
    const page = await context.newPage()
    await page.setViewportSize({ width: 440, height: 420 })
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
    await expect(typed.getByRole('tab', { name: 'Food' })).toHaveAttribute('aria-selected', 'true')
    await expect(typed.getByLabel('Food log')).toHaveValue('Two eggs and toast')
    await typed.getByRole('tab', { name: 'Journal' }).click()
    await expect(typed.getByLabel('Journal entry')).toHaveValue('Two eggs and toast')
    await typed.close()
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
    expect(await page.evaluate(() => [document.body.offsetWidth, document.body.offsetHeight])).toEqual([440, 420])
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
      Array.from({ length: 6 }, (_, n) => '<p id="p' + n + '">Part ' + n + '. A forager that has found flowers comes home and shows the others where they are, by the angle and the length of her run across the comb.</p>').join('')</script>`)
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
      await page.setViewportSize({ width: 440, height: 420 })
      await page.addInitScript(tab => { if (globalThis.chrome?.tabs) chrome.tabs.query = async () => [tab] }, tab)
      await page.goto(base + 'popup.html')
      return page
    }
    const popout = await press()
    await expect(popout.getByRole('region', { name: 'Article' })).toContainText('Part 5.')
    await expect(popout.getByRole('tab', { selected: true })).toHaveText('Note')
    await popout.screenshot({ path: info.outputPath('popout-article.png') })
    expect(kept).toEqual([])
    await popout.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(popout.getByText('Saved to your notes.')).toBeVisible()
    expect(kept).toEqual([{ id: assert.any(String), title: 'How bees dance', notebookId: 'inbox', sourceUrl: address, body: assert.stringMatching(/^(?!.*Shop)[^]*Part 0\.[^]*Part 5\./) }])

    await site.evaluate(() => getSelection().selectAllChildren(document.querySelector('#p2')))
    const words = await press()
    await expect(note(words)).toHaveValue(/^Part 2\. A forager/)
    await expect(words.getByText('From 127.0.0.1')).toBeVisible()
    await save(words).click()
    await expect(words.getByText('Saved to your notes.')).toBeVisible()
    expect(kept[1]).toMatchObject({ sourceUrl: address, body: assert.stringMatching(/^Part 2\. .*comb\.$/) })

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
    expect(kept[2]).toEqual({ id: assert.any(String), title: 'How bees dance', notebookId: 'reading', sourceUrl: address, body: assert.stringMatching(/^For the lesson\n\n---\n\nPart 0\. [^\n]*\n\n<https:.*\/bees>$/) })
  } finally {
    await context.close()
    paper.close()
  }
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
