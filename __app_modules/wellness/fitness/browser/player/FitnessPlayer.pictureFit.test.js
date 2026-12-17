/**
 * The screen's picture fit (fit / zoom / fill, `<html data-playback-fit>`) works
 * through `object-fit`, which only changes anything when the video's box is the
 * player's box. The fitness stylesheet once sized the garage's video to its own
 * picture (`width/height: auto !important` under max 100%), so the box always
 * had the picture's shape: the phone's Zoom and Fill were applied (cover, fill)
 * and nothing on the screen moved. jsdom does not lay out, so this reads the
 * compiled stylesheets; the layout itself was measured in Firefox (report).
 */
import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import * as sass from 'sass';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../../..');

function rules(file) {
  const css = sass.compile(file, { loadPaths: [root, join(root, 'frontend/src')] }).css;
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) out.push({ selectors: m[1].split(',').map((s) => s.trim()), body: m[2] });
  return out;
}

const targetsTheFitnessVideo = (sel) => /\.fitness-video\b/.test(sel) && /(^|\s|\.)(video|dash-video|video-element)\b/.test(sel.replace(/\.fitness-video\b/, ''));

describe('FitnessPlayer.scss: the picture fit reaches the garage', () => {
  const fitness = rules(join(here, 'FitnessPlayer.scss'));

  it('never sizes the video element to its own picture (the box must be the player\'s)', () => {
    const offenders = fitness
      .filter((r) => r.selectors.some(targetsTheFitnessVideo))
      .filter((r) => /(^|;|\s)(width|height)\s*:\s*auto\b/.test(r.body))
      .map((r) => r.selectors.join(', '));
    expect(offenders).toEqual([]);
  });

  // The fit is the screen's (playbackFit.scss: specificity 0,2,1). A fitness rule
  // that names the video element with its own object-fit outranks it: on the
  // rendered garage page `.fitness-player .fitness-player-content .player
  // .video-element { object-fit: contain }` (0,4,0) kept Zoom and Fill at contain
  // after the box was fixed.
  it('never sets its own object-fit on the player video (the screen\'s fit owns it)', () => {
    const playerVideo = (sel) => /(^|\s)(video|dash-video)$|\.video-element$/.test(sel.trim());
    const offenders = fitness
      .filter((r) => r.selectors.some(playerVideo))
      .filter((r) => /(^|;|\s)object-fit\s*:/.test(r.body))
      .map((r) => r.selectors.join(', '));
    expect(offenders).toEqual([]);
  });

  // The garage anchors its picture to the top (`object-position: top` on the
  // .video-element rule, 0,4,0). Under Zoom that cropped only the bottom of the
  // picture; the ruling is an even crop, top and bottom. The zoom rule must name
  // the same element and outrank the top anchor (same selector + the html fit).
  it('crops a zoomed picture evenly from top and bottom (object-position center)', () => {
    const anchor = fitness.find((r) => r.selectors.includes('.fitness-player .fitness-player-content .player .video-element')
      && /object-position:\s*top/.test(r.body));
    expect(anchor, 'the top anchor this overrides').toBeTruthy();
    const zoomCenter = fitness.find((r) => r.selectors.some((s) => s.includes('[data-playback-fit=zoom]')
      && s.endsWith('.fitness-player .fitness-player-content .player .video-element'))
      && /object-position:\s*center/.test(r.body));
    expect(zoomCenter, 'html[data-playback-fit=zoom] .fitness-player … .video-element { object-position: center }').toBeTruthy();
  });
});

describe('playbackFit.scss: a DASH picture takes the fit too', () => {
  const fit = rules(join(root, '__capabilities/playback/browser/player/styles/playbackFit.scss'));
  // dash-video draws its <video> in a shadow root, out of reach of `dash-video video`;
  // the element reads its fit from --media-object-fit (custom-media-element).
  it.each([['zoom', 'cover'], ['fill', 'fill']])('%s sets --media-object-fit: %s on dash-video', (mode, value) => {
    const hit = fit.find((r) => r.selectors.some((s) => s.includes(`[data-playback-fit=${mode}]`) && /dash-video$/.test(s))
      && new RegExp(`--media-object-fit:\\s*${value}`).test(r.body));
    expect(hit, `html[data-playback-fit=${mode}] dash-video { --media-object-fit: ${value} }`).toBeTruthy();
  });
});
