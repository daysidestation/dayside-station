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
import { lessonNotes } from '../../../_fixtures/starter-library/guidedPacks.mjs';

// This test starts its own disposable station. It never reads a configured base URL.
test('installed activities open in their readers after the content origin is disconnected', async ({ browser }, report) => {
  test.setTimeout(240_000);
  const root = await mkdtemp(join(await realpath(tmpdir()), 'station-offline-readers-'));
  const origin = join(root, 'origin');
  const cycles = [];
  try {
    await mkdir(origin, { mode: 0o700 });
    const catalog = await createOfflineLibrary(origin);
    const station = await createOfflineStation({ root, origin, trustRoot: catalog.trustRoot });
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
              const itemId = await exerciseReader(category, page);
              await opened.verifyCredits(category, page, itemId);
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
    const expected = ['artwork', 'books', 'fitness', 'movies', 'music', 'piano', 'school', 'sheet-music', 'tv'];
    expect(cycles).toEqual([expected, expected]);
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

async function exerciseReader(category, page) {
  if (['movies', 'tv', 'music'].includes(category)) {
    const element = page.locator(category === 'music' ? 'audio' : 'video').first();
    await element.waitFor({ state: 'attached' });
    await element.evaluate(async media => { media.muted = true; await media.play(); });
    await expect.poll(() => element.evaluate(media => media.currentTime)).toBeGreaterThan(0);
    const url = new URL(await element.evaluate(media => media.currentSrc));
    expect(url.origin).toBe(new URL(page.url()).origin);
    expect(url.pathname).toMatch(/^\/api\/v1\/starter-library\/assets\//);
    // Credits stay out of the picture until playback pauses.
    await element.evaluate(media => media.pause());
    return;
  }
  if (category === 'fitness') {
    await page.getByRole('button', { name: /Synthetic easy ride/i }).click();
    await expect(page.getByRole('timer')).toHaveAttribute('data-remaining', '120');
    for (const [seconds, label] of [[120, 'Fixture effort'], [300, 'Fixture cooldown'], [120, '3 of 3 intervals done.']]) {
      await page.clock.fastForward(seconds * 1000);
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }
    return;
  }
  if (category === 'piano') {
    await expect(page.getByRole('heading', { name: 'Touch middle C' })).toBeVisible();
    for (const [index, unit] of lessonNotes.entries()) {
      for (const note of unit) await page.locator('button[data-pitch="' + note + '"]').click();
      await page.getByText('That’s it. You played every note in order.').waitFor();
      await page.getByRole('button', { name: index + 1 === lessonNotes.length ? 'Finish' : 'Next' }).click();
    }
    await expect(page.getByText('You played your first scale')).toBeVisible();
    return;
  }
  if (category === 'school') {
    await expect(page.getByText(/Place five counters/)).toBeVisible();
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
    await show('Green and cream stripes.');
    await page.getByRole('button', { name: 'Next page' }).click();
    await show('Purple and cream stripes.');
    const previous = page.getByRole('button', { name: 'Previous page' });
    await expect(previous).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await show('Green and cream stripes.');
    await expect(page.getByRole('button', { name: 'Next page' })).toBeFocused();
    return;
  }
  if (category === 'artwork') {
    const show = async title => {
      const image = page.locator('.artmode__layer--visible').getByRole('img', { name: title, exact: true });
      await expect(image).toBeVisible();
      await image.evaluate(node => node.decode());
    };
    await show('Blue bands');
    await page.locator('.artmode__stage').click({ position: { x: 20, y: 20 } });
    await page.keyboard.press('ArrowRight');
    await show('Amber bands');
    return 'starter:art/bands-1';
  }
  throw new Error('No native check for ' + category);
}
