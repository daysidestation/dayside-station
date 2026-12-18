import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import KeyAccidentalLayer, { headCentreY } from './KeyAccidentalLayer.jsx';

const BOXES = [{ system: 0, staff: 0, top: 100, left: 50, right: 500, lineSpacing: 10 }];
const note = (midi, x) => ({ midi, x, top: 110, bottom: 120, width: 13, staff: 0, system: 0 });

afterEach(() => cleanup());

describe('KeyAccidentalLayer', () => {
  it('draws one sharp per key-altered note and none for others (G major)', () => {
    const { container } = render(<KeyAccidentalLayer notes={[note(66, 100), note(67, 140), note(78, 180)]} staffBoxes={BOXES} keyFifths={1} />);
    expect(container.querySelectorAll('svg.piano-key-accidental')).toHaveLength(1);
    expect(container.querySelectorAll('[data-acc="sharp"]')).toHaveLength(2);
    expect(container.querySelector('[data-acc="flat"]')).toBeNull();
  });
  it('draws flats in a flat key, left of the notehead', () => {
    const { container } = render(<KeyAccidentalLayer notes={[note(70, 100)]} staffBoxes={BOXES} keyFifths={-1} />);
    expect(container.querySelectorAll('[data-acc="flat"]')).toHaveLength(1);
    const xs = [...container.querySelectorAll('line')].map((l) => Number(l.getAttribute('x1')));
    expect(Math.max(...xs)).toBeLessThan(100 - 13 / 2);
  });
  it('draws nothing for C major or a passage with no altered note', () => {
    expect(render(<KeyAccidentalLayer notes={[note(66, 100)]} staffBoxes={BOXES} keyFifths={0} />).container.firstChild).toBeNull();
    cleanup();
    expect(render(<KeyAccidentalLayer notes={[note(67, 100)]} staffBoxes={BOXES} keyFifths={1} />).container.firstChild).toBeNull();
  });
  // The glyph's horizontal reach, stroke caps included (strokeLinecap round adds half the stroke width at each end).
  const reach = (container) => {
    const lines = [...container.querySelectorAll('line')];
    const half = Number(lines[0].getAttribute('stroke-width')) / 2;
    const xs = lines.flatMap((l) => [Number(l.getAttribute('x1')), Number(l.getAttribute('x2'))]);
    return { left: Math.min(...xs) - half, right: Math.max(...xs) + half };
  };
  it('the sharp sits just left of its own head: clear of the head (and a down stem on its left edge), no further left than its width', () => {
    const { container } = render(<KeyAccidentalLayer notes={[note(66, 100)]} staffBoxes={BOXES} keyFifths={1} />);
    const { left, right } = reach(container);
    const headLeft = 100 - 13 / 2;
    // A gap of about a quarter space between the glyph and the head.
    expect(right).toBeLessThanOrEqual(headLeft - 2);
    expect(right).toBeGreaterThanOrEqual(headLeft - 4);
    // Its own width (about 1.5 spaces at twice the line spacing) and no more: a neighbour a little over two spaces back is not reached.
    expect(right - left).toBeGreaterThan(13);
    expect(left).toBeGreaterThan(headLeft - 4 - 18);
  });
  // The sharp's vertical centre: its two diagonal bars sit symmetrically about it (wetGlyphs `accidental`).
  const glyphY = (container) => {
    const bars = [...container.querySelectorAll('line')].filter((l) => l.getAttribute('y1') !== l.getAttribute('y2'));
    const diag = bars.filter((l) => Number(l.getAttribute('x1')) !== Number(l.getAttribute('x2')));
    const ys = diag.flatMap((l) => [Number(l.getAttribute('y1')), Number(l.getAttribute('y2'))]);
    return ys.reduce((a, b) => a + b, 0) / ys.length;
  };
  // A down-stem note whose box is the whole engraved note: head 110-120 at the top, stem down to 145.
  const rect = (top, bottom) => ({ top, bottom, height: bottom - top, left: 0, right: 10, width: 10 });
  const downStem = (el) => ({ midi: 66, x: 100, top: 110, bottom: 145, width: 13, staff: 0, system: 0, el });
  it('a down-stem note: the sharp is centred on the notehead, not on the note\'s box with its stem', () => {
    // The engraved note's element in screen pixels (twice the layout's scale): the head is its top 20 of 70.
    const el = { getBoundingClientRect: () => rect(500, 570), querySelector: (sel) => (sel === '.vf-notehead' ? { getBoundingClientRect: () => rect(500, 520) } : null) };
    const { container } = render(<KeyAccidentalLayer notes={[downStem(el)]} staffBoxes={BOXES} keyFifths={1} />);
    // The diagonals' mean sits 0.06 of the glyph's size (20) below its anchor.
    expect(glyphY(container)).toBeCloseTo(115 + 0.06 * 20, 5);
    expect(headCentreY(downStem(el), 10)).toBeCloseTo(115, 5);
  });
  it('with no engraved element, a tall box puts the head at the end its stem leaves', () => {
    // Staff top line at 100, middle line 120. A head high above it (80-90) with its stem down to 115: the head is the top.
    expect(headCentreY({ x: 100, top: 80, bottom: 115 }, 10, BOXES[0])).toBe(85);
    // A head low under it (150-160) with its stem up to 125: the head is the bottom.
    expect(headCentreY({ x: 100, top: 125, bottom: 160 }, 10, BOXES[0])).toBe(155);
    // A box the size of a head is its own centre.
    expect(headCentreY(note(66, 100), 10, BOXES[0])).toBe(115);
  });
  it('never reaches the notehead before it: shrinks to fit a tight gap', () => {
    // The previous head spans 67.5-80.5; the F sharp's head starts at 93.5 (13 px, less than the full glyph's 16.6).
    const { container } = render(<KeyAccidentalLayer notes={[note(67, 74), note(66, 100)]} staffBoxes={BOXES} keyFifths={1} />);
    const { left, right } = reach(container);
    expect(right - left).toBeLessThan(16);
    expect(left).toBeGreaterThan(80.5);
    expect(right).toBeLessThan(93.5);
  });
});
