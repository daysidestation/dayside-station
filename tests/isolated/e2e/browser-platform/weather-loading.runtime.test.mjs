import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const report = temp => ({
  current: { temp, code: 2, aqi: 50 },
  hourly: Array.from({length:36}, (_, i) => ({time:new Date(Date.now()+(i+1)*3600000).toISOString(), temp})),
});

for (const width of [360, 1440]) {
  test('weather widgets share a source through retry, empty, refresh and replacement at ' + width, async ({page}) => {
    const events = [];
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      const fields = message.text().split('[Logger] ui.loading.complete ')[1];
      if (!fields) return;
      const data = JSON.parse(fields);
      if (!['weather','weather-forecast'].includes(data.componentId)) return;
      events.push(data);
      console.log(JSON.stringify({event:'ui.loading.complete',data}));
    });
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.addInitScript(() => {
      const interval = window.setInterval;
      window.setInterval = (fn, ms, ...args) => {
        if (ms === 123000) window.pollWeather = fn;
        return interval(fn, ms, ...args);
      };
    });
    const reads = [];
    const probe = await openHeld(page, {name:'weather', width, url:'/screen/desk', answer:({pathname}) => {
      if (pathname.startsWith('/api/v1/screens/')) {
        const screen = pathname.split('/').at(-1);
        return { screen, input:{type:'keyboard'},
          data:{weather:{source:'/api/v1/home/weather/'+screen, refresh:123}},
          layout:{children:['weather','weather-forecast','clock'].map(widget => ({widget,grow:1}))} };
      }
      if (pathname.startsWith('/api/v1/home/weather/')) {
        const gate = Promise.withResolvers();
        reads.push(gate);
        return gate.promise;
      }
    }});
    const widgets = page.locator('.screen-widget');
    const current = widgets.nth(0), forecast = widgets.nth(1);
    const anchors = ['.screen-widget:first-child','.screen-widget:nth-child(2)', '.screen-widget:nth-child(3)', '.flipUnitContainer'];
    const poll = async count => {
      await page.evaluate(() => window.pollWeather());
      await expect.poll(() => reads.length).toBe(count);
    };
    await expect.poll(() => reads.length).toBe(1);
    await probe.settle();
    const before = await probe.places(anchors);
    const stable = async () => {
      await probe.settle();
      const after = await probe.places(anchors);
      probe.expectStill(before, after);
      console.log(width, 'movement', Math.max(...anchors.flatMap(key => ['top','left'].map(side => Math.abs(after[key][side]-before[key][side])))));
    };
    for (const region of [current,forecast]) {
      const body = region.locator('.ds-slot--loading .ds-slot__body');
      await expect(body).toHaveCSS('animation-delay','0.14s');
      await expect(body.locator('[aria-hidden=true] .ds-skeleton').first()).toBeVisible();
      await expect(body.locator('button,a[href],input,[tabindex="0"]')).toHaveCount(0);
    }
    const size = async region => region.evaluate(node => {
      const box = node.getBoundingClientRect();
      return [box.width,box.height];
    });
    const held = await Promise.all([size(current.locator('table')),size(forecast.locator('.ds-slot__body > div'))]);
    reads[0].resolve({status:503});
    await expect(page.getByRole('alert')).toHaveCount(2);
    await stable();
    await current.getByRole('button',{name:'Retry'}).press('Enter');
    await expect(current.locator('.ds-slot--loading')).toBeFocused();
    await expect.poll(() => reads.length).toBe(2);
    await stable();
    reads[1].resolve({current:{},hourly:[{time:new Date(Date.now()+40*3600000).toISOString(),temp:10}]});
    await expect(widgets.locator('.ds-slot--empty [role=status]')).toHaveCount(2);
    await stable();
    await poll(3);
    reads[2].resolve({current:report(20).current, hourly:[]});
    await expect(current).toContainText('68°');
    await expect(forecast.getByRole('status')).toBeVisible();
    await stable();
    await poll(4);
    reads[3].resolve(report(20));
    await expect(forecast).toContainText('68°');
    await stable();
    const loaded = await Promise.all([size(current.locator('table')),size(forecast.locator('.ds-slot--loaded > div').first())]);
    console.log(width, 'held and loaded', held, loaded);
    held.forEach((box,i) => box.forEach((n,j) => expect(Math.abs(n-loaded[i][j])).toBeLessThanOrEqual(8)));
    await poll(5);
    await stable();
    reads[4].resolve({status:503});
    for (const region of [current,forecast]) {
      await expect(region.getByRole('status')).toContainText('Couldn’t refresh');
      await expect(region).toContainText('68°');
      await expect(region.locator('.ds-skeleton')).toHaveCount(0);
    }
    await stable();
    await forecast.getByRole('button',{name:'Retry'}).press('Enter');
    await expect(forecast.locator('.ds-slot--loaded')).toBeFocused();
    await expect.poll(() => reads.length).toBe(6);
    reads[5].resolve(report(30));
    for (const region of [current,forecast]) await expect(region).toContainText('86°');
    await stable();
    await poll(7);
    await page.evaluate(() => {
      history.pushState({},'', '/screen/second');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect.poll(() => reads.length).toBe(8);
    await expect(widgets.locator('.ds-slot--loading')).toHaveCount(2);
    await stable();
    reads[7].resolve(report(10));
    await expect(current).toContainText('50°');
    reads[6].resolve(report(40));
    await stable();
    for (const region of [current,forecast]) await expect(region).toContainText('50°');
    await probe.expectNoShift();
    expect(errors).toEqual([]);
    for (const id of ['weather','weather-forecast']) {
      const rows = events.filter(e => e.componentId === id);
      expect(rows.map(e => [e.waitType,e.outcome])).toEqual([
        ['host','failed'], ['host','empty'], ['refresh',id === 'weather' ? 'loaded' : 'empty'],
        ['refresh','loaded'], ['refresh','failed'], ['refresh','loaded'], ['refresh','cancelled'], ['host','loaded'],
      ]);
      for (const row of rows) {
        expect(row).toMatchObject({missing:false,regionId:'sources'});
        if (row.waitType === 'refresh') expect(row.visibleMs).toBe(0);
        else expect(row.visibleMs).toBeGreaterThan(0);
      }
    }
    expect(new Set(events.map(e => e.waitId)).size).toBe(16);
  });
}
