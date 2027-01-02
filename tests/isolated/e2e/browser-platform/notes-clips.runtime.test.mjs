import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { compile } from 'sass';
import { resolve, basename } from 'node:path';
import { openHeld } from './loadingProbe.fixture.mjs';

// Exercise the actual share controls and lazy parser with no mobile bridge.
let files;
test.beforeAll(async () => {
  const src = resolve('frontend/src');
  const bundle = await build({
    write: false, bundle: true, splitting: true, format: 'esm', outdir: 'out', jsx: 'automatic',
    nodePaths: [resolve('frontend/node_modules')], alias: { '@': src, '#frontend': src, '@shared-contracts': resolve('shared/contracts') },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    external: ['/fonts/*'], loader: { '.svg': 'dataurl', '.woff2': 'dataurl' },
    plugins: [{ name: 'styles', setup(builder) {
      builder.onLoad({ filter: /\.scss$/ }, ({ path }) => ({
        loader: 'css', contents: compile(path, { logger: { warn() {} }, loadPaths: [src] }).css,
      }));
    } }],
    stdin: { resolveDir: resolve('__app_modules/personal/notes/browser'), loader: 'jsx', contents: `
      import '@mantine/core/styles.css';
      import { MantineProvider } from '@mantine/core';
      import { createRoot } from 'react-dom/client';
      import { setSessionUser } from '@/lib/auth.js';
      import { getRecentEvents } from '@/lib/logging/Logger.js';
      import ArticleClip from './ArticleClip.jsx';
      const root = createRoot(document.getElementById('root'));
      window.switchOwner = sub => setSessionUser({ sub }, 'fixture', 'browser', true);
      window.events = () => getRecentEvents().filter(e => e.event === 'ui.loading.complete').map(e => e.data);
      window.show = id => root.render(<MantineProvider>
        <ArticleClip url={'https://example.invalid/' + id} readPage={async () => null} />
      </MantineProvider>);
      switchOwner('first');
      show('one');
    ` },
  });
  files = new Map(bundle.outputFiles.map(file => [basename(file.path), file.text]));
});

for (const width of [360, 1440]) {
  test(`Clip preview recovers from a failed parser and isolates replacements at ${width}`, async ({ page }) => {
    const parser = Promise.withResolvers(), notebooks = Promise.withResolvers(), next = Promise.withResolvers();
    let scripts = 0, reads = 0;
    await page.route('**/clip/*', async route => {
      const name = basename(route.request().url());
      if (name === 'test') return route.fulfill({ contentType: 'text/html', body:
        '<!doctype html><link rel="stylesheet" href="stdin.css"><div id="root"></div><script type="module" src="stdin.js"></script>' });
      if (name.startsWith('readArticle-') && !scripts++) {
        await parser.promise;
        return route.fulfill({ status: 500 });
      }
      return route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript', body: files.get(name) });
    });
    const probe = await openHeld(page, { name: 'clip', width, url: '/clip/test', answer: ({ pathname }) => {
      if (pathname.endsWith('/notebooks')) return reads >= 2 ? { notebooks: [] } : notebooks.promise;
      if (pathname.endsWith('/page')) return ++reads < 3 ? { html: '<p>Article text.</p>' } : next.promise;
    } });
    const preview = page.locator('.article-clip__page');
    await expect(preview.locator('.ds-slot--loading')).toBeVisible();
    await expect(preview).not.toHaveAttribute('tabindex', '0');
    await expect(page.locator('.article-clip__notebook .ds-slot--loading')).toBeVisible();
    const anchors = ['.article-clip__title', '.article-clip__notebook input', '.article-clip__page', '[aria-label="Comment"]', '.article-clip > :last-child button'];
    await probe.settle();
    const before = await probe.places(anchors);
    await page.getByLabel('Comment').fill('Personal');
    notebooks.resolve({ notebooks: [{ id: 'book', title: 'First owner' }] });
    parser.resolve();
    await expect(preview.getByRole('alert')).toBeVisible();
    probe.expectStill(before, await probe.places(anchors));
    await preview.getByText('Retry').click();
    await expect(preview).toHaveAttribute('aria-label', 'Bookmark');
    await expect(page.getByLabel('Comment')).toHaveValue('Personal');
    await probe.settle();
    probe.expectStill(before, await probe.places(anchors));
    await probe.expectNoShift();
    const events = await page.evaluate(() => window.events());
    expect(events.filter(e => e.regionId === 'parser').map(e => e.outcome)).toEqual(['failed', 'loaded']);
    expect(events.some(e => e.regionId === 'options' && e.outcome === 'loaded')).toBeTruthy();
    await page.evaluate(() => window.switchOwner('second'));
    await expect(page.getByRole('alert')).toContainText('Sign-in changed');
    await page.evaluate(() => window.show('two'));
    await expect(preview.locator('.ds-slot--loading')).toBeVisible();
    await expect(page.getByLabel('Comment')).toHaveValue('');
    next.resolve({ html: '' });
    await expect(preview).toHaveAttribute('aria-label', 'Bookmark');
  });
}

