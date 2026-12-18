import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import KeyAccidentalLayer from './KeyAccidentalLayer.jsx';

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
});
