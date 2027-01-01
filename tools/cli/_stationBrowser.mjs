/**
 * A page of the station in a browser of its own on this computer, for tests on real devices. It has a made-up camera and
 * a microphone that beeps. It keeps one profile, so the station does not meet a new screen at every run, and it opens
 * its own browser: it never joins one that is already running.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function createStationBrowser({ station, profile = join(homedir(), '.config/dayside/test-browser'), tokenFile = process.env.DSCLI_TOKEN_FILE, headed = false, load = () => import('playwright') }) {
  let context;
  const origin = new URL(station).origin;
  return {
    async open(path) {
      if (!context) {
        const { chromium } = await load();
        context = await chromium.launchPersistentContext(profile, { headless: !headed, viewport: { width: 1440, height: 900 },
          args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
        if (tokenFile) {
          const { protocol, hostname } = new URL(origin);
          if (protocol !== 'https:' && !LOOPBACK.has(hostname)) throw new Error('A sign-in is only sent over https');
          const token = readFileSync(tokenFile, 'utf8').trim();
          await context.addInitScript(([at, value]) => { if (location.origin === at) localStorage.setItem('ds_token', value); }, [origin, token]);
        }
      }
      const page = await context.newPage();
      await page.goto(new URL(path, origin).href);
      return page;
    },
    close: async () => { await context?.close(); context = null; },
  };
}