for (const width of [360, 1440]) {
  for (const fails of [1, 2]) {
    test(`Production share keeps edits with ${fails} rejected parser requests at ${width}`, async ({ page }) => {
      const release = Promise.withResolvers();
      const attempts = new Set();
      let documents = 0;
      page.on('request', request => { if (request.resourceType() === 'document') documents++; });
      await page.route('**/assets/readArticle-*.js*', async route => {
        attempts.add(route.request().url());
        await release.promise;
        if (attempts.size <= fails) return route.fulfill({ status: 500 });
        return route.continue();
      });
      const probe = await openHeld(page, { name: 'share', width,
        url: '/share#url=https%3A%2F%2Fexample.invalid%2Fstory&to=note',
        answer: ({ pathname }) => {
          if (pathname.endsWith('/notebooks')) return { notebooks: [] };
          if (pathname.endsWith('/page')) return { html: '<article><h1>Example</h1>' +
            '<p>The article reader renders this paragraph and keeps the comment while the preview is prepared.</p>'.repeat(6) + '</article>' };
        },
      });
      const preview = page.locator('.article-clip__page');
      await expect(preview.locator('.ds-slot--loading')).toBeVisible();
      const title = page.getByRole('textbox', { name: 'Title', exact: true });
      const comment = page.getByLabel('Comment');
      await title.fill('Edited title');
      await comment.fill('Keep my comment');
      await probe.settle();
      const anchors = ['.article-clip__title', '.article-clip__page', '[aria-label="Comment"]', '.article-clip > :last-child button'];
      const before = await probe.places(anchors);
      await page.evaluate(() => { window.shifts = []; });
      release.resolve();
      await preview.getByText('Retry').click({ timeout: 4500 });
      if (fails === 2) {
        await expect(preview.getByRole('alert')).toContainText('article');
        await expect(preview.getByText('Retry')).toHaveCount(0);
        await preview.getByText('Use bookmark').click();
      }
      await expect(preview).toHaveAttribute('aria-label', fails === 2 ? 'Bookmark' : 'Article');
      if (fails === 1) await expect(preview).toContainText('The article reader renders');
      await expect(title).toHaveValue('Edited title');
      await expect(comment).toHaveValue('Keep my comment');
      await expect(page.locator('.article-clip > :last-child button')).toBeEnabled();
      expect(documents).toBe(1);
      expect(attempts.size).toBe(2);
      await probe.settle();
      probe.expectStill(before, await probe.places(anchors));
      await probe.expectNoShift();
    });
  }
}

