import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const frontend = path.resolve(here, '../../../../../frontend');

export async function buildKiosk() {
  const { build } = await import('esbuild');
  const sass = await import('sass-embedded');
  const sheets = new Set();
  const built = await build({
    entryPoints: [path.join(here, 'kioskFixture.jsx')],
    bundle: true, write: false, platform: 'browser', format: 'iife',
    alias: { '@': path.join(frontend, 'src'), '@shared-contracts': path.resolve(frontend, '../shared/contracts') },
    // From a worktree, files under __app_modules/ resolve bare imports upward
    // to the ROOT node_modules, which has no react; frontend's tree does.
    nodePaths: [path.join(frontend, 'node_modules')],
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.hot': 'undefined', 'import.meta.env': '{"MODE":"test"}' },
    plugins: [{ name: 'vitals-test-boundaries', setup(b) {
      b.onResolve({ filter: /(?:useIdentity\.js|UnlockPrompt\.jsx)$/ }, () => ({ path: 'unused', namespace: 'mock' }));
      b.onLoad({ filter: /unused/, namespace: 'mock' }, () => ({ contents: 'export default null; export const useIdentity=()=>({});' }));
      b.onResolve({ filter: /FitnessContext\.jsx$/ }, () => ({ path: 'context', namespace: 'mock' }));
      b.onResolve({ filter: /lib\/api\.mjs$/ }, () => ({ path: 'api', namespace: 'mock' }));
      b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path: name }) => ({ contents: name === 'context'
        ? 'export const useFitnessContext=()=>window.fixture;'
        : 'export const DaysideAPI=()=>{};export const DaysideMediaPath=()=>"data:image/svg+xml,<svg xmlns=\\"http://www.w3.org/2000/svg\\"/>";' }));
      b.onLoad({ filter: /\.(scss|css)$/ }, ({ path: file }) => { sheets.add(file); return { contents: '' }; });
    } }],
  });
  const script = built.outputFiles[0].text;
  // Put Mantine defaults before the player overrides regardless of esbuild load order.
  const ordered = [...sheets].filter(p => !p.endsWith('FullscreenVitalsOverlay.scss'))
    .sort((a, b) => Number(b.endsWith('.css')) - Number(a.endsWith('.css')));
  ordered.push(path.join(here, 'overlays/FullscreenVitalsOverlay.scss'), path.join(here, 'FitnessPlayer.scss'));
  const css = (await Promise.all(ordered.map(async file =>
    file.endsWith('.css') ? readFile(file, 'utf8') : (await sass.compileAsync(file)).css))).join('\n');
  const { chromium } = await import('playwright');
  return { browser: await chromium.launch(), script, css };
}

export const kioskSizes = [1366, 1920].flatMap(width =>
  [1, 3, 5, 8].map(count => ({ width, height: width === 1366 ? 768 : 1080, count })));

export async function samplePage(browser, script, css, { width, height, count }, fullscreen = false) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, reducedMotion: 'reduce' });
  page.setDefaultTimeout(3000);
  page.on('pageerror', error => console.error(error));
  await page.setContent(`<style>*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif}${css}</style>
    <div id="player" class="fitness-player" style="position:relative;width:100vw;height:100vh">
      <div id="content" class="fitness-player-content" style="position:relative;width:100%;height:100%"></div>
    </div>`);
  await page.addScriptTag({ content: script });
  await page.evaluate(({ count, fullscreen }) => {
    window.startSession(count);
    window.showView(fullscreen);
  }, { count, fullscreen });
  await page.waitForSelector(fullscreen ? '.fullscreen-vitals-overlay' : '.device-wrapper');
  return page;
}
