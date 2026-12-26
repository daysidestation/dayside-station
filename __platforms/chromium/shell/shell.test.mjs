import { expect, it, vi } from 'vitest'
import { commandsOf, defaultCommand, describe as label, parse, runCommand } from './commands.js'
import { menuItems, menusOf } from './menus.js'
import { stationContext, stationOrigin } from './station.js'
import notes from '../../../__app_modules/personal/notes/chromium/capture/index.js'
import journal from '../../../__app_modules/personal/journalist/chromium/entry/index.js'
import food from '../../../__app_modules/wellness/nutribot/chromium/food-log/index.js'
import share, { openShare } from '../../../__app_modules/household/share/chromium/share/index.js'
import youtube from '../../../__app_modules/household/share/chromium/youtube/youtube-worker.js'

const soon = { commands: [{ code: 'x', label: 'Later', available: false }] }
const commands = commandsOf([share, journal, food, soon, notes])
const recorder = () => { const opened = []; return { opened, open: async path => { opened.push(path); return true } } }

it('routes by code and sends anything else to the default', () => {
  expect(parse('n fix the tap', commands)).toMatchObject({ command: { code: 'n' }, text: 'fix the tap' })
  expect(parse('J dinner', commands).command.code).toBe('j')
  expect(parse('nap at two', commands)).toMatchObject({ command: { code: 'n' }, text: 'nap at two' })
  expect(parse('  ', commands).text).toBe('')
  expect(parse('hello', commandsOf([share])).command).toBe(null)
})

it('never defaults to a placeholder, or drops text into one', async () => {
  expect(defaultCommand(commands, 'x').code).toBe('n')
  expect(defaultCommand(commands, 'j').code).toBe('j')
  const parsed = parse('x dinner', commands)
  expect(label(parsed)).toBe('Later (not available yet): dinner')
  expect(await runCommand(parsed, recorder())).toBe(false)
})

it('sends journal and food text to the station page in the fragment', async () => {
  const context = recorder()
  await runCommand(parse('j a & b #1', commands), context)
  await runCommand(parse('f two eggs', commands), context)
  expect(context.opened).toEqual(['/capture#to=journal&text=a+%26+b+%231', '/capture#to=food&text=two+eggs'])
})

it('opens note drafts for text, pages and quotes', async () => {
  const context = recorder()
  await runCommand(parse('n a & b + c', commands), context)
  await notes.actions[0].run({ title: 'Page', url: 'https://example.org/?a=1' }, context)
  const item = { title: 'Page', url: 'https://example.org/', selection: 'one\ntwo' }
  for (const id of ['quote', 'text']) await notes.menus.find(menu => menu.id === id).run(item, context)
  expect(context.opened.map(path => new URL(path, 'https://station.test').searchParams.get('new'))).toEqual([
    'a & b + c', 'Page\n\nhttps://example.org/?a=1', 'Page\n\n> one\n> two\n\nhttps://example.org/', 'one\ntwo'])
})

it('shares selection, link or page through the fragment, and only web addresses', async () => {
  const context = recorder()
  await share.menus[0].run({ selection: 'Text', url: 'https://example.org' }, context)
  await share.menus[0].run({ link: 'https://example.org/a', url: 'https://example.org' }, context)
  await openShare({ url: 'chrome://settings' }, context)
  await youtube.onMessage({ type: 'youtube', url: 'https://evil.test/' }, { frameId: 0, url: 'https://www.youtube.com/watch' }, context)
  await youtube.onMessage({ type: 'youtube', url: 'https://youtu.be/a' }, { frameId: 0, url: 'https://evil.test/' }, context)
  expect(context.opened).toEqual(['/share#text=Text', '/share#url=https%3A%2F%2Fexample.org%2Fa'])
})

it('shows one menu item in each place until the person chooses', () => {
  const menus = menusOf([share, notes])
  const shown = saved => Object.fromEntries(menuItems(menus, saved).map(item => [item.id, item.contexts]))
  expect(shown()).toEqual({ 'share/send': ['link'], 'notes/page': ['page'], 'notes/text': ['selection'] })
  expect(shown({ page: ['share/send'], selection: [], link: ['share/send', 'gone/item', 'notes/page'] }))
    .toEqual({ 'share/send': ['page', 'link'] })
})

it('opens only station paths, and asks for a station when there is none', async () => {
  let station
  const browser = { storage: { local: { get: async () => ({ station }) } }, tabs: { create: vi.fn() }, runtime: { openOptionsPage: vi.fn() } }
  const context = stationContext(browser)
  expect(await runCommand(parse('n x', commands), context)).toBe(false)
  expect(browser.runtime.openOptionsPage).toHaveBeenCalledOnce()
  station = 'https://station.test'
  expect(await context.open('/notes')).toBe(true)
  expect(browser.tabs.create).toHaveBeenCalledWith({ url: 'https://station.test/notes' })
  await expect(context.open('//evil.test/x')).rejects.toThrow(/leaves/)
  expect(['http://a.test', 'https://u:p@a.test', 'https://a.test/x', 'nope'].map(stationOrigin)).toEqual([null, null, null, null])
})
