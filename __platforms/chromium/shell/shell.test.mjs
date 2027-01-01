import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { DS_TOKENS } from '../../../frontend/src/lib/theme/tokens.mjs'
import { menuItems, menusOf } from './menus.js'
import { savedStation, stationAccess, stationContext, stationOrigin } from './station.js'
import notes from '../../../__app_modules/personal/notes/chromium/capture/index.js'
import share, { openShare } from '../../../__app_modules/household/share/chromium/share/index.js'
import youtube from '../../../__app_modules/household/share/chromium/youtube/youtube-worker.js'

const recorder = () => { const opened = []; return { opened, open: async path => { opened.push(path); return true } } }

it('sends typed text whole to the share view, in the fragment, and says when it could not', async () => {
  const opened = []
  const context = { open: async (path, options) => { opened.push([path, options]); return true } }
  expect(await share.typed('j a & b #1', context)).toBe(true)
  expect(opened).toEqual([['/share#text=j+a+%26+b+%231&now=1', { panel: true }]])
  expect(await share.typed('x'.repeat(16385), context)).toBe(false)
  expect(await share.typed('no station', { open: async () => false })).toBe(false)
  expect(opened).toHaveLength(1)
})

it('opens a page as an article to save, and words as a note, with their page when that was asked', async () => {
  const pages = recorder(), context = recorder()
  await notes.menus.find(menu => menu.id === 'page').run({ title: 'Page', url: 'https://example.org/?a=1' }, pages)
  expect(pages.opened).toEqual(['/share#url=https%3A%2F%2Fexample.org%2F%3Fa%3D1&title=Page&to=note'])
  const item = { title: 'Page', url: 'https://example.org/', selection: 'one\ntwo' }
  for (const id of ['quote', 'text']) await notes.menus.find(menu => menu.id === id).run(item, context)
  expect(context.opened).toEqual(['/share#text=one%0Atwo&source=https%3A%2F%2Fexample.org%2F&to=note', '/share#text=one%0Atwo&to=note'])
})

it('shares selection, link or page through the fragment, and only web addresses', async () => {
  const context = recorder()
  await share.menus[0].run({ selection: 'Text', url: 'https://example.org' }, context)
  await share.menus[0].run({ link: 'https://example.org/a', url: 'https://example.org', tab: 3 }, context)
  await openShare({ url: 'chrome://settings' }, context)
  await youtube.onMessage({ type: 'youtube', url: 'https://evil.test/' }, { frameId: 0, url: 'https://www.youtube.com/watch' }, context)
  await youtube.onMessage({ type: 'youtube', url: 'https://youtu.be/a' }, { frameId: 0, url: 'https://evil.test/' }, context)
  expect(context.opened).toEqual(['/share#text=Text&source=https%3A%2F%2Fexample.org', '/share#url=https%3A%2F%2Fexample.org%2Fa'])
})

it('takes the picture that was pointed at with it, from the frame it is in', async () => {
  const opened = [], item = { picture: 'blob:https://chat.example/1', title: 'Messages', url: 'https://chat.example/c/9', tab: 5, frame: 3, window: 1 }
  const executeScript = vi.fn(async () => [{ result: { data: 'data:image/png;base64,AA', words: 'An invitation', box: null, width: 900 } }])
  const context = { open: async (path, options) => { opened.push([path, options]) }, browser: { scripting: { executeScript } } }
  const { run } = notes.menus.find(menu => menu.id === 'picture')
  await run(item, context)
  expect(executeScript.mock.calls[0][0]).toMatchObject({ target: { tabId: 5, frameIds: [3] }, args: [item.picture] })
  // One it could not get says so in the popout. Nothing is photographed inside a frame, whose place in the window is not known.
  executeScript.mockResolvedValue([{ result: { data: null, words: '', box: { x: 0, y: 0, width: 9, height: 9 }, width: 900 } }])
  await run(item, context)
  executeScript.mockRejectedValue(new Error('Cannot access'))
  await run(item, context)
  const path = '/share#picture=1&source=https%3A%2F%2Fchat.example%2Fc%2F9&title=Messages'
  expect(opened).toEqual([[path, { panel: true, carry: { data: 'data:image/png;base64,AA', words: 'An invitation' } }], [path, { panel: true, carry: null }], [path, { panel: true, carry: null }]])
})

it('shows one menu item in each place until the person chooses', () => {
  const menus = menusOf([share, notes])
  const shown = saved => Object.fromEntries(menuItems(menus, saved).map(item => [item.id, item.contexts]))
  expect(shown()).toEqual({ 'share/send': ['link'], 'share/screen': ['page', 'video', 'audio'], 'notes/page': ['page'], 'notes/text': ['selection'], 'notes/picture': ['image'] })
  expect(shown({ page: ['share/send'], selection: [], link: ['share/send', 'gone/item', 'notes/page'], image: [] }))
    .toEqual({ 'share/send': ['page', 'link'], 'share/screen': ['page', 'video', 'audio'] })
  expect(shown({ media: [] })).not.toHaveProperty('share/screen')
})

