import { test, expect } from '@playwright/test'
import { policy, watchdog } from '../../../__platforms/chromium/terminal/policy.mjs'

test('terminal health probe recovers an unready fitness page and off-route history changes', async ({page})=>{
  const config = policy({app:'fitness',timeout:12000},{origin:'https://station.test',device:'fixture'})
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<main data-fitness-ready="false">Loading</main>'}))
  let resets = 0
  const watch = watchdog(config.timeout,()=>{resets++},0)
  await page.goto(config.start)
  const check = async time=>{
    if (!config.allowed(page.url())) watch.failed(time)
    else if (await page.locator(config.selector).count()) watch.health(true,time)
    watch.tick(time)
  }
  await check(12000)
  expect(resets).toBe(1)
  await page.evaluate(()=>{document.querySelector('main').dataset.fitnessReady='true'})
  await check(23000)
  for (const path of ['home/session-123','users','ambience/party-1','home']) {
    await page.evaluate(path=>history.replaceState(null,'','/fitness/'+path), path)
    await check(24000)
    expect(resets).toBe(1)
  }
  await check(25000)
  expect(resets).toBe(1)
  expect((await page.screenshot()).length).toBeGreaterThan(100)
  await page.evaluate(()=>history.pushState(null,'','/admin'))
  await check(26000)
  expect(resets).toBe(2)
})

for (const screen of ['home','training']) {
  test('fresh fitness launch retains identity after routing to '+screen, async ({page})=>{
    const config = policy({app:'fitness',timeout:12000},{
      origin:'https://station.test',device:'fixture-1',screens:'training,history'
    })
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`
      <script type="module">
        import { initialFitnessScreen, readFitnessDevice } from '/startup.js'
        document.body.dataset.device = readFitnessDevice()
        if (location.pathname === '/fitness') {
          const first = initialFitnessScreen({${screen}:{},second:{}},{currentView:'menu'})
          history.replaceState(null,'',first.path)
        }
      </script><body></body>`}))
    await page.route('**/startup.js',route=>route.fulfill({
      path:'__app_modules/wellness/fitness/browser/lib/startup.js',contentType:'application/javascript'
    }))
    const changes = []
    page.on('framenavigated',frame=>changes.push(frame.url()))
    await page.goto(config.start)
    await expect(page).toHaveURL('https://station.test/fitness/'+screen)
    await expect(page.locator('body')).toHaveAttribute('data-device','fixture-1')
    await page.reload()
    await expect(page.locator('body')).toHaveAttribute('data-device','fixture-1')
    expect(changes).toContain(config.start)
    expect(changes.every(config.allowed)).toBe(true)
  })
}
