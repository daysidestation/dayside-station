import { createServer } from 'node:https'
import { test, expect, chromium } from '@playwright/test'
import { build as bundle } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { resolve as absolute } from 'node:path'
import { readdirSync } from 'node:fs'
import { build } from '../../../tools/device/build.mjs'
import { registry } from '../../../tools/device/registry.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'

const video = 'https://youtu.be/amlOe66kYTw?t=62&x=a%2Bb#part'

let server, origin
test.use({ ignoreHTTPSErrors: true })


test.beforeAll(async () => {
  // Mount the production share surface and fragment reader in isolation.
  const result = await bundle({
    stdin: { resolveDir: absolute('frontend'), loader: 'jsx', contents: `
      import { takeCaptureEntry, takeShareEntry } from './src/shareEntry.js'
      window.captured = takeCaptureEntry()
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { BrowserRouter } from 'react-router-dom'
      import SharePage from '../__app_modules/media/media/browser/share/SharePage.jsx'
      if (location.pathname.startsWith('/share')) createRoot(document.getElementById('app')).render(<BrowserRouter><SharePage takeEntry={takeShareEntry}/></BrowserRouter>)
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
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<div id="app"></div><script src="/app.js"></script>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = 'https://127.0.0.1:' + server.address().port
})

test.afterAll(() => {
  server?.close()
})

async function station(context) {
  const sent = []
  await context.routeWebSocket('**/*', () => {})
  await context.route(/^https?:/, route => {
    const request = route.request()
    const { pathname, hostname } = new URL(request.url())
    if (hostname.endsWith('.youtube.com')) return route.fulfill({ contentType: 'text/html',
      body: `<yt-unified-share-panel-renderer><div id="share-targets"></div><input readonly value="${video}"></yt-unified-share-panel-renderer>` })
    if (hostname !== '127.0.0.1') return route.abort()
    if (pathname === '/share' || pathname === '/app.js') return route.continue()
    if (pathname === '/api/v1/device/config') return route.fulfill({ json: { devices: { tv: { name: 'Library', fleet: true } } } })
    if (pathname === '/api/v1/share/preview') return route.fulfill({ json: { kind: 'video', title: 'Overture', contentId: 'youtube:amlOe66kYTw' } })
    if (pathname === '/api/v1/share/targets') return route.fulfill({ json: { targets: [{ id: 'reading', device: 'tv' }] } })
    if (pathname === '/api/v1/share/link') sent.push(request.postDataJSON())
    return route.fulfill({ json: { ok: true } })
  })
  return sent
}

test('standalone /share accepts manual text without an extension', async ({ page }) => {
  await station(page.context())
  await page.goto(origin + '/share')
  await page.getByLabel('Link or text').fill('Manual entry')
  await page.getByText('Continue').click()
  await expect(page.getByText('Journal note')).toBeVisible()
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
    channel: 'chromium', ignoreHTTPSErrors: true, args: ['--allow-insecure-localhost', '--disable-extensions-except=' + folder, '--load-extension=' + folder],
  })
  try {
    const sent = await station(context)
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    const options = () => context.pages().find(page => page.url().endsWith('/options.html'))
    await expect.poll(() => Boolean(options()), { timeout: 15000 }).toBe(true)
    const form = options()
    await form.waitForLoadState()
    const address = form.getByLabel('Station address')
    await expect(address).toHaveValue('')
    await address.fill(origin)
    await form.getByText('Save station').click()
    await expect(form.getByRole('status')).toContainText('Saved')
    // Native Chrome menus live outside the page. Dispatch through Chromium's
    // registered event objects in the real extension service worker.
    const opened = context.waitForEvent('page')
    await worker.evaluate(() => chrome.contextMenus.onClicked.dispatch({
      menuItemId: 'share/send', selectionText: 'Selected + café', pageUrl: 'https://example.org'
    }))
    await expect((await opened).getByText('Selected + café')).toBeVisible()
    const routed = context.waitForEvent('page')
    await worker.evaluate(url => chrome.contextMenus.onClicked.dispatch({ menuItemId: 'share/send', linkUrl: url, pageUrl: 'https://example.org' }), video)
    const page = await routed
    const library = page.getByRole('button', { name: 'Library', exact: true })
    await expect(library).toBeVisible({ timeout: 8000 })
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
  const m = resolve({ id: 'browser', platform: 'chromium', variant: 'extension', buildable: true,
    profiles: ['share/youtube', 'notes/capture', 'journalist/entry', 'nutribot/food-log', 'computer-activity/browser'],
    include: [], exclude: [], settings: {} }, discover('.', 'chromium'), new Map(), [])
  const artifact = await build(m, registry.get('chromium').adapter, info.outputPath('out'))
  const folder = info.outputPath('unpacked')
  execFileSync('unzip', ['-q', artifact.path, '-d', folder])
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', ignoreHTTPSErrors: true, args: ['--allow-insecure-localhost', '--disable-extensions-except=' + folder, '--load-extension=' + folder],
  })
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    const errors = []
    context.on('weberror', e => errors.push(e.error().message))
    const page = await context.newPage()
    await page.goto(new URL('options.html', worker.url()).href)
    await expect(page.locator('#commands li')).toHaveText(['ds jJournal entry', 'ds nNew note', 'ds fFood log'])
    await expect(page.getByText('Not available yet', { exact: true })).toHaveCount(3)
    await page.getByLabel('Station address').fill(origin)
    await page.getByText('Save station').click()
    await expect(page.getByRole('status')).toHaveText('Saved.')
    await page.screenshot({ path: info.outputPath('settings.png'), fullPage: true })
    const type = text => worker.evaluate(value => chrome.omnibox.onInputEntered.dispatch(value, 'currentTab'), text)
    let opened = context.waitForEvent('page')
    await type('n Fix the sprinkler')
    await expect.poll(async () => (await opened).url()).toBe(origin + '/notes?new=Fix+the+sprinkler')
    opened = context.waitForEvent('page')
    await type('j Great dinner')
    const capture = await opened
    await expect.poll(() => capture.evaluate(() => [window.captured, location.href]))
      .toEqual([origin + '/capture#to=journal&text=Great+dinner', origin + '/capture'])
    // With nowhere to send it, what was typed stays on screen.
    await worker.evaluate(() => chrome.storage.local.remove('station'))
    opened = context.waitForEvent('page', page => page.url().includes('popup.html'))
    await type('j Kept')
    const kept = await opened
    await expect(kept.getByLabel('Capture')).toHaveValue('j Kept')
    await expect(kept.getByRole('status')).toHaveText('Journal entry: Kept')
    await kept.setViewportSize({ width: 340, height: 330 })
    await kept.screenshot({ path: info.outputPath('popup.png') })
    expect(await worker.evaluate(() => chrome.permissions.getAll())).toEqual({ origins: ['https://music.youtube.com/*', 'https://www.youtube.com/*'],
      permissions: ['activeTab', 'contextMenus', 'storage'] })
    expect(errors).toEqual([])
  } finally {
    await context.close()
  }
})
