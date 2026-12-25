import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { canPublishRelease } from '../../../../tools/scripts/starter-library/release-approval.mjs';
import { encodeCanonicalJson } from '../../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOfflineLibrary } from '../../../_fixtures/starter-library/offlineCatalog.mjs';
import { createOfflineStation } from '../../../_lib/starter-library/offlineOrigin.mjs';
import { verifyInstalledLibrary } from '../../../_lib/starter-library/installMatrix.mjs';
import { guardOfflineNetwork, openInstalledBrowser } from '../../../_lib/starter-library/browserStation.mjs';
import { realFilesFolder } from '../../../_fixtures/starter-library/realPacks.mjs';

// This test starts its own disposable station. It never reads a configured base URL.
// STARTER_LIBRARY_REAL_FILES rehearses the proposed packs with their real files, and
// STARTER_LIBRARY_EVIDENCE_DIRECTORY keeps a picture of each reader and of its credits.
const pictures = process.env.STARTER_LIBRARY_EVIDENCE_DIRECTORY || null;

test('installed activities open in their readers after the content origin is disconnected', async ({ browser }, report) => {
  test.setTimeout(realFilesFolder ? 900_000 : 240_000);
  const root = await mkdtemp(join(await realpath(tmpdir()), 'station-offline-readers-'));
  const origin = join(root, 'origin');
  const cycles = [];
  try {
    await mkdir(origin, { mode: 0o700 });
    const catalog = await createOfflineLibrary(origin, { realFiles: realFilesFolder });
    const { expected } = catalog;
    const station = await createOfflineStation({ root, origin, trustRoot: catalog.trustRoot, expected });
    await test.step('rejects and counts off-station WebSockets', async () => {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      try {
        const unexpected = [];
        await guardOfflineNetwork(context, 'http://127.0.0.1:1', unexpected);
        const page = await context.newPage();
        const addresses = ['ws://127.0.0.1:1/local', 'ws://offline-probe.invalid/', 'wss://offline-probe.invalid/'];
        await page.evaluate(urls => Promise.all(urls.map(url => new Promise(resolve => {
          const socket = new WebSocket(url);
          socket.addEventListener('close', () => resolve(), { once: true });
        }))), addresses);
        expect(unexpected.sort()).toEqual(['ws:', 'wss:']);
      } finally {
        await context.close();
      }
    });
    let distribution;
    let updateRelease;
    const exercise = async (environment, rows, release) => {
      if (release.manifestDigest !== catalog.release.manifestDigest) updateRelease = release;
      const seen = [];
      const opened = await openInstalledBrowser({ browser, root, environment, rows, release, distribution });
      distribution = opened.distribution;
      try {
        for (const { category } of rows) {
          await test.step(category, async () => {
            const page = await opened.pageFor(category);
            try {
              if (category === 'artwork') await opened.verifyCredits(category, page);
              const picture = async name => {
                if (pictures) await page.screenshot({ path: join(pictures, 'run-' + (cycles.length + 1) + '-' + category + '-' + name + '.png') });
              };
              const itemId = await exerciseReader(category, page, expected, picture);
              await picture('reader');
              await opened.verifyCredits(category, page, itemId);
              if (pictures) await page.locator('[data-asset-id]').first().scrollIntoViewIfNeeded();
              await picture('credits');
              seen.push(category);
            } catch (cause) {
              const summary = (await page.locator('body').innerText()).slice(0, 160);
              throw new Error(category + ' reader failed ' + JSON.stringify({ summary, errors: opened.errors }), { cause });
            } finally {
              await page.close();
            }
          });
        }
        expect(opened.unexpectedRequests).toEqual([]);
        expect(opened.errors).toEqual([]);
        cycles.push(seen.sort());
      } finally {
        await opened.close();
      }
    };
    const proof = await verifyInstalledLibrary(catalog, station, { exercise });
    const activities = ['artwork', 'books', 'fitness', 'movies', 'music', 'piano', 'school', 'sheet-music', 'tv'];
    expect(cycles).toEqual([activities, activities]);
    expect(proof.unexpectedNetworkRequests).toBe(0);
    expect(proof.withdrawnUrlStatus).toBe(404);
    expect(proof.withdrawnEpisode).toEqual({ play: 404, current: 404, oldPin: 404, nextEpisode: 200 });
    expect(proof.progressCounts).toEqual({ before: 1, after: 1 });
    // Only identifiers and observations from the synthetic station leave the test.
    const receipt = { ...proof, browser: { installed: cycles[0], afterUpdate: cycles[1], externalRequests: 0, pageErrors: 0 } };
    const { release, trustRoot } = catalog;
    expect(updateRelease?.manifestDigest).toBe(proof.updateManifestDigest);
    const policy = {
      origin: 'http://127.0.0.1/', currentReviewBundle: release.reviewBundle, trustRoot, evidence: receipt, updateRelease,
    };
    const permission = {
      decision: 'rehearse', origin: policy.origin, catalogVersion: release.catalog.catalogVersion,
      reviewSequence: release.catalog.reviewSequence, manifestDigest: release.manifestDigest,
      evidenceSha256: createHash('sha256').update(encodeCanonicalJson(receipt)).digest('hex'),
    };
    expect(canPublishRelease(release, permission, policy)).toBe(true);
    const publicOrigin = 'https://media.example.invalid/';
    expect(canPublishRelease(release, { ...permission, decision: 'publish', origin: publicOrigin },
      { ...policy, origin: publicOrigin })).toBe(false);
    await writeFile(report.outputPath('offline-browser.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function exerciseReader(category, page, expected, picture) {
  if (['movies', 'tv', 'music'].includes(category)) {
    const element = page.locator(category === 'music' ? 'audio' : 'video').first();
    await element.waitFor({ state: 'attached' });
    await element.evaluate(async media => { media.muted = true; await media.play(); });
    await expect.poll(() => element.evaluate(media => media.currentTime)).toBeGreaterThan(0);
    if (pictures) {
      // A third of the way in, past a black opening.
      await element.evaluate(media => new Promise(resolve => {
        media.addEventListener('seeked', resolve, { once: true });
        media.currentTime = media.duration / 3;
      }));
      await picture('playing');
    }
    const url = new URL(await element.evaluate(media => media.currentSrc));
    expect(url.origin).toBe(new URL(page.url()).origin);
    expect(url.pathname).toMatch(/^\/api\/v1\/starter-library\/assets\//);
    // Credits stay out of the picture until playback pauses.
    await element.evaluate(media => media.pause());
    // Closed credits take one line, and leave the rest of the picture clear.
    const credits = page.locator(category === 'music' ? '.audio-player-credits' : '.video-player-credits');
    await expect(credits).toBeVisible();
    expect((await credits.boundingBox()).height).toBeLessThan(60);
    return;
  }
  if (category === 'fitness') {
    await page.getByRole('button', { name: expected.workout.title }).click();
    await expect(page.getByRole('timer')).toHaveAttribute('data-remaining', '120');
    for (const [seconds, label] of [[120, expected.workout.stages[1]], [300, expected.workout.stages[2]], [120, '3 of 3 intervals done.']]) {
      await page.clock.fastForward(seconds * 1000);
      await expect(page.getByText(label, { exact: true })).toBeVisible();
      if (label.startsWith('3 of 3')) {
        const { width, height } = await page.getByTestId('fitness-instruction-run-exit').boundingBox();
        expect(width).toBeGreaterThan(height);
      }
      await picture('after-' + label.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    }
    return;
  }
  if (category === 'piano') {
    await expect(page.getByRole('heading', { name: expected.piano[0].title })).toBeVisible();
    for (const [index, { notes }] of expected.piano.entries()) {
      await picture('exercise-' + (index + 1));
      for (const note of notes) await page.locator('button[data-pitch="' + note + '"]').click();
      await page.getByText('That’s it. You played every note in order.').waitFor();
      await page.getByRole('button', { name: index + 1 === expected.piano.length ? 'Finish' : 'Next' }).click();
    }
    await expect(page.getByText('You played your first scale')).toBeVisible();
    return;
  }
  if (category === 'school') {
    await expect(page.getByText(expected.lessonText)).toBeVisible();
    await page.getByText('Credits', { exact: true }).click();
    const [link, body] = await page.locator('.school-learning-reader__body').evaluate(node =>
      [node.querySelector('[data-asset-id] a'), node].map(element => element && getComputedStyle(element).color));
    if (link) expect(link).toBe(body);
    await page.getByText('Credits', { exact: true }).click();
    return;
  }
  if (category === 'sheet-music') {
    await expect(page.getByLabel('Score credits')).toBeVisible();
    await expect(page.locator('svg').first()).toBeVisible();
    return;
  }
  if (category === 'books') {
    const show = async description => {
      const image = page.getByRole('img', { name: description, exact: true });
      await expect(image).toBeVisible();
      await image.evaluate(node => node.decode());
    };
    const { pages } = expected.book;
    await show(pages[0].description);
    await picture('page-1');
    // Turn to the last page, then come back to the second.
    for (const [index, { description }] of pages.entries()) {
      if (index === 0) continue;
      await page.getByRole('button', { name: 'Next page' }).click();
      await show(description);
      await picture('page-' + (index + 1));
    }
    for (const { description } of pages.slice(1, -1).reverse()) {
      await page.keyboard.press('ArrowLeft');
      await show(description);
    }
    const previous = page.getByRole('button', { name: 'Previous page' });
    await expect(previous).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await show(pages[0].description);
    await expect(page.getByRole('button', { name: 'Next page' })).toBeFocused();
    return;
  }
  if (category === 'artwork') {
    const show = async title => {
      const image = page.locator('.artmode__layer--visible').getByRole('img', { name: title, exact: true });
      await expect(image).toBeVisible();
      await image.evaluate(node => node.decode());
    };
    await show(expected.artworks[0].title);
    // The art and its name plate fade in.
    if (pictures) await page.waitForTimeout(4000);
    await picture('first');
    await page.locator('.artmode__stage').click({ position: { x: 20, y: 20 } });
    await page.keyboard.press('ArrowRight');
    await show(expected.artworks[1].title);
    if (pictures) await page.waitForTimeout(4000);
    return expected.artworks[1].id;
  }
  throw new Error('No native check for ' + category);
}
