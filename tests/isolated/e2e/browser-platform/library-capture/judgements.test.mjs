import { describe, expect, it } from 'vitest';
import {
  ART_TOLERANCE, LAYOUT_SHIFT_LIMIT, artMix, overflowGrew, distortion, judgeCollection, judgeOverflow, layoutShiftScore, sameShape, judgePhoneHeader, judgeRightEdges } from './judgements.mjs';

const poster = { naturalWidth: 400, naturalHeight: 600 };
const wide = { naturalWidth: 640, naturalHeight: 360 };
const square = { naturalWidth: 500, naturalHeight: 500 };
const drawn = (natural, boxWidth, boxHeight, fit = 'cover') => ({ ...natural, boxWidth, boxHeight, fit });
const codes = (verdict) => verdict.failures.map((failure) => failure.code);

describe('artMix', () => {
  it('reads only the two declared words', () => {
    expect(artMix('mixed')).toBe('mixed');
    expect(artMix('uniform')).toBe('uniform');
    expect(artMix(null)).toBe('undeclared');
    expect(artMix(undefined)).toBe('undeclared');
    expect(artMix('')).toBe('undeclared');
    expect(artMix('posters')).toBe('undeclared');
  });
});

describe('sameShape', () => {
  it('treats shapes within the tolerance as one', () => {
    expect(ART_TOLERANCE).toBe(0.08);
    expect(sameShape({ width: 100, height: 150 }, { width: 200, height: 300 })).toBe(true);
    expect(sameShape({ width: 100, height: 150 }, { width: 100, height: 158 })).toBe(true);
    expect(sameShape({ width: 100, height: 150 }, { width: 100, height: 100 })).toBe(false);
  });
});

describe('distortion', () => {
  it('is nothing for art drawn in its own shape', () => {
    expect(distortion(drawn(poster, 100, 150))).toEqual({ cropped: 0, stretched: 0 });
  });

  it('measures what a cover crop hides, as a share of the hidden dimension', () => {
    // A 16:9 picture covering a square box shows 9/16 of its width.
    expect(distortion(drawn(wide, 90, 90)).cropped).toBeCloseTo(1 - 9 / 16, 5);
    expect(distortion(drawn(wide, 90, 90)).stretched).toBe(0);
  });

  it('measures a stretch for a filled box', () => {
    const result = distortion(drawn(square, 150, 100, 'fill'));
    expect(result.cropped).toBe(0);
    expect(result.stretched).toBeCloseTo(0.5, 5);
  });

  it('counts a contained picture as neither cropped nor stretched', () => {
    expect(distortion(drawn(wide, 90, 90, 'contain'))).toEqual({ cropped: 0, stretched: 0 });
    expect(distortion(drawn(wide, 90, 90, 'scale-down'))).toEqual({ cropped: 0, stretched: 0 });
  });

  it('measures what an unscaled picture loses to a smaller box', () => {
    expect(distortion(drawn(square, 250, 500, 'none')).cropped).toBeCloseTo(0.5, 5);
  });
});