for (const unrelated of [false, true]) {
  test(`Production share distinguishes ${unrelated ? 'concurrent unrelated' : 'late retired'} preload errors`, async ({ page }) => {
    const gate = Promise.withResolvers(), started = Promise.withResolvers();
    let documents = 0;
    page.on('request', request => { if (request.resourceType() === 'document') documents++; });
    await page.route('**/assets/readArticle-*.js*', async route => {
      started.resolve();
      await gate.promise;
      return route.fulfill({ status: 500 }).catch(() => {});
    });
    await openHeld(page, { name: 'share-reload', width: 360,
      url: '/share#url=https%3A%2F%2Fexample.invalid%2Fstory&to=note',
      answer: ({ pathname }) => {
        if (pathname.endsWith('/notebooks')) return { notebooks: [] };
        if (pathname.endsWith('/page')) return { html: '<article>Story</article>' };
      },
    });
    await started.promise;
    if (unrelated) {
      await page.evaluate(() => window.dispatchEvent(Object.assign(new Event('vite:preloadError', { cancelable: true }), {
        payload: new Error('Failed to fetch dynamically imported module: /assets/other.js'),
      })));
      await expect.poll(() => documents).toBe(2);
      gate.resolve();
    } else {
      const journal = page.getByRole('tab', { name: 'Journal' });
      await journal.click();
      await expect(page.locator('.article-clip')).toHaveCount(0);
      await page.evaluate(() => window.addEventListener('vite:preloadError', () => { window.parserFailed = true; }));
      gate.resolve();
      await expect.poll(() => page.evaluate(() => window.parserFailed)).toBe(true);
      await page.waitForTimeout(700);
      await expect(journal).toHaveAttribute('aria-selected', 'true');
      expect(documents).toBe(1);
    }
  });
}

for (const width of [360, 1440]) {
  for (const saving of [false, true]) {
    test(`Share replacement retires ${saving ? 'a delayed final POST' : 'a proposal across tabs'} at ${width}`, async ({ page }) => {
      let reads = 0, posts = 0;
      const gate = Promise.withResolvers();
      await openHeld(page, {
        name: 'share-session', width, url: '/share#url=https%3A%2F%2Fexample.invalid%2Fprivate&to=note',
        saved: { ds_token: 'fixture.' + btoa(JSON.stringify({ sub: 'first' })) + '.fixture' },
        answer: ({ pathname }) => {
          if (pathname.endsWith('/auth/context')) return { needsSetup: false, user: { sub: 'first' }, householdId: 'test' };
          if (pathname.endsWith('/notebooks')) return { notebooks: [], notebook: { id: 'one' } };
          if (pathname.endsWith('/page')) { reads++; return { html: '' }; }
          if (pathname.endsWith('/notes')) { posts++; return gate.promise; }
        },
      });
      const note = page.getByRole('tab', { name: 'Note', exact: true });
      const journal = page.getByRole('tab', { name: 'Journal' });
      await expect(page.locator('.article-clip__page')).toHaveAttribute('aria-label', 'Bookmark');
      await journal.click();
      await note.click();
      await expect(page.locator('.article-clip__page')).toHaveAttribute('aria-label', 'Bookmark');
      await page.locator('.article-clip__title').fill('Private title');
      if (saving) {
        await page.locator('.article-clip > :last-child button').click();
        await expect.poll(() => posts).toBe(1);
      } else await journal.click();
      const before = reads;
      await page.evaluate(() => {
        localStorage.setItem('ds_token', 'fixture.' + btoa(JSON.stringify({ sub: 'second' })) + '.fixture');
        window.dispatchEvent(new StorageEvent('storage', { key: 'ds_token', storageArea: localStorage }));
      });
      gate.resolve({ id: 'old' });
      await expect(page.getByRole('alert')).toContainText('Sign-in changed');
      await expect(page.locator('.article-clip,.share-page [role=tab]')).toHaveCount(0);
      await expect(page).toHaveURL(/\/share$/);
      await page.waitForTimeout(250);
      await expect(page.getByText('Private title')).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Open note' })).toHaveCount(0);
      expect(reads).toBe(before);
    });
  }
}
