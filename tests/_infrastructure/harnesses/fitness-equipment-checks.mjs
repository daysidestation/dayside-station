import assert from 'node:assert/strict';
import { join } from 'node:path';

/**
 * Getting on and off machines by touch, and the hardware message over the
 * picture. The garage screen is 1920x1080 at scale 1.4: 1371x771.
 */
export async function verifyEquipment(page, evidence, engine, outDir) {
  const shot = (label) => page.screenshot({ path: join(outDir, `${engine}-equipment-${label}.png`) });
  const render = (options) => page.evaluate((o) => window.renderEquipment(o), options);
  const settle = () => page.waitForTimeout(500);
  const button = (name) => page.getByRole('button', { name });
  // A name in the open picker; the same person's card is behind it.
  const person = (name) => page.locator('.equipment-dialog').last().getByRole('button', { name, exact: true });
  const rects = () => page.evaluate(() => {
    const of = (el) => el && (({ left, top, right, bottom, width, height }) => ({ left, top, right, bottom, width, height }))(el.getBoundingClientRect());
    const one = (selector) => of(document.querySelector(selector));
    return {
      view: { width: innerWidth, height: innerHeight },
      devices: one('.fitness-sidebar-devices'), heading: one('.device-zone-info') || one('.device-wrapper'),
      sidebar: one('.fitness-sidebar-container'), alert: one('.hw-alert button'), fab: one('.fitness-player__voice-memo-fab'),
      back: one('.fitness-chart-overlay button'),
      corners: [...document.querySelectorAll('.fitness-mirror-hotspot')].map(of),
      rows: [...document.querySelectorAll('.rpm-device-item')].map(of),
      dialog: one('.equipment-dialog__panel'),
    };
  });
  const apart = (a, b) => !a || !b || a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5;

  for (const viewport of [{ width: 1371, height: 771 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(viewport);
    for (const mode of [{ fullscreen: false, chart: false }, { fullscreen: false, chart: true }, { fullscreen: true, chart: false }]) {
      await render({ count: 3, rpm: 3, radioDown: true, ...mode });
      await settle();
      const g = await rects();
      const what = JSON.stringify({ mode, ...g });
      assert.ok(g.alert?.height >= 48, 'the message shows and can be tapped ' + what);
      for (const other of [...g.corners, g.sidebar, g.fab, g.back]) assert.ok(apart(g.alert, other), 'the message covers nothing ' + what);
      if (!mode.fullscreen) {
        assert.ok(g.heading.top - g.devices.top <= 10, 'the riders start at the top ' + what);
        assert.ok(g.rows.length > 0 && g.rows.every((row) => row.height >= 44), 'bike rows can be tapped ' + what);
      }
      evidence.push({ equipment: 'alert', ...mode, ...g });
      await shot(`${viewport.width}-${mode.fullscreen ? 'fullscreen' : mode.chart ? 'chart' : 'sidebar'}`);
    }
    await render({ fullscreen: false, chart: false, radioDown: false });
    await settle();
    assert.equal((await rects()).alert, null, 'no message while all is well');
  }

  await page.setViewportSize({ width: 1371, height: 771 });
  await render({ count: 3, rpm: 3, radioDown: true });
  await settle();
  await page.locator('.hw-alert button').click();
  assert.ok(await page.evaluate(() => window.hardwareOpened), 'the message opens the hardware screen');

  // Off the tricycle from the rider's own card, then somebody else on from the row.
  await button(/^Tricycle: Rider 0, 0 RPM\. Tap to change$/).click();
  await shot('picker');
  await button('Take Rider 0 off').click();
  await settle();
  assert.equal(await page.evaluate(() => window.equipmentRiders.tricycle), undefined);
  await shot('detached');
  await button(/^Tricycle: Nobody/).click();
  const last = person('Household Person 17');
  await last.scrollIntoViewIfNeeded();
  const g = await rects();
  const box = await last.boundingBox();
  assert.ok(g.dialog.top >= 0 && g.dialog.bottom <= 771 && box.y + box.height <= g.dialog.bottom, 'the last person can be reached');
  await shot('picker-end');
  await last.click();
  await settle();
  assert.equal(await page.evaluate(() => window.equipmentRiders.tricycle), 'house-17');
  await button(/^Bike A: Nobody/).click();
  await person('Rider 1').click();
  await settle();
  assert.ok(await page.locator('.device-wrapper').getByRole('button', { name: /^Bike A: Rider 1/ }).isVisible(), 'the bike joins its rider\u2019s card');
  assert.ok(!await page.evaluate(() => window.strapPicker), 'the strap picker stayed shut');
  await shot('attached');

  // Equipment with no card, from the menu.
  await button('Open settings').click();
  await settle();
  const menu = await page.evaluate(() => { const el = document.querySelector('.sidebar-menu-content'); return { scroll: el.scrollHeight, room: el.clientHeight, rows: [...el.querySelectorAll('.menu-group > *')].map((row) => [row.className.slice(0, 40), Math.round(row.getBoundingClientRect().height * 10) / 10]) }; });
  evidence.push({ equipment: 'menu', ...menu });
  await shot('menu');
  assert.ok(menu.scroll <= menu.room + 1, 'the settings menu fits without scrolling ' + JSON.stringify(menu));
  await page.getByRole('button', { name: 'Equipment', exact: true }).click();
  await shot('list');
  const sheet = (await rects()).dialog;
  assert.ok(sheet.top >= 0 && sheet.bottom <= 771, 'the list fits ' + JSON.stringify(sheet));
  await button(/^Pull-up Bar/).click();
  await person('Rider 2').click();
  assert.equal(await page.evaluate(() => window.equipmentRiders.bar), 'rider-2');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.equipment-dialog').count(), 0);
  assert.ok(await page.locator('.fitness-sidebar-menu').isVisible(), 'the menu is still there');
}
