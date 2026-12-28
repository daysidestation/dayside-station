import { test, expect } from '@playwright/test'

function budget(year) {
  const monthlyBudget = {}, dayToDayBudget = {}
  for (let i = 1; i <= 12; i++) {
    const month = year + '-' + String(i).padStart(2, '0')
    monthlyBudget[month] = { income: 4800, monthlySpending: 2600, dayToDaySpending: 900, surplus: 1300, monthlyCategories: {},
      incomeTransactions: [{ id: month + '-pay', transactionType: 'income', date: month + '-04', accountName: 'Checking',
        description: 'Paycheck', memo: 'Direct deposit', tagNames: ['Salary'], amount: 4800, expenseAmount: -4800 }] }
    const dailyBalances = { [month + '-start']: { startingBalance: 1000 } }
    for (let d = 1; d <= 28; d++) dailyBalances[month + '-' + String(d).padStart(2, '0')] = { endingBalance: 1000 - d * 32 }
    dayToDayBudget[month] = { dailyBalances, transactions: [{ id: month, date: month + '-05', description: 'Farm stand', tagNames: [['Produce', 'Meals', 'Fuel'][i % 3]], expenseAmount: 30 + i, amount: 30 + i }] }
  }
  return {
    startDate: year + '-01-01', budgetStart: year + '-01-01', budgetEnd: year + '-12-31', dayToDayBudget, monthlyBudget,
    shortTermBuckets: { Travel: { budget: 1200, debits: 300, credits: 0, balance: 900, transactions: [] } },
    shortTermStatus: { budget: 1200, debits: 300, credits: 0, balance: 900 },
    transferTransactions: { transactions: Array.from({ length: 30 }, (_, id) => ({ id, date: year + '-04-05', description: 'Savings deposit', amount: 100 + id })) },
  }
}

const paymentPlans = ['historical', 'extra'].map(id => ({
  info: { id, title: id, payoffMonth: id === 'extra' ? '2028-01' : '2030-02', totalInterest: 500, totalPayments: 1, totalPaid: 1000, annualBudget: 1200 },
  months: [{ month: id === 'extra' ? '2028-01' : '2030-02', startBalance: 1000, endBalance: 0, amountPaid: 1000, interestAccrued: 0 }],
}))
const mortgage = { accountId: 'loan', paymentPlans,
  amortization: [{ month: '2026-01', openingBalance: 1200, closingBalance: 1000, interestAccrued: 50, cumulativeInterest: 50 }],
  balance: 1000, mortgageStartValue: 1200,
  totalPaid: 200, totalPrincipalPaid: 200, totalInterestPaid: 0, monthlyEquity: 100, monthlyRent: 0, interestRate: 0 }

async function fixtures(page, state = { puts: [], mortgage }) {
  await page.routeWebSocket('**/*', () => {})
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'))
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/v1/supervision/bootstrap') return route.fulfill({ json: { enabled: false } })
    if (path === '/api/v1/auth/context') return route.fulfill({ json: {
      needsSetup: false, user: { sub: 'sample', hid: 'fixture' }, browserAccess: { signedIn: true, apps: ['finance'] },
    } })
    if (path === '/api/v1/finance/payroll/sync' && request.method() === 'POST') {
      state.payroll = request.postDataJSON()
      return route.fulfill({ json: { success: true } })
    }
    if (path === '/api/v1/finance/data') {
      await state.loading
      return route.fulfill({ json: { budgets: { 2025: budget(2025), 2026: state.budget ?? budget(2026) }, mortgage: state.mortgage } })
    }
    if (path === '/api/v1/finance/dashboard-layout') {
      if (request.method() === 'PUT') {
        const body = request.postDataJSON()
        state.puts.push(body)
        state.layout = body.layout
      }
      return route.fulfill({ json: { owner: 'sample', household: 'fixture', revision: String(state.puts.length),
        status: state.layout ? 'custom' : 'default', layout: state.layout } })
    }
    return route.fulfill({ json: {} })
  })
  return state
}

const button = (page, name) => page.getByRole('button', { name, exact: true })