it('sends a page that can play to a screen, or the player set into another page', async () => {
  const { run } = share.menus.find(menu => menu.id === 'screen')
  const context = recorder(), video = 'https://www.youtube.com/watch?v=a', player = 'https://www.youtube.com/embed/a'
  await run({ url: video, title: 'Song' }, context)
  await run({ url: 'https://example.org/story', frameUrl: player, title: 'Story' }, context)
  await run({ url: video, frameUrl: player, title: 'Song' }, context)
  const page = '/share#url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Da&title=Song'
  expect(context.opened).toEqual([page, '/share#url=https%3A%2F%2Fwww.youtube.com%2Fembed%2Fa', page])
})

it('opens the share view for the page when the button is pressed, even with nothing to share', async () => {
  const opened = []
  const context = { open: async (path, options) => { opened.push([path, options]) } }
  await share.button({ title: 'A & b', url: 'https://example.org/' }, context)
  await share.button({ title: 'New Tab', url: 'chrome://newtab/' }, context)
  expect(opened).toEqual([['/share#url=https%3A%2F%2Fexample.org%2F&title=A+%26+b', { panel: true }], ['/share', { panel: true }]])
})

it('shares the words selected in the page with the page as their source, when the button is pressed', async () => {
  const context = { opened: [], open: async (path, options) => { context.opened.push([path, options]) } }
  // One answer for each frame of the page. The part of the page goes along, as an address cannot hold it.
  let words = [null, { text: 'Bees  dance', html: '<p>Bees  <b>dance</b></p>' }]
  context.browser = { scripting: { executeScript: vi.fn(async () => words.map(result => ({ result }))) }, storage: { local: { get: async () => ({}) } } }
  await share.button({ id: 5, title: 'Bees', url: 'https://example.org/bees' }, context)
  expect(context.browser.scripting.executeScript.mock.calls[0][0].target).toEqual({ tabId: 5, allFrames: true })
  words = [{ text: 'x'.repeat(16385), html: '' }]
  await share.button({ id: 5, title: 'Bees', url: 'https://example.org/bees' }, context)
  context.browser.scripting.executeScript.mockRejectedValue(new Error('Cannot access a chrome:// URL'))
  await share.button({ id: 5, title: 'Bees', url: 'https://example.org/bees' }, context)
  const page = ['/share#url=https%3A%2F%2Fexample.org%2Fbees&title=Bees', { panel: true }]
  expect(context.opened).toEqual([['/share#text=Bees++dance&source=https%3A%2F%2Fexample.org%2Fbees', { panel: true, carry: { html: '<p>Bees  <b>dance</b></p>' } }], page, page])
})

it('hands over the page in a tab as HTML, or nothing where it may not read it', async () => {
  const executeScript = vi.fn(async () => [{ result: '<html></html>' }])
  expect(await share.html(5, { browser: { scripting: { executeScript } } })).toBe('<html></html>')
  executeScript.mockRejectedValue(new Error('No access'))
  expect(await share.html(5, { browser: { scripting: { executeScript } } })).toBeNull()
})

it('opens the popout under the button, and a window where there is nothing to hang it from', async () => {
  const session = {}
  const browser = {
    storage: { local: { get: async () => ({ station: 'https://station.test' }) }, session: {
      get: async () => ({ ...session }), set: async value => Object.assign(session, value), remove: async key => { delete session[key] } } },
    runtime: { getURL: path => 'chrome-extension://us/' + path }, action: { openPopup: vi.fn(async () => {}) }, windows: { getLastFocused: async () => null, create: vi.fn(async () => ({ id: 7 })) },
  }
  expect(await stationContext(browser).open('/share#text=a', { panel: true })).toBe(true)
  expect(session.popout).toBe('https://station.test/share#text=a')
  expect(browser.windows.create).not.toHaveBeenCalled()
  browser.action.openPopup.mockRejectedValueOnce(new Error('Could not find an active browser window.'))
  await stationContext(browser).open('/share', { panel: true })
  expect(browser.windows.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'chrome-extension://us/popup.html#window' }))
  expect(session.popout).toBe('https://station.test/share')
  expect(session.carry).toBeNull()
  await stationContext(browser).open('/share', { panel: true, carry: { data: 'x' } })
  expect(session.carry).toEqual({ data: 'x' })
  expect(stationAccess('https://station.test:8443')).toEqual({ origins: ['https://station.test/*'] })
})

