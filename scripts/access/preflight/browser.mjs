import { chromium } from 'playwright';

// These are anonymous negative probes. A 503 is a blocked check, never proof of isolation.
export async function probeBrowsers() {
  const browser = await chromium.launch({ args: ['--no-proxy-server', '--host-resolver-rules=MAP *.test 127.0.0.1'] });
  const outcomes = [];
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.route('**/*', route => /^http:\/\/(default|east|unknown)\.test:23114\//.test(route.request().url())
      ? route.continue() : route.abort());
    await page.setExtraHTTPHeaders({ 'X-Dayside-Device': 'fleet:den' });
    for (const host of ['default', 'east', 'unknown']) {
      const response = await page.goto('http://' + host + '.test:23114/api/v1/auth/context');
      outcomes.push({ host, operation: 'context', status: response.status() });
      for (const [operation, path, body] of [
        ['finance', 'finance'], ['shared-tv', 'screens/den/apps/party-games'],
        ['idle-piano', 'piano/display-config'], ['idle-refresh', 'piano/display-config'],
        ['visiting-child', 'fitness/activity', { seatId: 'unissued', eventId: 'guest' }],
        ['meal', 'nutribot/text', { text: 'apple' }],
      ]) {
        const status = await page.evaluate(async ({ path, body }) => {
          const result = await fetch('/api/v1/' + path, body && {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
          });
          return result.status;
        }, { path, body });
        outcomes.push({ host, operation, status });
      }
    }
    return outcomes;
  } finally {
    await browser.close();
  }
}
