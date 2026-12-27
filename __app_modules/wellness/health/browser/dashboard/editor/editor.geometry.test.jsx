// @vitest-environment node
import { afterAll, beforeAll, expect, it } from 'vitest'
import { chromium } from '@playwright/test'
import { buildHealthFixture } from '../../history/healthFixture.js'
import { defaultLayout } from '../defaultLayout.js'

let browser, routes
beforeAll(async () => {
  routes = await buildHealthFixture()
  browser = await chromium.launch()
}, 180000)
afterAll(async () => { await browser?.close() }, 60000)

function account(userId = 'alice') {
  const layout = structuredClone(defaultLayout)
  delete layout.tabs[0].rows[1].swapWidths
  const medical = layout.tabs[1]
  medical.tiles.glucose = { type: 'medicalTrend', metric: 'glucose', unit: 'mg/dL', days: 30 }
  medical.rows.unshift({ tiles: ['glucose'] })
  return { userId, dashboard: { layout, revision: 'original', status: 'custom' } }
}

async function openSettings(width, theme, fixture) {
  const page = await browser.newPage({ viewport: { width, height: 960 }, hasTouch: width === 390 })
  await page.addInitScript(value => localStorage.setItem('ds-color-scheme', value), theme)
  await routes(page, null, fixture)
  const button = name => page.getByRole('button', { name, exact: true })
  const activate = name => width === 390 ? button(name).tap()
    : width === 1024 ? button(name).press('Enter') : button(name).click()
  await activate('Health settings')
  await activate('Edit dashboard')
  await button('Add tab').waitFor()
  expect(await page.locator('html').getAttribute('data-mantine-color-scheme')).toBe(theme)
  return { page, button, activate }
}

it('autosaves a corrected rename in navigation and keeps it after reload', async () => {
  const fixture = { context: account(), puts: [], failures: [503] }
  const { page, activate } = await openSettings(1024, 'light', fixture)
  try {
    await activate('Rename tab')
    await page.getByLabel('Tab name').fill('First')
    await activate('Apply name')
    await page.getByText('Could not save changes.').waitFor()
    await activate('Rename tab')
    await page.getByLabel('Tab name').fill('Second')
    await activate('Apply name')
    await page.getByText('Saved', { exact: true }).waitFor()
    expect(fixture.puts.map(put => put.layout.tabs[0].label)).toEqual(['First', 'Second'])
    await page.getByRole('link', { name: 'Second' }).waitFor()
    await page.getByRole('button', { name: 'Return to Second' }).waitFor()
    await page.reload()
    await page.getByRole('link', { name: 'Second' }).waitFor()
  } finally { await page.close() }
}, 30000)

async function center(locator) {
  const { x, y, width, height } = await locator.boundingBox()
  return { x: x + width / 2, y: y + height / 2 }
}

async function dragMouse(page, source, target) {
  await source.hover()
  await page.mouse.down()
  await page.mouse.move(target.x, target.y, { steps: 12 })
  await page.mouse.up()
}

async function touchExchange(page, button) {
  const client = await page.context().newCDPSession(page)
  const touch = (type, ...touchPoints) => client.send('Input.dispatchTouchEvent', { type, touchPoints })
  const handle = button('Drag Weight')
  const target = page.locator('[data-drop="cell:1:1"]')
  await handle.evaluate(el => el.scrollIntoView({ block: 'center' }))
  for (const release of ['touchCancel', 'touchEnd']) {
    await handle.tap({ trial: true })
    await touch('touchStart', await center(handle))
    const preview = page.getByRole('group', { name: 'Drop preview' })
    await preview.waitFor()
    await touch('touchMove', await center(target))
    await preview.getByText('Weight', { exact: true }).waitFor()
    await touch(release)
    await preview.waitFor({ state: 'hidden' })
    if (release === 'touchCancel') {
      await page.locator('[data-handle="tile:today:weight"]:focus').waitFor()
      expect(await button('Undo').isDisabled()).toBe(true)
      const from = await center(button('Edit Weight'))
      await touch('touchStart', from)
      for (const dy of [20, 50, 90]) await touch('touchMove', { x: from.x, y: from.y - dy })
      // Let the finger come to rest before lifting it to avoid momentum scrolling.
      await page.waitForTimeout(180)
      await touch('touchEnd')
      await page.waitForFunction(y => document.querySelector('[data-tile-id="weight"]').getBoundingClientRect().bottom < y, from.y)
      await handle.evaluate(el => el.scrollIntoView({ block: 'center' }))
    }
  }
}

async function checkGeometry(page) {
  const issues = await page.locator('.layout-editor').evaluate(editor => {
    const nodes = Array.from(editor.querySelectorAll('button, select, summary, .mantine-Checkbox-label'))
    return nodes.filter(node => {
      const { width, height } = node.getBoundingClientRect()
      return width && (width < 44 || height < 44 || node.scrollWidth > node.clientWidth + 1 ||
        node.scrollHeight > node.clientHeight + 1)
    }).map(node => node.getAttribute('aria-label') || node.textContent)
  })
  expect(issues).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
}