it('opens a window at the right of the browser window and replaces the last one, for a person who chose that', async () => {
  const session = {}
  const browser = {
    storage: { local: { get: async () => ({ station: 'https://station.test', surface: 'window' }) },
      session: { get: async () => ({ ...session }), set: async value => Object.assign(session, value) } },
    runtime: { getURL: path => 'chrome-extension://us/' + path },
    windows: { getLastFocused: async () => ({ left: 100, top: 50, width: 1400 }), create: vi.fn(async () => ({ id: 7 })), remove: vi.fn(async () => {}) },
  }
  await stationContext(browser).open('/share', { panel: true })
  expect(browser.windows.create).toHaveBeenCalledWith({ url: 'chrome-extension://us/popup.html#window', type: 'popup', width: 440, height: 680, left: 1044, top: 122 })
  expect(browser.windows.remove).not.toHaveBeenCalled()
  await stationContext(browser).open('/share', { panel: true })
  expect(browser.windows.remove).toHaveBeenCalledWith(7)
  browser.windows.create.mockClear().mockRejectedValueOnce(new Error('Invalid value for bounds'))
  await stationContext(browser).open('/share', { panel: true })
  expect(browser.windows.create).toHaveBeenLastCalledWith({ url: 'chrome-extension://us/popup.html#window', type: 'popup', width: 440, height: 680 })
})

it('opens only station paths, and asks for a station when there is none', async () => {
  let station
  const browser = { storage: { local: { get: async () => ({ station }) } }, tabs: { create: vi.fn() }, runtime: { openOptionsPage: vi.fn() } }
  const context = stationContext(browser)
  expect(await context.open('/notes')).toBe(false)
  expect(browser.runtime.openOptionsPage).toHaveBeenCalledOnce()
  station = 'https://station.test'
  expect(await context.open('/notes')).toBe(true)
  expect(browser.tabs.create).toHaveBeenCalledWith({ url: 'https://station.test/notes' })
  await expect(context.open('//evil.test/x')).rejects.toThrow(/leaves/)
  expect(['http://a.test', 'https://u:p@a.test', 'https://a.test/x', 'nope'].map(stationOrigin)).toEqual([null, null, null, null])
})

it('knows its station from the build until another one is saved', async () => {
  const kept = {}
  const browser = { storage: { local: { get: async () => ({ ...kept }), set: async more => { Object.assign(kept, more) } } }, runtime: { getURL: path => 'chrome-extension://us/' + path } }
  const built = vi.fn(async () => Response.json({ station: 'https://station.test' }))
  vi.stubGlobal('fetch', built)
  try {
    expect(await savedStation(browser)).toBe('https://station.test')
    expect(kept).toEqual({ station: 'https://station.test' })
    kept.station = 'https://other.test'
    expect(await savedStation(browser)).toBe('https://other.test')
    expect(built).toHaveBeenCalledOnce()
    delete kept.station
    for (const none of [async () => { throw new Error('No such file') }, async () => Response.json({ station: 'http://plain.test' })]) {
      built.mockImplementation(none)
      expect(await savedStation(browser)).toBeNull()
    }
    expect(kept).toEqual({})
  } finally { vi.unstubAllGlobals() }
})

it('wears the house colours', () => {
  const css = readFileSync(new URL('shell.css', import.meta.url), 'utf8')
  const { colors: dark, light: { colors: light, accent } } = DS_TOKENS
  for (const [name, day, night] of [['ground', light.background, dark.background], ['text', light.textHigh, dark.textHigh],
    ['support', light.textMid, dark.textMid], ['line', light.border, dark.border], ['field', light.surface, dark.surfaceAlt],
    ['edge', light.textLow, dark.textLow], ['tick', accent, DS_TOKENS.accent], ['fill', DS_TOKENS.blue[7], DS_TOKENS.blue[8]]])
    expect(css).toContain(`--${name}: light-dark(${day}, ${night})`)
})

it('stops what plays in the page once a screen has it, and minds a page it may not reach', async () => {
  const executeScript = vi.fn(async () => [])
  await share.playing(3, { browser: { scripting: { executeScript } } })
  const [{ target, func }] = executeScript.mock.calls[0]
  expect(target).toEqual({ tabId: 3, allFrames: true })
  const media = [{ paused: false, pause: vi.fn() }, { paused: true, pause: vi.fn() }]
  vi.stubGlobal('document', { querySelectorAll: () => media })
  try { func() } finally { vi.unstubAllGlobals() }
  expect(media.map(each => each.pause.mock.calls.length)).toEqual([1, 0])
  await expect(share.playing(3, { browser: { scripting: { executeScript: async () => { throw new Error('Cannot access') } } } })).resolves.toBeUndefined()
})

it('reads how far the page has played from its own player: the one that plays, then the largest', async () => {
  const media = (currentTime, duration, paused, width) => ({ currentTime, duration, paused, getBoundingClientRect: () => ({ width, height: 100 }) })
  const inPage = elements => async ({ func }) => {
    vi.stubGlobal('document', { querySelectorAll: () => elements })
    try { return [{ result: func() }, { result: null }] } finally { vi.unstubAllGlobals() }
  }
  const ask = executeScript => share.position(3, { browser: { scripting: { executeScript } } })
  expect(await ask(inPage([media(9, 20, true, 900), media(130.5, 346, false, 300), media(4, 60, false, 100)]))).toEqual({ seconds: 130.5, length: 346 })
  expect(await ask(inPage([media(50, Infinity, false, 900), media(0, 60, false, 900)]))).toBeNull()
  expect(await ask(async () => { throw new Error('Cannot access') })).toBeNull()
})