describe('judgeCollection', () => {
  it('passes one shape drawn in its own shape, declared or not', () => {
    const images = [drawn(poster, 100, 150), drawn(poster, 100, 150)];
    expect(judgeCollection({ mix: null, images })).toMatchObject({ ok: true, mix: 'undeclared', naturalShapes: 1, boxShapes: 1 });
    expect(judgeCollection({ mix: 'uniform', images }).ok).toBe(true);
  });

  it('fails boxes of different shapes when the container does not declare mixed', () => {
    const images = [drawn(poster, 100, 150), drawn(wide, 160, 90)];
    expect(codes(judgeCollection({ mix: null, images }))).toContain('boxes-differ-undeclared');
    expect(codes(judgeCollection({ mix: 'mixed', images }))).not.toContain('boxes-differ-undeclared');
  });

  it('fails a crop past the tolerance with no declared treatment, and names the image', () => {
    const images = [drawn(square, 90, 90), drawn(wide, 90, 90)];
    const verdict = judgeCollection({ mix: null, images });
    expect(codes(verdict)).toEqual(['distorted-undeclared']);
    expect(verdict.failures[0]).toMatchObject({ image: 1 });
    expect(verdict.failures[0].cropped).toBeGreaterThan(ART_TOLERANCE);
  });

  it('lets a crop inside the tolerance pass', () => {
    const images = [drawn(poster, 100, 150), drawn({ naturalWidth: 400, naturalHeight: 630 }, 100, 150)];
    expect(judgeCollection({ mix: null, images }).ok).toBe(true);
  });

  it('still judges every foreground picture in a container that declares mixed', () => {
    const images = [drawn(square, 90, 90), drawn(wide, 90, 90)];
    const verdict = judgeCollection({ mix: 'mixed', images });
    expect(codes(verdict)).toEqual(['distorted-undeclared']);
    expect(verdict.failures[0]).toMatchObject({ image: 1 });
    const stretched = judgeCollection({ mix: 'mixed', images: [drawn(square, 90, 90, 'fill'), drawn(wide, 90, 90, 'fill')] });
    expect(codes(stretched)).toEqual(['distorted-undeclared']);
  });

  it('lets mixed excuse differing natural shapes and differing boxes, and nothing else', () => {
    const letterboxed = [drawn(poster, 90, 90, 'contain'), drawn(wide, 90, 90, 'contain')];
    expect(judgeCollection({ mix: 'mixed', images: letterboxed }).ok).toBe(true);
    const ownShapes = [drawn(poster, 100, 150), drawn(wide, 160, 90)];
    expect(judgeCollection({ mix: 'mixed', images: ownShapes }).ok).toBe(true);
  });

  it('exempts only a picture marked as a backdrop, under any declaration', () => {
    const framed = [
      { ...drawn(wide, 90, 90), backdrop: true, partner: 1 }, drawn(wide, 90, 90, 'contain'),
      { ...drawn(poster, 90, 90), backdrop: true, partner: 3 }, drawn(poster, 90, 90, 'contain'),
    ];
    expect(judgeCollection({ mix: 'mixed', images: framed })).toMatchObject({ ok: true, judged: 2, backdrops: 2, naturalShapes: 2, boxShapes: 1 });
    // The marker excuses the backdrop itself, never the picture in front of it.
    const cropped = [{ ...drawn(wide, 90, 90), backdrop: true, partner: 1 }, drawn(wide, 90, 90), drawn(square, 90, 90)];
    expect(codes(judgeCollection({ mix: 'mixed', images: cropped }))).toEqual(['distorted-undeclared']);
    expect(judgeCollection({ mix: 'mixed', images: cropped }).failures[0]).toMatchObject({ image: 1 });
  });

  it('fails a backdrop with no picture in front of it in the same tile', () => {
    const images = [{ ...drawn(wide, 90, 90), backdrop: true, partner: null }, drawn(wide, 90, 90, 'contain'), drawn(wide, 90, 90, 'contain')];
    const verdict = judgeCollection({ mix: 'mixed', images });
    expect(codes(verdict)).toEqual(['backdrop-without-picture']);
    expect(verdict.failures[0]).toMatchObject({ image: 0 });
    // Even alone: a marker on nothing must not be a way to hide a picture.
    expect(codes(judgeCollection({ mix: null, images: [{ ...drawn(wide, 90, 90), backdrop: true }] }))).toEqual(['backdrop-without-picture']);
  });

  it('fails a stretch past the tolerance', () => {
    const images = [drawn(square, 90, 90, 'fill'), drawn(wide, 90, 90, 'fill')];
    const verdict = judgeCollection({ mix: null, images });
    expect(codes(verdict)).toEqual(['distorted-undeclared']);
    expect(verdict.failures[0].stretched).toBeGreaterThan(ART_TOLERANCE);
  });

  it('passes a uniform container with one box, a picture of another shape whole in it', () => {
    const images = [drawn(poster, 100, 150, 'contain'), drawn(wide, 100, 150, 'contain')];
    expect(judgeCollection({ mix: 'uniform', images })).toMatchObject({ ok: true, naturalShapes: 2, boxShapes: 1, failures: [] });
  });

  it('still fails a uniform container that crops that picture, and one whose boxes differ', () => {
    const cropped = judgeCollection({ mix: 'uniform', images: [drawn(poster, 100, 150, 'cover'), drawn(wide, 100, 150, 'cover')] });
    expect(codes(cropped)).toEqual(['distorted-undeclared']);
    expect(cropped.failures[0]).toMatchObject({ image: 1 });
    const unequal = judgeCollection({ mix: 'uniform', images: [drawn(poster, 100, 150, 'contain'), drawn(wide, 160, 90, 'contain')] });
    expect(codes(unequal)).toEqual(['boxes-differ-undeclared']);
  });

  it('fails a picture that did not load: a broken cover is not an absent one', () => {
    const images = [drawn(poster, 100, 150), drawn(poster, 100, 150), { ...drawn({ naturalWidth: 0, naturalHeight: 0 }, 100, 150), src: '/broken.svg' }];
    const verdict = judgeCollection({ mix: null, images });
    expect(verdict).toMatchObject({ ok: false, judged: 2, unloaded: 1 });
    expect(codes(verdict)).toEqual(['picture-not-loaded']);
    expect(verdict.failures[0]).toMatchObject({ image: 2 });
    // Alone in its collection as well.
    expect(codes(judgeCollection({ mix: null, images: [images[2]] }))).toEqual(['picture-not-loaded']);
  });

  it('judges nothing with fewer than two loaded pictures', () => {
    expect(judgeCollection({ mix: null, images: [drawn(wide, 90, 90)] })).toMatchObject({ ok: true, judged: 1, failures: [] });
  });
});