async function checkCharts(page) {
  const charts = page.locator('[data-dashboard-grid] svg.highcharts-root')
  await expect(charts).toHaveCount(4)
  await expect.poll(() => charts.evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect()
    const host = node.closest('[role="group"]').getBoundingClientRect()
    const tile = node.closest('[data-dashboard-tile]').getBoundingClientRect()
    return box.height > 50 && Math.abs(box.width - host.width) <= 1 && Math.abs(box.height - host.height) <= 1
      && box.left >= tile.left - 1 && box.right <= tile.right + 1 && box.top >= tile.top - 1 && box.bottom <= tile.bottom + 1
  }))).toEqual([true, true, true, true])
  await expect.poll(() => page.locator('.drill-chart-wrap').evaluate(el => {
    const pie = el.querySelector('.highcharts-pie-series').getBoundingClientRect()
    const chart = el.querySelector('svg.highcharts-root').getBoundingClientRect()
    const bars = [...el.querySelectorAll('.highcharts-column-series .highcharts-point, .highcharts-data-label text')]
    return pie.left > chart.left + chart.width * 0.6 && pie.top < chart.top + chart.height * 0.2
      && bars.some(node => node.getBoundingClientRect().right > pie.left)
      && bars.every(node => {
        const box = node.getBoundingClientRect()
        return box.right < pie.left || box.left > pie.right || box.top >= pie.bottom
      })
  })).toBe(true)
  const ticks = page.locator('.mortgage-chart-trigger .highcharts-yaxis-labels text')
  await expect.poll(async () => {
    const labels = await ticks.allTextContents()
    return labels.length > 1 && new Set(labels).size === labels.length
  }).toBe(true)
}