for (const theme of ['light', 'dark']) {
  it.each([390, 1024, 1920])('edits and reloads a ' + theme + ' dashboard at %ipx', async width => {
    const fixture = { context: account(), puts: [] }
    const { page, button, activate } = await openSettings(width, theme, fixture)
    const divider = page.getByRole('separator', { name: 'Resize row 2' })
    try {
      await checkGeometry(page)
      if (width === 390) {
        await activate('Phone')
        await touchExchange(page, button)
        await page.keyboard.press('Escape')
        await activate('Desktop')
      }
      await activate('Add tab')
      await page.getByLabel('Tab name').fill('Diabetes')
      await activate('Create tab')
      await button('Diabetes').waitFor()
      await page.getByText('Add a tile to Diabetes to save changes.').waitFor()
      await activate('Medical')
      if (width === 1920) {
        await button('Drag Glucose').hover()
        await dragMouse(page, button('Drag Glucose'), await center(button('Diabetes')))
        // dnd-kit suppresses clicks during the release to avoid activating the drop target.
        await page.waitForTimeout(65)
      } else {
        await activate('Edit Glucose')
        const destination = page.getByLabel('Destination tab')
        if (width === 390) await destination.selectOption({ label: 'Diabetes' })
        else await destination.press('d')
        expect(await destination.inputValue()).toBe('tab')
        await activate('Move')
        if (width === 390) await page.keyboard.press('Escape')
      }
      await page.locator('.layout-editor__tabs [aria-pressed=true]', { hasText: 'Diabetes' }).waitFor()
      await activate('Today · Home')
      if (width === 1920) {
        await divider.hover()
        const row = await page.locator('[data-row="1"]').boundingBox()
        await dragMouse(page, divider, { x: row.x + row.width / 3, y: row.y + row.height / 2 })
      }
      if (width === 1024) await divider.press('Home')
      await activate('Edit Weight')
      if (width === 390) {
        await activate('1:2')
        expect(await button('1:2').getAttribute('aria-pressed')).toBe('true')
      } else expect(await divider.getAttribute('aria-valuetext')).toBe('1:2')
      const flip = page.getByLabel('Enable flip')
      expect(await flip.isChecked()).toBe(false)
      if (width === 390) await flip.tap()
      else await flip.press('Space')
      await activate('Preview flip')
      if (width === 390) await page.keyboard.press('Escape')
      await checkGeometry(page)
      await activate('Reset to defaults')
      await activate('Confirm reset')
      await button('Diabetes').waitFor({ state: 'hidden' })
      await page.getByText('Saved', { exact: true }).waitFor()
      await activate('Undo')
      await button('Diabetes').waitFor()
      await page.getByText('Saved', { exact: true }).waitFor()
      const count = fixture.puts.length
      expect(count).toBeGreaterThan(1)
      expect(fixture.puts.at(-2).layout).toBeNull()
      const { tabs } = fixture.puts.at(-1).layout
      expect(tabs[0].rows[1]).toMatchObject({ widths: [1, 2], swapWidths: true })
      expect(tabs[2].tiles.glucose).toEqual(account().dashboard.layout.tabs[1].tiles.glucose)
      expect(tabs[1].tiles.glucose).toBeUndefined()
      await page.reload()
      await activate('Edit dashboard')
      await divider.waitFor()
      expect(await divider.getAttribute('aria-valuetext')).toBe('1:2')
      expect(await page.locator('.layout-editor__tabs [aria-pressed]').allTextContents())
        .toEqual(['Today · Home', 'Medical', 'Diabetes'])
      await activate('Phone')
      expect(await page.locator('[data-row="1"] [data-tile-id]').evaluateAll(nodes => nodes.map(n => n.dataset.tileId)))
        .toEqual(width === 390 ? ['deficit', 'weight'] : ['weight', 'deficit'])
      await checkGeometry(page)
      expect(fixture.puts).toHaveLength(count)
    } finally { await page.close() }
  }, 45000)
}

it('reloads the winning revision only after confirmation in the stale window', async () => {
  const fixture = { context: account(), puts: [] }
  const winner = await openSettings(1024, 'dark', fixture)
  const stale = await openSettings(1024, 'light', fixture)
  try {
    for (const [editor, label] of [[winner, 'Winner'], [stale, 'Draft']]) {
      await editor.activate('Rename tab')
      await editor.page.getByLabel('Tab name').fill(label)
      await editor.activate('Apply name')
      if (editor === winner) await winner.page.getByText('Saved', { exact: true }).waitFor()
    }
    await stale.button('Reload').waitFor()
    await stale.button('Draft · Home').waitFor()
    expect(fixture.context.dashboard.layout.tabs[0].label).toBe('Winner')
    await stale.activate('Reload')
    await stale.activate('Confirm reload')
    await stale.button('Winner · Home').waitFor()
    expect(fixture.puts.map(body => body.expectedRevision)).toEqual(['original', 'original'])
  } finally {
    await winner.page.close()
    await stale.page.close()
  }
}, 30000)
