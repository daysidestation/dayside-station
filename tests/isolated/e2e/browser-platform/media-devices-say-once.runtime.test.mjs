// One who listens to Devices hears a change once: the page's own press, and one made on another page, by devices that answer.
import { expect, test } from '@playwright/test';
import { createLiveHouse } from './library-capture/liveHouse.fixture.mjs';
import { CASES, serveHousehold } from './library-capture/worstCaseHousehold.fixture.mjs';

/** Notes each time the words of a live region change to something, as a screen reader would say them. */
const listen = () => {
  window.__said = [];
  const LIVE = '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]';
  const last = new Map();
  const words = (region) => region.textContent.replace(/\s+/g, ' ').trim();
  const look = () => {
    for (const region of document.querySelectorAll(LIVE)) {
      const now = words(region);
      if (last.has(region) && last.get(region) === now) continue;
      last.set(region, now);
      if (now) window.__said.push(now);
    }
  };
  for (const region of document.querySelectorAll(LIVE)) last.set(region, words(region));
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['role', 'aria-live'] });
};

test('a change is said once, on the page that made it and on another', async ({ context, baseURL }) => {
  const house = createLiveHouse({ 'den-tv': { state: 'playing', items: [CASES[0]], position: 620 } });
  const open = async () => {
    const page = await context.newPage();
    await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, house });
    await page.goto('/library?view=fleet');
    await expect(page.getByTestId('fleet-state-den-tv')).toContainText('Playing');
    await page.waitForTimeout(1500);
    await page.evaluate(listen);
    return page;
  };
  const here = await open();
  const there = await open();
  try {
    const change = async (page, button, state) => {
      const sent = house.commands.length;
      for (const each of [here, there]) await each.evaluate(() => { window.__said = []; });
      await page.getByTestId('fleet-card-den-tv').getByRole('button', { name: button }).click();
      for (const each of [here, there]) await expect(each.getByTestId('fleet-state-den-tv')).toContainText(state);
      // Longer than a device's regular report, so a repeat of the same state is heard too.
      await here.waitForTimeout(7000);
      expect(house.commands).toHaveLength(sent + 1);
      return Promise.all([here, there].map((each) => each.evaluate(() => window.__said)));
    };
    expect(await change(here, /^Pause/, 'Paused')).toEqual([['Paused'], ['Den TV: paused']]);
    expect(await change(there, /^Stop/, 'On')).toEqual([['Den TV: stopped'], ['Den TV: stopped']]);
  } finally { house.close(); }
});

test('each step of a start is said once', async ({ page, baseURL }) => {
  const house = createLiveHouse({ 'den-tv': {} });
  await serveHousehold(page, new URL(baseURL).origin, { signedIn: true, firstUseCard: false, playing: false, house });
  await page.goto(`/library?view=detail&contentId=${encodeURIComponent(CASES[0].contentId)}`);
  await page.locator('.media-destination-control-name').first().click();
  await page.getByTestId('dest-list-row-den-tv').click();
  await page.evaluate(listen);
  await page.getByRole('button', { name: /^Resume.* on Den TV/ }).click();
  await expect(page.getByTestId('screen-handle-state')).toHaveText('Playing');
  await page.waitForTimeout(6000);
  try {
    const said = await page.evaluate(() => window.__said);
    const title = CASES[0].title;
    expect(said.filter((words) => !words.startsWith(`Sending ${title} to Den TV. `))).toEqual([`Sent to Den TV. ${title}`, `▶ Playing on Den TV. ${title}`]);
    expect(said).toHaveLength(new Set(said).size);
  } finally { house.close(); }
});
