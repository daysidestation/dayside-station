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
});
