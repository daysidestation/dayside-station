// Screenshots of every Reflex Ball harness scene at the garage kiosk's size.
//   node_modules/.bin/vite --config tests/manual-harnesses/reflex-ball-harness/vite.harness.config.mjs
//   node tests/manual-harnesses/shoot-reflex-ball.mjs      # SCENES=a,b  VIEWPORT=1376x774  OUT=<dir>
// Fails when a scene throws, or when text is clipped or leaves the stage.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const base = process.env.BASE_URL || 'http://127.0.0.1:5198';
const [width, height] = (process.env.VIEWPORT || '1376x774').split('x').map(Number);
const out = path.resolve(process.env.OUT || 'tests/manual-harnesses/out/reflex-ball');
const scenes = (process.env.SCENES || 'ready,ready-first,ready-fault,play-early,play-miss,play-cheer,play-late,over,over-best,over-week,over-guest').split(',');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
let failed = 0;
for (const scene of scenes) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', (error) => { failed += 1; console.error(`${scene}: ${error.message}`); });
  await page.goto(`${base}/?scene=${scene}`);
  await page.waitForSelector('body[data-harness-ready], body[data-harness-error]', { timeout: 60_000 });
  const problems = await page.evaluate(() => {
    const stage = document.querySelector('.reflex-ball__stage').getBoundingClientRect();
    const found = document.body.dataset.harnessError ? [document.body.dataset.harnessError] : [];
    for (const el of document.querySelectorAll('.reflex-ball__stage *')) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.left < stage.left - 1 || r.right > stage.right + 1 || r.top < stage.top - 1 || r.bottom > stage.bottom + 1)) found.push(`outside: ${el.className || el.tagName}`);
      if (getComputedStyle(el).overflow === 'hidden' && el.scrollHeight > el.clientHeight + 1) found.push(`clipped: ${el.className}`);
    }
    return found;
  });
  if (problems.length) { failed += 1; console.error(`${scene}:`, problems.slice(0, 6)); }
  await page.screenshot({ path: path.join(out, `${scene}.png`) });
  await page.close();
}
await browser.close();
console.log(`${scenes.length} scenes in ${out}, ${failed} with problems`);
process.exit(failed ? 1 : 0);
