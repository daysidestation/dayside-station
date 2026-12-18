import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';

const log = vi.hoisted(() => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => ({ child: () => log }) }));

import FingeringLayer, { fingeringMarks, inkReach, fingerHalfWidth, measureEngraved, rowStrips, fingeringHeadroom } from './FingeringLayer.jsx';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

// Measure 11: ten single right-hand notes on steps 0..9, one left-hand note on the first.
const rhStep = (k) => ({
  onsetQuarter: 44 + k * 0.5,
  measure: 11,
  notes: [
    { midi: 67 + (k % 5), staff: 0, x: 100 + k * 30, top: 80 + k, bottom: 90 + k, width: 10 },
    ...(k === 0 ? [{ midi: 43, staff: 1, x: 100, top: 200, bottom: 210, width: 10 }] : []),
  ],
});
const STEPS = [
  { onsetQuarter: 40, measure: 10, notes: [{ midi: 60, staff: 0, x: 50, top: 80, bottom: 90, width: 10 }] },
  ...Array.from({ length: 10 }, (_, k) => rhStep(k)),
];
const TEN = [3, 4, 1, 2, 3, 4, 3, 4, 5, 4];

const numbers = (container) => [...container.querySelectorAll('text.piano-fingering__number')];

describe('FingeringLayer', () => {
  it('draws one number per right-hand note, at the note\'s x and above its top', () => {
    const { container } = render(<FingeringLayer steps={STEPS} fingerings={{ 11: { rh: TEN } }} />);
    const marks = numbers(container);
    expect(marks.map((t) => Number(t.textContent))).toEqual(TEN);
    marks.forEach((t, k) => {
      expect(Number(t.getAttribute('x'))).toBe(100 + k * 30);
      expect(Number(t.getAttribute('y'))).toBeLessThan(80 + k);
    });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('dims the numbers over bars before dimBefore (a drill\'s lead-in) and no others', () => {
    const { container } = render(<FingeringLayer steps={STEPS} fingerings={{ 11: { rh: TEN } }} dimBefore={12} />);
    expect(numbers(container).every((t) => t.classList.contains('is-lead-in'))).toBe(true);
    const { container: other } = render(<FingeringLayer steps={STEPS} fingerings={{ 11: { rh: TEN } }} dimBefore={11} />);
    expect(numbers(other).some((t) => t.classList.contains('is-lead-in'))).toBe(false);
  });

  it('draws left-hand numbers below the note', () => {
    const { container } = render(<FingeringLayer steps={STEPS} fingerings={{ 11: { lh: [5] } }} />);
    const [mark] = numbers(container);
    expect(mark.textContent).toBe('5');
    expect(mark.classList.contains('is-lh')).toBe(true);
    expect(Number(mark.getAttribute('y'))).toBeGreaterThan(210);
  });

  it('a 9-long list draws nothing for that hand-measure and logs the mismatch once', () => {
    const fingerings = { 11: { rh: TEN.slice(0, 9), lh: [5] } };
    const { container, rerender } = render(<FingeringLayer steps={STEPS} fingerings={fingerings} />);
    rerender(<FingeringLayer steps={[...STEPS]} fingerings={fingerings} />);
    expect(numbers(container).map((t) => t.textContent)).toEqual(['5']); // the left hand still draws
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith('piano.score.fingering-mismatch', { measure: 11, hand: 'rh', notes: 10, fingers: 9 });
  });

  it('orders a chord low to high and leaves null fingers blank', () => {
    const steps = [{ onsetQuarter: 0, measure: 0, notes: [
      { midi: 72, staff: 0, x: 40, top: 60, bottom: 70, width: 10 },
      { midi: 64, staff: 0, x: 40, top: 60, bottom: 70, width: 10 },
      { midi: 67, staff: 0, x: 40, top: 60, bottom: 70, width: 10 },
    ] }];
    const marks = fingeringMarks(steps, { 0: { rh: [1, null, 5] } });
    expect(marks.map((m) => [m.midi, m.finger])).toEqual([[64, 1], [72, 5]]);
    // The top note's number sits highest.
    expect(marks.find((m) => m.midi === 72).y).toBeLessThan(marks.find((m) => m.midi === 64).y);
  });

  it('counts a repeated measure\'s notes once', () => {
    const once = rhStep(0);
    const again = { ...once, onsetQuarter: 400 };
    const marks = fingeringMarks([once, again], { 11: { rh: [2] } });
    expect(marks).toHaveLength(1);
  });

  it('sets a hand-measure\'s numbers on one row past the furthest stem tip', () => {
    const reach = (n) => (n.midi === 69 ? { up: 40, down: 0 } : { up: 0, down: 0 });
    const marks = fingeringMarks(STEPS, { 11: { rh: TEN } }, 16, reach);
    const ys = new Set(marks.map((m) => m.y));
    expect(ys.size).toBe(1);
    // The highest stem tip: midi 69 is on steps 2 and 7, heads at 82 and 87, so 82 - 40.
    expect([...ys][0]).toBeLessThan(82 - 40);
  });

  it('logs nothing before the engraving has steps', () => {
    render(<FingeringLayer steps={[]} fingerings={{ 11: { rh: TEN } }} />);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('renders nothing without fingerings', () => {
    const { container } = render(<FingeringLayer steps={STEPS} fingerings={null} />);
    expect(container.querySelector('svg')).toBeNull();
  });
});

// Two staves, ten units a space: the right hand's lines 100-140, the left hand's 200-240.
const STAVES = [{ top: 100, bottom: 140 }, { top: 200, bottom: 240 }];
const box = (left, right, top, bottom) => ({ left, right, top, bottom });

describe('inkReach: the fingering row stacks with tuplet numerals', () => {
  // A right-hand eighth on the staff (head 95-105 x, 125-135 y), stem up to 95, under a beam that climbs to 80.
  const rhHead = box(95, 105, 125, 135);
  const beamed = [box(104, 105, 95, 130), box(100, 160, 80, 95)];
  // A triplet numeral over a steep beam: 5.5 spaces above the staff, centred on its bracket, a little right of the head.
  const numeral = box(105, 115, 45, 58);

  it('a tuplet numeral far above the staff still counts, so the row goes above it', () => {
    expect(inkReach(rhHead, [...beamed, numeral], STAVES, fingerHalfWidth(16)).up).toBe(125 - 45);
  });

  it('a numeral beside the head counts when it is under the finger number, and not when it is clear of it', () => {
    expect(inkReach(rhHead, [numeral], STAVES, fingerHalfWidth(16)).up).toBe(80);
    expect(inkReach(rhHead, [box(112, 122, 45, 58)], STAVES, fingerHalfWidth(16)).up).toBe(0);
  });

  it('ink nearer the other staff is that staff\'s, not this note\'s', () => {
    // The left hand's stem rising to 160: below the right-hand note, but nearer the left hand's staff.
    expect(inkReach(rhHead, [box(99, 100, 160, 235)], STAVES, fingerHalfWidth(16)).down).toBe(0);
  });

  it('the left hand: a tuplet numeral under its beams counts below', () => {
    const lhHead = box(95, 105, 215, 225);
    const under = [box(95, 96, 220, 250), box(95, 160, 250, 262), box(97, 107, 270, 283)];
    expect(inkReach(lhHead, under, STAVES, fingerHalfWidth(16)).down).toBe(283 - 225);
  });

  it('the row a reach gives clears the numeral, with space between them', () => {
    const steps = [{ onsetQuarter: 0, measure: 3, notes: [{ midi: 71, staff: 0, x: 100, ...rhHead }] },
      { onsetQuarter: 0.33, measure: 3, notes: [{ midi: 72, staff: 0, x: 130, ...box(125, 135, 120, 130) }] }];
    const reach = (n) => inkReach(n.x === 100 ? rhHead : box(125, 135, 120, 130), [...beamed, numeral], STAVES, fingerHalfWidth(16));
    const marks = fingeringMarks(steps, { 3: { rh: [5, 4] } }, 16, reach);
    expect(marks).toHaveLength(2);
    // Digits stand on their baseline: the whole row is above the numeral's top, with a gap.
    for (const m of marks) expect(m.y).toBeLessThanOrEqual(45 - 4);
  });
});

describe('the score view: the default reach reads the engraving, tuplet brackets and numerals included', () => {
  const NS = 'http://www.w3.org/2000/svg';
  const shape = (tag, b, cls = null) => {
    const el = document.createElementNS(NS, tag);
    if (cls) el.setAttribute('class', cls);
    el.getBoundingClientRect = () => ({ ...b, width: b.right - b.left, height: b.bottom - b.top });
    return el;
  };
  // A score-view engraving at screen scale 1: the right hand's staff lines 100-140 (spacing 10), a triplet whose
  // bracket and "3" stand 5.5 spaces over the staff above the first note's head, and the cursor's own mark (not ink).
  function engraving() {
    const svg = document.createElementNS(NS, 'svg');
    svg.getScreenCTM = () => ({ a: 1, d: 1, e: 0, f: 0 });
    const note = shape('g', box(95, 105, 125, 135), 'vf-stavenote');
    note.appendChild(shape('path', box(95, 105, 125, 135), 'vf-notehead'));
    svg.append(note, shape('path', box(90, 150, 48, 52)), shape('path', box(98, 108, 40, 47)),
      shape('rect', box(90, 110, 0, 200), 'piano-score-passage__cursor'));
    document.body.appendChild(svg);
    return { svg, note };
  }

  it('measureEngraved reads each note and its reach past the tuplet bracket, in the layer\'s own units', () => {
    const { svg, note } = engraving();
    const layer = document.createElementNS(NS, 'svg');
    // The layer sits under a 1.5x scale (the kiosk's design canvas): screen pixels are 1.5 layer units.
    layer.getScreenCTM = () => ({ a: 1.5, d: 1.5, e: 0, f: 0, inverse: () => ({ a: 1 / 1.5, b: 0, c: 0, d: 1 / 1.5, e: 0, f: 0 }) });
    const { notes } = measureEngraved(layer, [{ notes: [{ el: note }] }], [{ top: 100, lineSpacing: 10 }], fingerHalfWidth(16));
    const at = notes.get(note);
    expect(at.x).toBeCloseTo(100 / 1.5, 1);
    expect(at.top).toBeCloseTo(125 / 1.5, 1);
    expect(at.up).toBeCloseTo((125 - 40) / 1.5, 1);
    svg.remove();
  });

  it('a layout box measured at another scale does not move the number off its note', () => {
    const { svg, note } = engraving();
    const steps = [{ onsetQuarter: 0, measure: 0, notes: [{ midi: 67, staff: 0, x: 2100, top: 900, bottom: 910, width: 10, el: note }] }];
    const { container } = render(<FingeringLayer steps={steps} fingerings={{ 0: { rh: [1] } }} lineSpacing={10} staffBoxes={[{ top: 100, lineSpacing: 10 }]} />);
    expect(Number(numbers(container)[0].getAttribute('x'))).toBe(100);
    svg.remove();
  });

  it('with no reach given, the layer sets the row above the bracket', () => {
    const { svg, note } = engraving();
    const steps = [{ onsetQuarter: 0, measure: 0, notes: [{ midi: 67, staff: 0, x: 100, top: 125, bottom: 135, width: 10, el: note }] }];
    const { container } = render(<FingeringLayer steps={steps} fingerings={{ 0: { rh: [1] } }} lineSpacing={10} staffBoxes={[{ top: 100, lineSpacing: 10 }]} />);
    expect(Number(numbers(container)[0].getAttribute('y'))).toBeLessThanOrEqual(40 - 4);
    svg.remove();
  });
});

describe('the score view page keeps the right hand\'s numbers with their system', () => {
  it('rowStrips: one hand\'s rows, merged, each a number\'s whole text box', () => {
    const marks = [{ hand: 'rh', y: 100 }, { hand: 'rh', y: 102 }, { hand: 'lh', y: 300 }, { hand: 'rh', y: 200 }];
    expect(rowStrips(marks, 16)).toEqual([[81, 110], [181, 208]]);
    expect(rowStrips(marks, 16, 'lh')).toEqual([[281, 308]]);
  });

  it('fingeringHeadroom holds a triad\'s stack of numbers', () => {
    // Size 17 at spacing 10: gap 5 + two lines of 16 + the glyph's 13 over its baseline + 2.
    expect(fingeringHeadroom(10)).toBe(5 + 32 + 13 + 2);
  });
});

