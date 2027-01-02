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
  it('is nothing for art drawn in its own shape, and for art that fills a box of another shape', () => {
    expect(distortion(drawn(poster, 100, 150))).toEqual({ empty: 0, stretched: 0 });
    expect(distortion(drawn(wide, 90, 90))).toEqual({ empty: 0, stretched: 0 });
  });

  it('measures a stretch for a filled box', () => {
    const result = distortion(drawn(square, 150, 100, 'fill'));
    expect(result.empty).toBe(0);
    expect(result.stretched).toBeCloseTo(0.5, 5);
  });

  it('measures what a picture shown whole leaves empty, as a share of the box', () => {
    expect(distortion(drawn(wide, 90, 90, 'contain')).empty).toBeCloseTo(1 - 9 / 16, 5);
    expect(distortion(drawn(wide, 90, 90, 'scale-down')).empty).toBeCloseTo(1 - 9 / 16, 5);
    expect(distortion(drawn(poster, 100, 150, 'contain'))).toEqual({ empty: 0, stretched: 0 });
  });

  it('measures what an unscaled picture leaves of a larger box', () => {
    expect(distortion(drawn(square, 1000, 500, 'none')).empty).toBeCloseTo(0.5, 5);
    expect(distortion(drawn(square, 250, 500, 'none')).empty).toBe(0);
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

  it('passes pictures of any shape that fill equal boxes, whatever is declared', () => {
    const images = [drawn(square, 90, 90), drawn(wide, 90, 90), drawn(poster, 90, 90)];
    for (const mix of [null, 'uniform', 'mixed']) expect(judgeCollection({ mix, images })).toMatchObject({ ok: true, naturalShapes: 3, boxShapes: 1 });
  });

  it('fails a picture that leaves bands in its box, whatever is declared, and names it', () => {
    const images = [drawn(square, 90, 90, 'contain'), drawn(wide, 90, 90, 'contain')];
    for (const mix of [null, 'uniform', 'mixed']) {
      const verdict = judgeCollection({ mix, images });
      expect(codes(verdict)).toEqual(['box-not-filled']);
      expect(verdict.failures[0]).toMatchObject({ image: 1 });
      expect(verdict.failures[0].empty).toBeGreaterThan(ART_TOLERANCE);
    }
  });

  it('lets a band inside the tolerance pass', () => {
    const images = [drawn(poster, 100, 150, 'contain'), drawn({ naturalWidth: 400, naturalHeight: 630 }, 100, 150, 'contain')];
    expect(judgeCollection({ mix: null, images }).ok).toBe(true);
  });

  it('lets mixed excuse differing boxes, and nothing else', () => {
    const ownShapes = [drawn(poster, 100, 150), drawn(wide, 160, 90)];
    expect(judgeCollection({ mix: 'mixed', images: ownShapes }).ok).toBe(true);
    expect(codes(judgeCollection({ mix: 'mixed', images: [drawn(square, 90, 90, 'fill'), drawn(wide, 90, 90, 'fill')] }))).toEqual(['stretched']);
  });

  it('fails a stretch past the tolerance', () => {
    const images = [drawn(square, 90, 90, 'fill'), drawn(wide, 90, 90, 'fill')];
    const verdict = judgeCollection({ mix: null, images });
    expect(codes(verdict)).toEqual(['stretched']);
    expect(verdict.failures[0].stretched).toBeGreaterThan(ART_TOLERANCE);
  });

  it('fails a uniform container whose boxes differ', () => {
    const unequal = judgeCollection({ mix: 'uniform', images: [drawn(poster, 100, 150), drawn(wide, 160, 90)] });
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

describe('a picture the page shows whole', () => {
  const banded = { naturalWidth: 300, naturalHeight: 200, boxWidth: 100, boxHeight: 100, fit: 'contain' };

  it('may leave bands when it says so, and not otherwise', () => {
    expect(judgeCollection({ images: [banded, banded] }).ok).toBe(false);
    expect(judgeCollection({ images: [{ ...banded, whole: true }, { ...banded, whole: true }] }).ok).toBe(true);
  });
});