async function checkGeometry(page, columns) {
  const tiles = page.locator('[data-dashboard-tile]')
  await expect.poll(() => tiles.evaluateAll(nodes => new Set(nodes.map(node => node.offsetLeft)).size)).toBe(columns)
  expect(await tiles.evaluateAll(nodes => nodes.map(node => node.dataset.tileId))).toEqual([
    'cashFlow', 'savings', 'dayToDay', 'spending', 'mortgage', 'transfers',
  ])
  const boxes = await tiles.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))
  for (const [index, box] of boxes.entries()) {
    expect(Math.abs(box.width - boxes[0].width)).toBeLessThan(1)
    expect(Math.abs(box.height - boxes[0].height)).toBeLessThan(1)
    expect(box.x).toBe(boxes[index % columns].x)
    expect(box.y).toBe(boxes[index - index % columns].y)
    if (index % columns) expect(box.left).toBeGreaterThan(boxes[index - 1].right)
    if (index >= columns) expect(box.top).toBeGreaterThan(boxes[index - columns].bottom)
    if (columns > 1) await expect(tiles.nth(index)).toBeInViewport({ ratio: 1 })
  }
  expect(await page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  for (const control of await page.locator('header button, header select').all()) {
    await expect(control).toBeInViewport({ ratio: 1 })
    await control.click({ trial: true })
  }
  await checkCharts(page)
  const picker = page.getByLabel('Spending month')
  await expect(picker).toBeVisible()
  expect((await page.locator('.month-header').boundingBox()).height).toBeLessThanOrEqual(48)
  expect(await picker.evaluate(el => el.closest('.month-header').scrollWidth <= el.closest('.month-header').clientWidth)).toBe(true)
  expect(await page.locator('.transfer-scroll').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
}

test('aligns the header with the full grid and adapts dense charts to both themes', async ({ page }, testInfo) => {
  const sample = budget(2026)
  sample.monthlyBudget = Object.fromEntries([
    ...Object.entries(sample.monthlyBudget).slice(3),
    ...Object.entries(budget(2027).monthlyBudget).slice(0, 3),
  ])
  sample.shortTermBuckets = Object.fromEntries(
    ['Household', 'Trips', 'Education', 'Equipment', 'Projects', 'Wellness', 'Gifts', 'Other']
      .map((name, i) => [name, { budget: 1200, debits: 1100 - i * 120, credits: 20, balance: 120 + i * 120, transactions: [] }]))
  sample.shortTermStatus = { budget: 9600, credits: 160, debits: 5440, balance: 4320 }
  await fixtures(page, { puts: [], mortgage, budget: sample })
  await page.setViewportSize({ width: 1920, height: 940 })
  await page.goto('/finances')
  const logo = page.locator('.ds-wordmark')
  await expect(logo).toBeVisible()
  await expect(logo).toHaveCSS('user-select', 'none')
  await expect(logo.locator('img')).toHaveJSProperty('draggable', false)
  const grid = await page.locator('[data-dashboard-grid]').boundingBox()
  const settings = await button(page, 'Finance settings').boundingBox()
  const year = await page.getByLabel('Budget year').boundingBox()
  expect(Math.abs((await logo.boundingBox()).x - grid.x)).toBeLessThan(3)
  expect(Math.abs(settings.x + settings.width - grid.x - grid.width)).toBeLessThan(3)
  expect(Math.abs(year.x + year.width / 2 - 960)).toBeLessThan(2)
  for (const name of ['Light', 'Dark']) {
    await button(page, 'Appearance').click()
    await page.getByRole('menuitem', { name }).click()
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', name.toLowerCase())
    const headings = page.locator('.budget-block > h2')
    await expect(headings).toHaveCount(6)
    for (const heading of await headings.all()) {
      await expect(heading).toHaveCSS('background-color', name === 'Light' ? 'rgb(68, 68, 68)' : 'rgb(10, 14, 18)')
      await expect(heading).toHaveCSS('color', name === 'Light' ? 'rgb(255, 255, 255)' : 'rgb(232, 238, 243)')
      await checkContrast(heading)
    }
    const table = page.locator('.overviewTable')
    expect(await table.locator('tr:not(.sum) > *').evaluateAll(cells =>
      cells.every(cell => getComputedStyle(cell).borderWidth === '0px'))).toBe(true)
    await expect(table.locator('tr.sum td').first()).toHaveCSS('border-top-width', '1px')
    for (const [period, badge] of [['past', 'spent'], ['present', 'gained']]) {
      const tint = await page.locator('.status-badge .' + badge).evaluate(el => getComputedStyle(el).backgroundColor)
      await expect(table.locator('tr.' + period).first()).toHaveCSS('background-color', tint)
    }
    await checkContrast(table.locator('tr.future td').first())
    await checkContrast(page.locator('.surplus.positive').first())
    for (const badge of ['amount', 'gained', 'spent', 'remaining']) {
      await checkContrast(page.locator('.status-badge .' + badge))
    }
    const surplus = page.locator('.surplus.positive').first()
    const unspent = page.locator('[data-tile-id="savings"] .highcharts-series-2 .highcharts-point').first()
    await expect(unspent).toHaveCSS('fill', await surplus.evaluate(el => getComputedStyle(el).backgroundColor))
    const labels = page.locator('.drill-chart-wrap .highcharts-data-label text')
    await expect(labels.first()).toHaveCSS('fill', await page.locator('.budget-block').first().evaluate(el => getComputedStyle(el).color))
    for (const id of ['dayToDay', 'savings']) {
      await expect(page.locator(`[data-tile-id="${id}"] .highcharts-column-series .highcharts-point, [data-tile-id="${id}"] .highcharts-bar-series .highcharts-point`).first()).toHaveCSS('stroke-width', '0px')
    }
    await page.screenshot({ path: testInfo.outputPath('wide-' + name + '.png') })
  }
})

test('drills through Other, opens matching transactions and returns to each level', async ({ page }, testInfo) => {
  const sample = budget(2026)
  const tags = ['Housing', 'Taxes', 'Home Maintenance', 'Long-term Savings', 'Groceries', 'Tax', 'Learning & Leisure', 'Air Travel']
  const amounts = [164000, 66000, 29000, 26000, 12000, 12000, 11000, 11000, ...Array(15).fill(3000)]
  for (const month of Object.values(sample.dayToDayBudget)) month.transactions = []
  sample.dayToDayBudget['2026-01'].transactions = amounts.map((amount, i) => ({
    id: String(i), amount, expenseAmount: amount, date: '2026-01-02',
    tagNames: [tags[i] ?? 'Small ' + i, 'Taxes'], description: 'Purchase ' + i,
  }))
  await fixtures(page, { puts: [], mortgage, budget: sample })
  await page.setViewportSize({ width: 1920, height: 940 })
  await page.goto('/finances')
  const spending = page.locator('.drill-chart-wrap')
  const columns = spending.locator('.highcharts-column-series .highcharts-point')
  const slices = spending.locator('.highcharts-pie-series .highcharts-point')
  await expect(columns).toHaveCount(9)
  await checkCharts(page)
  await page.screenshot({ path: testInfo.outputPath('spending.png') })
  await columns.last().click()
  await expect(columns).toHaveCount(11)
  await expect(spending.locator('[aria-current]')).toContainText('Other: $45K')
  await slices.last().click()
  await expect(columns).toHaveCount(5)
  await expect(spending.locator('[aria-current]')).toContainText('Other: $15K')
  await columns.first().click()
  await expect(page.getByRole('dialog')).toContainText('Purchase 18')
  await page.keyboard.press('Escape')
  await expect(columns).toHaveCount(5)
  await spending.getByRole('button', { name: /Other:/ }).click()
  await expect(columns).toHaveCount(11)
  await spending.getByRole('button', { name: /Total:/ }).click()
  await expect(columns).toHaveCount(9)
  await columns.nth(1).click()
  await expect(page.getByRole('dialog')).toContainText('Purchase 1')
  await expect(page.getByRole('dialog')).not.toContainText('Purchase 18')
})

test('keeps the entire overview reachable', async ({ page }, testInfo) => {
  await fixtures(page)
  await page.goto('/budget')
  const tiles = page.locator('[data-dashboard-tile]')
  const main = page.locator('main')
  for (const [width,height] of [[1440,900],[1280,720],[1100,900]]) {
    await page.setViewportSize({width,height})
    await expect(tiles).toHaveCount(6)
    await checkGeometry(page, width > 1200 ? 3 : 2)
    await page.screenshot({ path: testInfo.outputPath('finance-' + width + '.png') })
    const cash = page.locator('[data-tile-id="cashFlow"] .budget-block-content')
    expect(await cash.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
    expect(await main.evaluate(el=>el.scrollHeight-el.clientHeight)).toBeLessThanOrEqual(1)
    expect(await page.evaluate(()=>document.documentElement.scrollHeight-innerHeight)).toBeLessThanOrEqual(1)
  }
  await expect(page.getByRole('button',{name:'Finance settings'})).toBeInViewport()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  for (const width of [1201, 1200, 1001, 1000, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await checkGeometry(page, width > 1200 ? 3 : width > 1000 ? 2 : 1)
  }
  await page.screenshot({ path: testInfo.outputPath('finance-390.png') })
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 420 })
    await expect.poll(() => main.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(1)
    await tiles.last().scrollIntoViewIfNeeded()
    await expect(tiles.last()).toBeInViewport()
  }
  await expect(page.locator('.ds-wordmark')).toContainText('Dayside Finance')
})

test('restores hidden charts, changes appearance and explores months and drawers without saving', async ({ page }) => {
  const state = await fixtures(page)
  await page.goto('/finances')
  const chart = page.locator('.budget-burn-down-chart')
  await expect(chart.locator('svg.highcharts-root')).toBeVisible()
  const initial = await chart.boundingBox()
  await button(page, 'Finance settings').click()
  await expect(chart).toBeHidden()
  await page.setViewportSize({ width: 1100, height: 900 })
  await button(page, 'Return to dashboard').click()
  await expect(chart).toBeVisible()
  await expect.poll(async () => (await chart.boundingBox()).width).toBeGreaterThan(initial.width)
  await checkCharts(page)
  const axisColor = () => chart.locator('.highcharts-yaxis-labels text').first().evaluate(el => getComputedStyle(el).fill)
  let lightColor
  for (const name of ['Light', 'Dark']) {
    await button(page, 'Appearance').click()
    await page.getByRole('menuitem', { name }).click()
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', name.toLowerCase())
    await expect.poll(() => chart.locator('.highcharts-subtitle').evaluate(el => getComputedStyle(el).fill)).toBe(await axisColor())
    if (name === 'Light') lightColor = await axisColor()
    else await expect.poll(axisColor).not.toBe(lightColor)
  }
  const picker = page.getByLabel('Spending month')
  await expect(button(page, 'Next month')).toBeDisabled()
  await picker.selectOption('2026-01')
  await expect(button(page, 'Previous month')).toBeDisabled()
  await button(page, 'Next month').click()
  await expect(picker).toHaveValue('2026-02')
  await picker.selectOption('2026-11')
  await button(page, 'Previous month').click()
  await expect(picker).toHaveValue('2026-10')
  await expect(chart.locator('.highcharts-title')).not.toBeVisible()
  await button(page, 'Open mortgage details').click()
  const plan = page.locator('input').and(page.getByLabel('Payment Plan'))
  await plan.click()
  await page.getByRole('option', { name: 'extra' }).click()
  await expect(plan).toHaveValue('extra')
  await page.keyboard.press('Escape')
  await expect(plan).toBeHidden()
  await button(page, 'Open transfers').click()
  await expect(page.getByRole('dialog')).toContainText('Savings deposit')
  await page.keyboard.press('Escape')
  await page.getByLabel('Budget year').selectOption('2025')
  await expect(picker).toHaveValue('2025-12')
  expect(state.puts).toEqual([])
})

// Resolve color-mix() and other computed colors through the browser's sRGB canvas.
async function checkContrast(locator) {
  await expect(locator).toBeVisible()
  const contrast = await locator.evaluate(node => {
    const ctx = document.createElement('canvas').getContext('2d')
    function luminance(color) {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, channel => {
        const value = channel / 255
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    let surface = node
    while (getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement
    const bg = luminance(getComputedStyle(surface).backgroundColor)
    const fg = luminance(getComputedStyle(node).color)
    return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05)
  })
  expect.soft(contrast, locator.toString()).toBeGreaterThanOrEqual(4.5)
}

for (const theme of ['Light', 'Dark']) {
  test('keeps income and pairing controls legible in ' + theme, async ({ page }) => {
    await fixtures(page)
    await page.goto('/budget')
    await button(page, 'Appearance').click()
    await page.getByRole('menuitem', { name: theme }).click()
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', theme.toLowerCase())
    await button(page, 'January 2026 cash flow').click()
    const income = page.locator('tr.income')
    await expect(income).toContainText('Paycheck')
    for (const selector of ['.description-col', '.memo', '.amount-col', '.txn-menu-btn']) {
      await checkContrast(income.locator(selector))
    }
    await button(income, 'Transaction actions').click()
    const pair = button(page, 'Pair')
    await checkContrast(pair)
    await pair.hover()
    await checkContrast(pair)
    await pair.click()
    await checkContrast(page.locator('.pair-banner span').first())
    await checkContrast(button(page, 'Cancel'))
    await page.locator('tr.expense').getByText('Farm stand').click()
    await expect(page.locator('.pair-notice')).toContainText('Pair saved')
    await checkContrast(page.locator('.pair-notice span'))
    await checkContrast(page.locator('.pair-notice-dismiss'))
    await page.locator('.pair-notice-dismiss').click()
    await expect(page.locator('.pair-notice')).toBeHidden()
  })
}

test('shows loading, missing mortgage, failed refresh and compact payroll', async ({ page }) => {
  const state = await fixtures(page)
  state.mortgage = null
  let release
  state.loading = new Promise(resolve => { release = resolve })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/v1/finance/refresh', route => route.fulfill({ status: 400, json: { error: 'Unavailable' } }))
  await page.goto('/budget')
  await expect(page.getByLabel('Loading finance data')).toBeVisible()
  release()
  await expect(page.getByText('No mortgage configured')).toBeVisible()
  await button(page, 'Finance actions').click()
  await page.getByRole('menuitem', { name: 'Refresh finance data' }).click()
  await expect(page.getByRole('alert')).toContainText('Refresh failed')
  await expect(page.locator('[data-dashboard-tile]')).toHaveCount(6)
  await button(page, 'Finance actions').click()
  await page.getByRole('menuitem', { name: 'Sync payroll' }).click()
  await page.getByLabel('Session Token').fill('synthetic')
  await button(page, 'Sync Payroll').click()
  await expect(page.getByText('Payroll synced successfully!')).toBeVisible()
  expect(state.payroll).toEqual({ token: 'synthetic' })
})

test('shares saved preferences across contexts and resets them', async ({ page, browser, baseURL }) => {
  const state = await fixtures(page)
  await page.goto('/budget?settings=1')
  await page.getByLabel('Fit to screen').uncheck()
  await button(page, 'Edit Day-to-day Spending').click()
  await page.getByLabel('Starting month').selectOption('09')
  await button(page, 'Edit Mortgage').click()
  await page.getByLabel('Payment plan').selectOption('extra')
  await button(page, 'Duplicate tab').click()
  const label = 'LongDashboardLabel'.repeat(2)
  await page.getByLabel('Tab name').fill(label)
  await button(page, 'Create copy').click()
  await button(page, 'Save').click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  expect(state.puts).toHaveLength(1)

  const other = await browser.newPage({ baseURL })
  try {
    await fixtures(other, state)
    await other.goto('/finances')
    await expect(other.locator('[data-dashboard-grid]')).toHaveAttribute('data-fit', 'false')
    const lastTile = other.locator('[data-dashboard-tile]').last()
    await expect(lastTile).toHaveAttribute('data-tile-id', 'transfers')
    await expect.poll(() => other.locator('main').evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(1)
    await lastTile.scrollIntoViewIfNeeded()
    // Chromium rounds the last scroll offset to a physical pixel.
    await expect(lastTile).toBeInViewport({ ratio: 0.999 })
    await button(other, 'Open transfers').click()
    await expect(other.getByRole('dialog')).toContainText('Savings deposit')
    await other.keyboard.press('Escape')
    await expect(other.getByLabel('Spending month')).toHaveValue('2026-09')
    await button(other, 'Open mortgage details').click()
    await expect(other.locator('input').and(other.getByLabel('Payment Plan'))).toHaveValue('extra')
    await other.keyboard.press('Escape')
    await other.setViewportSize({ width: 640, height: 360 })
    await other.getByRole('link', { name: label }).click()
    await expect(button(other, 'Finance settings')).toBeInViewport({ ratio: 1 })
    await button(other, 'Finance settings').click()
    await button(other, 'Reset to defaults').click()
    await button(other, 'Confirm reset').click()
    await button(other, 'Save').click()
    await expect(other.getByText('Saved', { exact: true })).toBeVisible()
    expect(state.puts[1]).toMatchObject({ useDefault: true })
    await other.setViewportSize({ width: 1280, height: 720 })
    await button(other, 'Return to dashboard').click()
    await expect(other.locator('[data-dashboard-grid]')).toHaveAttribute('data-fit', 'true')
    await expect(other.getByRole('navigation')).toHaveCount(0)
  } finally {
    await other.close()
  }
})

test('Back then Stay preserves a dirty direct Settings entry across routes', async ({ page }) => {
  await fixtures(page)
  // Seed two same-document BrowserRouter entries without a Finance origin.
  await page.addInitScript(() => {
    history.replaceState({ idx: 0, key: 'previous' }, '', '/health')
    history.pushState({ idx: 1, key: 'direct' }, '', '/budget?settings=1')
  })
  await page.goto('/budget?settings=1')
  const fit = page.getByLabel('Fit to screen')
  await fit.uncheck()
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog', { name: 'Discard dashboard changes?' })).toBeVisible()
  await button(page, 'Stay').click()
  await expect(page).toHaveURL(/budget\?settings=1/)
  await expect(fit).not.toBeChecked()
  await page.goBack()
  await expect(page.getByRole('dialog', { name: 'Discard dashboard changes?' })).toBeVisible()
  await button(page, 'Discard').click()
  await expect(page).toHaveURL(/health$/)
  await expect(fit).toHaveCount(0)
})
