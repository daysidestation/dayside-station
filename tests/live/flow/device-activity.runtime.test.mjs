import { test, expect } from '@playwright/test';

// Point BASE_URL at a test deployment provisioned for the synthetic tv
// workload. To run without any deployment use BASE_URL=http://127.0.0.1
// and DEVICE_ACTIVITY_LOOPBACK=1 with this command from the repository root.
// npx playwright test --config tests/_infrastructure/config/playwright.config.mjs tests/live/flow/device-activity.runtime.test.mjs --workers=1

const loopback = process.env.DEVICE_ACTIVITY_LOOPBACK === '1';
test.use({ignoreHTTPSErrors:loopback});
let server;
test.afterEach(async()=>{await server?.close();});

async function setupContexts(page,browser,origin) {
  const cookie = station => ({name:'__Host-dayside_station',value:station.credential,url:origin+'/',secure:true,httpOnly:true});
  await page.context().addCookies([cookie(server.fixture.kiosk)]);
  const viewer = await browser.newPage({ignoreHTTPSErrors:true});
  await viewer.context().addCookies([cookie(server.fixture.viewer)]);
  await viewer.addInitScript(()=>{window.__DAYSIDE_DEVICE_ID='viewer';});
  return viewer;
}

if (loopback) {
  test('disabled startup preserves denial across reconnect',async ({page,browser},testInfo)=>{
    const {startActivityServer} = await import('../../_lib/device-activity-server.mjs');
    server = await startActivityServer(testInfo.outputPath('vite-cache'),{
      rollout:{version:1,publishers:[],readers:[]},
    });
    const {origin} = server;
    const viewer = await setupContexts(page,browser,origin);
    const path = '/api/v1/device/tv/activities?version=1';
    const headers = {'X-Dayside-Device':'fleet:viewer'};
    await page.addInitScript(()=>{window.__DAYSIDE_DEVICE_ID='tv';});
    try {
      for (const appId of ['keycode','websocket']) {
        const opening = page.waitForResponse(response=>
          response.url()===origin+path && response.request().method()==='POST' &&
          response.request().postDataJSON().action==='open',{timeout:15000});
        await page.goto(origin+'/app/'+appId);
        const openResponse = await opening;
        expect(openResponse.status()).toBe(403);
        expect(server.fixture.activityService.knownDeviceIds()).toEqual([]);
        expect((await viewer.request.get(origin+path,{headers})).status()).toBe(403);
      }
    } finally {
      await viewer.close();
    }
  });
}

test('a standalone launcher replaces its live app on reconnect',async ({page,request,browser},testInfo)=>{
  let viewer;
  let origin = '';
  if (process.env.DEVICE_ACTIVITY_LOOPBACK === '1') {
    const { startActivityServer } = await import('../../_lib/device-activity-server.mjs');
    server = await startActivityServer(testInfo.outputPath('vite-cache'));
    origin = server.origin;
    viewer = await setupContexts(page,browser,origin);
  }
  const path = '/api/v1/device/tv/activities?version=1';
  const headers = {'X-Dayside-Device':viewer?'fleet:viewer':'fleet:tv'};
  if (viewer) {
    // A device header without a pairing is forbidden. A revoked credential
    // below is rejected earlier by the station session check.
    expect((await request.get(origin+path,{headers})).status()).toBe(403);
    expect((await page.request.get(origin+path)).status()).toBe(403);
    expect((await viewer.request.get(origin+path.replace('/tv/','/other/'))).status()).toBe(403);
    expect((await viewer.request.post(origin+path,{headers:{Origin:origin}})).status()).toBe(403);
    expect((await page.request.post(origin+path,{headers:{Origin:'https://foreign.invalid'}})).status()).toBe(403);
  }
  const read = async (suffix='')=>{
    const response = await (viewer?.request ?? request).get(origin+path+suffix,{headers});
    expect(response.status()).toBe(200);
    return response.json();
  };
  await page.addInitScript(()=>{window.__DAYSIDE_DEVICE_ID='tv';});
  const first = await read();
  expect(first.activities).toEqual([]);
  for (const appId of ['keycode','websocket']) {
    const replacement = page.waitForResponse(response=>
      response.url().endsWith(path) && response.request().method()==='POST' &&
      response.request().postDataJSON().report?.activities.some(a=>a.payload.appId===appId),{timeout:15000});
    await page.goto(origin+'/app/'+appId);
    expect((await replacement).status()).toBe(200);
    if (viewer) {
      await viewer.goto(origin+'/viewer');
      await expect(viewer.locator('[data-activity-id]')).toHaveCount(1,{timeout:15000});
    }
    const summary = await read();
    if (viewer) await expect(viewer.locator('[data-activity-id]')).toHaveAttribute('data-activity-id',summary.activities[0].id);
    expect(summary.activities).toMatchObject([{schema:'app.running',primary:true,payload:{appId}}]);
    const detail = await read('&view=detail&revision='+summary.revision);
    expect(detail.activities).toMatchObject([{id:summary.activities[0].id,payload:{appId}}]);
    const replay = await read('&since='+summary.revision);
    expect(replay.activities).toMatchObject([{id:summary.activities[0].id,payload:{appId}}]);
  }
  await page.close();
  await expect.poll(async()=> (await read()).activities,{timeout:22000}).toEqual([]);
  if (viewer) {
    await server.fixture.viewer.revoke();
    expect((await viewer.request.get(origin+path)).status()).toBe(401);
    await viewer.close();
  }
});
