import { expect, test } from '@playwright/test';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 850 } });

const sessionPath = '/api/v1/device/den/session/';
const item = { queueItemId: 'q1', contentId: 'plex:42', title: 'Den feature', format: 'dash_video', duration: 60 };
const options = [
  { name: 'sleep timer', trigger: 'sleep-timer-button', choice: 'sleep-option-30',
    path: 'sleep-timer', parameters: { minutes: 30 }, before: 'Sleep at end of this item', after: /^Sleep in / },
  { name: 'audio tracks', trigger: 'pf-audio', choice: 'pf-audio-fra',
    path: 'tracks', parameters: { audio: 'fra' }, before: 'Audio: English', after: 'Audio: French' },
  { name: 'subtitles', trigger: 'pf-subtitles', choice: 'pf-subtitle-off',
    path: 'tracks', parameters: { subtitle: 'off' }, before: 'Subtitles: English', after: 'Subtitles: Off' },
];

for (const { name, trigger, choice, path, parameters, before, after } of options) {
  test(`Media Peek dismisses ${name} without a command and updates only after selection`, async ({ page }) => {
    let socket;
    const commands = [];
    const controls = {
      sleepTimer: { mode: 'atEnd' },
      tracks: {
        contentId: item.contentId,
        audio: [{ id: 'eng', label: 'English' }, { id: 'fra', label: 'French' }],
        subtitles: [{ id: 'eng', label: 'English' }],
        selected: { audio: 'eng', subtitle: 'eng' },
      },
    };
    const publish = (position, sessionControls = controls) => socket.send(JSON.stringify({
      topic: 'device-state:den', deviceId: 'den', ts: new Date().toISOString(),
      snapshot: {
        sessionId: 'den', state: 'playing', position, duration: item.duration, currentItem: item,
        queue: { items: [item], currentIndex: 0 },
        meta: { playbackOwner: { ownerInstanceId: 'den', playbackRevision: 1 } },
        controls: sessionControls,
      },
    }));
    await page.addInitScript(() => localStorage.setItem('media-app.first-use-done', 'done'));
    await page.routeWebSocket('**/ws', connection => { socket = connection; });
    await page.route('**/api/**', async route => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (pathname.endsWith('/device/config')) {
        return route.fulfill({ json: { devices: { den: { name: 'Den TV', fleet: true } } } });
      }
      if (isShellRead(pathname)) return route.fulfill({ json: shellAnswer(pathname) });
      if (request.method() === 'POST' && pathname.startsWith(sessionPath)) {
        const { commandId, origin, ...value } = request.postDataJSON();
        commands.push({ command: pathname.slice(sessionPath.length), parameters: value });
        await route.fulfill({ json: { ok: true } });
        if (pathname === sessionPath + 'sleep-timer') {
          controls.sleepTimer = { mode: 'minutes', endsAt: new Date(Date.now() + value.minutes * 60000).toISOString() };
        } else if (pathname === sessionPath + 'tracks') {
          if ('audio' in value) controls.tracks.selected.audio = value.audio;
          if ('subtitle' in value) controls.tracks.selected.subtitle = value.subtitle === 'off' ? null : value.subtitle;
        }
        socket.send(JSON.stringify({ topic: 'device-ack:den', deviceId: 'den', commandId, ok: true }));
        publish(20);
        return;
      }
      return route.fulfill({ json: {} });
    });

    await page.goto('/library');
    await page.getByTestId('app-tab-devices').click();
    const device = page.getByTestId('fleet-peek-den');
    await expect(device).toBeVisible();
    await expect.poll(() => Boolean(socket)).toBe(true);
    publish(12);
    await device.click();
    await expect(page).toHaveURL(/\/library\/devices\/den/);
    const panel = page.getByTestId('peek-panel');
    const opener = panel.getByTestId(trigger);
    const menu = page.getByRole('menu');
    const peekUrl = page.url();
    // The sleep timer sits in the More menu; its choices open in place.
    const sleeps = path === 'sleep-timer';
    if (sleeps) {
      const more = panel.getByTestId('np-more');
      const entry = page.getByTestId(trigger);
      await more.press('Enter');
      await expect(entry).toHaveText(before);
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect(page).toHaveURL(peekUrl);
      await expect(more).toBeFocused();
      expect(commands).toEqual([]);

      await more.press('Enter');
      publish(16, null);
      await expect(entry).toBeDisabled();
      publish(18);
      await expect(entry).toBeEnabled();
      await entry.click();
      await page.getByTestId(choice).click();
      await expect.poll(() => commands).toEqual([{ command: path, parameters }]);
      if (!(await entry.isVisible())) await more.press('Enter');
      await expect(entry).toHaveText(after);
      return;
    }
    await expect(opener).toHaveText(before);

    await opener.press('Enter');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(page).toHaveURL(peekUrl);
    await expect(opener).toBeFocused();
    await expect(opener).toHaveText(before);
    expect(commands).toEqual([]);

    await opener.press('Enter');
    await menu.getByTestId(choice).click();
    await expect.poll(() => commands).toEqual([{ command: path, parameters }]);
    await expect(opener).toHaveText(after);
    const seek = panel.getByRole('slider', { name: 'Seek' });
    await expect.poll(async () => Number(await seek.getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(20);
    await expect(panel).toContainText(item.title);
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/library\/devices(\?|$)/);
  });
}

for (const largeText of [false, true]) {
  test(`the device page at 360px${largeText ? ' with large text' : ''} names the sleep timer's saved time whole`, async ({ page }) => {
    let socket;
    await page.setViewportSize({ width: 360, height: 780 });
    await page.addInitScript(() => localStorage.setItem('media-app.first-use-done', 'done'));
    await page.routeWebSocket('**/ws', connection => { socket = connection; });
    await page.route('**/api/**', route => {
      const { pathname } = new URL(route.request().url());
      if (pathname.endsWith('/device/config')) return route.fulfill({ json: { devices: { den: { name: 'Den TV', fleet: true } } } });
      return route.fulfill({ json: isShellRead(pathname) ? shellAnswer(pathname) : {} });
    });
    await page.goto('/library');
    if (largeText) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await page.getByTestId('app-tab-devices').click();
    await expect(page.getByTestId('fleet-peek-den')).toBeVisible();
    await expect.poll(() => Boolean(socket)).toBe(true);
    socket.send(JSON.stringify({
      topic: 'device-state:den', deviceId: 'den', ts: new Date().toISOString(),
      snapshot: {
        sessionId: 'den', state: 'paused', position: 5000, duration: 7200, currentItem: { ...item, duration: 7200 },
        queue: { items: [item], currentIndex: 0 },
        meta: { playbackOwner: { ownerInstanceId: 'den', playbackRevision: 1 } },
        controls: { sleepTimer: null, sleepResume: { position: 4222 } },
      },
    }));
    await page.getByTestId('fleet-peek-den').click();
    const button = page.getByTestId('sleep-continue-set');
    await expect(button).toHaveText('Continue from 1:10:22, where the timer was set');
    expect(await button.evaluate((element) => {
      const words = document.createRange();
      words.selectNodeContents(element);
      const box = words.getBoundingClientRect();
      const edge = element.getBoundingClientRect();
      return box.left >= edge.left && box.right <= edge.right && box.top >= edge.top && box.bottom <= edge.bottom && edge.right <= innerWidth;
    })).toBe(true);
  });
}
