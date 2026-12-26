import { createServer } from 'node:https'
import { test, expect as assert, chromium } from '@playwright/test'
import { build as bundle } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { resolve as absolute } from 'node:path'
import { readdirSync } from 'node:fs'
import { build } from '../../../tools/device/build.mjs'
import { registry } from '../../../tools/device/registry.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'

const video = 'https://youtu.be/amlOe66kYTw?t=62&x=a%2Bb#part'

// Each step opens a real extension tab, which can pass 5 s on a busy machine.
const expect = assert.configure({ timeout: 15000 })
let server, origin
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
    if (req.url === '/api/v1/share/sort') {
      let body = ''
      req.on('data', part => { body += part })
      return req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ destination: body.includes('eggs') ? 'food' : 'note' }))
      })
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
    if (pathname === '/api/v1/share/preview' && request.postData()?.includes('example.org')) return route.fulfill({ status: 404, json: { error: 'no_handler' } })
    if (pathname === '/api/v1/share/preview') return route.fulfill({ json: { kind: 'video', title: 'Overture', contentId: 'youtube:amlOe66kYTw' } })
    if (pathname === '/api/v1/share/targets') return route.fulfill({ json: { targets: [{ id: 'reading', device: 'tv' }] } })
    if (pathname === '/api/v1/share/sort') return route.continue()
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
    channel: 'chromium', ignoreHTTPSErrors: true, args: ['--allow-insecure-localhost', '--disable-extensions-except=' + folder, '--load-extension=' + folder],
  })
  try {
    const sent = await station(context)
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
      const panel = context.waitForEvent('page')
      await worker.evaluate(value => chrome.action.onClicked.dispatch(value), tab)
      return panel
    }
    await expect((await press({ title: 'Overture', url: video })).getByRole('button', { name: 'Library', exact: true })).toBeVisible()
    await expect(note(await press({ title: 'A story', url: 'https://example.org/story' }))).toHaveValue('A story\nhttps://example.org/story')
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
    channel: 'chromium', ignoreHTTPSErrors: true, args: ['--allow-insecure-localhost', '--disable-extensions-except=' + folder, '--load-extension=' + folder],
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
    expect(await worker.evaluate(() => chrome.permissions.getAll())).toEqual({ origins: ['https://music.youtube.com/*', 'https://www.youtube.com/*'],
      permissions: ['activeTab', 'contextMenus', 'storage'] })
    expect(errors).toEqual([])
  } finally {
    await context.close()
  }
})