describe('judgeOverflow', () => {
  const parent = { left: 0, right: 400 };

  it('passes when every child ends inside its parent', () => {
    expect(judgeOverflow({ parent, children: [{ name: 'search', left: 10, right: 300 }, { name: 'settings', left: 310, right: 400 }] }))
      .toEqual({ ok: true, failures: [] });
  });

  it('fails each child whose right edge passes the parent’s, with how far', () => {
    const verdict = judgeOverflow({ parent, children: [{ name: 'search', left: 10, right: 300 }, { name: 'settings', left: 380, right: 424 }] });
    expect(verdict.ok).toBe(false);
    expect(verdict.failures).toEqual([{ name: 'settings', by: 24 }]);
  });

  it('allows half a pixel of rounding', () => {
    expect(judgeOverflow({ parent, children: [{ name: 'settings', left: 380, right: 400.4 }] }).ok).toBe(true);
    expect(judgeOverflow({ parent, children: [{ name: 'settings', left: 380, right: 400.6 }] }).ok).toBe(false);
  });

  it('cannot pass with no top bar measured', () => {
    expect(judgeOverflow({ parent: null, children: [] })).toEqual({ ok: false, failures: [{ name: '(top bar not found)', by: null }] });
  });
});

describe('judgeRightEdges', () => {
  const button = (over = {}) => ({ name: 'play', right: 344, within: 'tile', limit: 344, ...over });

  it('passes what ends inside its box, a rounded pixel included', () => {
    expect(judgeRightEdges([button(), button({ right: 345 })])).toEqual({ ok: true, measured: 2, failures: [] });
  });

  it('fails what reaches past it, and says by how much', () => {
    expect(judgeRightEdges([button({ right: 470.5 })])).toEqual({ ok: false, measured: 1, failures: [{ name: 'play', within: 'tile', by: 126.5 }] });
  });

  it('fails a page where nothing was measured', () => {
    expect(judgeRightEdges([]).ok).toBe(false);
  });
});

describe('judgePhoneHeader', () => {
  const bar = (over = {}) => ({ height: 57, children: [
    { name: 'brand', left: 16, top: 6, right: 159, bottom: 50 },
    { name: 'where', left: 163, top: 6, right: 308, bottom: 50 },
    { name: 'gear', left: 312, top: 6, right: 356, bottom: 50 },
  ], ...over });
  const codes = (header) => judgePhoneHeader(header).failures.map((failure) => failure.code);

  it('passes one row of 57 px', () => {
    expect(judgePhoneHeader(bar())).toEqual({ ok: true, height: 57, failures: [] });
  });

  it('fails a row taller than 57 px', () => {
    expect(codes(bar({ height: 58 }))).toEqual(['too-tall']);
  });

  it('fails a control on a row of its own, whatever the height says', () => {
    const [brand, where, gear] = bar().children;
    expect(judgePhoneHeader(bar({ children: [brand, where, { ...gear, top: 52, bottom: 96 }] })).failures).toEqual([{ code: 'second-row', name: 'gear' }]);
  });

  it('fails a header that is not there, or has lost a control', () => {
    expect(codes(null)).toEqual(['no-header']);
    expect(codes(bar({ children: bar().children.slice(0, 2) }))).toEqual(['controls-missing']);
  });
});

describe('layoutShiftScore', () => {
  it('is zero with no shifts', () => {
    expect(layoutShiftScore([])).toEqual({ score: 0, total: 0, shifts: 0 });
  });

  it('is the worst burst: shifts under a second apart, in a window of at most five seconds', () => {
    const entries = [
      { time: 100, value: 0.05 }, { time: 600, value: 0.07 },
      { time: 4000, value: 0.02 },
    ];
    const result = layoutShiftScore(entries);
    expect(result.score).toBeCloseTo(0.12, 5);
    expect(result.total).toBeCloseTo(0.14, 5);
    expect(result.shifts).toBe(3);
  });

  it('starts a new burst once a window is five seconds old', () => {
    const entries = Array.from({ length: 8 }, (_, index) => ({ time: index * 900, value: 0.01 }));
    // 0…4500 ms is one window (six shifts); 5400 ms starts the next.
    expect(layoutShiftScore(entries).score).toBeCloseTo(0.06, 5);
  });

  it('leaves out shifts that follow the person’s own input', () => {
    expect(layoutShiftScore([{ time: 100, value: 0.3, hadRecentInput: true }, { time: 200, value: 0.01 }]).score).toBeCloseTo(0.01, 5);
  });

  it('judges against 0.1', () => {
    expect(LAYOUT_SHIFT_LIMIT).toBe(0.1);
  });
});

describe('overflowGrew', () => {
  const past = (name, by, parent = 'media-dock') => ({ parent, name, by });
  it('is the growth of the named child past the named parent', () => {
    expect(overflowGrew([], [past('menu', 600)], 'menu', 'media-dock')).toBe(600);
  });
  it('still shows growth when the bar already overflowed before the push', () => {
    const before = [past('search', 80, 'controls'), past('menu', 12)];
    expect(overflowGrew(before, [past('search', 80, 'controls'), past('menu', 630)], 'menu', 'media-dock')).toBe(618);
  });
  it('is zero when the push changed nothing for that child', () => {
    expect(overflowGrew([past('menu', 12)], [past('menu', 12)], 'menu', 'media-dock')).toBe(0);
    expect(overflowGrew([past('search', 80)], [past('search', 80)], 'menu', 'media-dock')).toBe(0);
    expect(overflowGrew([], [past('menu', 600, 'elsewhere')], 'menu', 'media-dock')).toBe(0);
  });
});
