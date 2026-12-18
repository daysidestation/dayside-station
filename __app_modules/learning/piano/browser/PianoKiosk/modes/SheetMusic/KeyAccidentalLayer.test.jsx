import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import KeyAccidentalLayer, { reminderGlyphs } from './KeyAccidentalLayer.jsx';

afterEach(() => { cleanup(); document.body.innerHTML = ''; });

// A stand-in for the engraved SVG: elements with the engraver's classes and the boxes a browser would report.
const NS = 'http://www.w3.org/2000/svg';
const node = (tag, { cls = null, box = null, d = null } = {}) => {
  const el = document.createElementNS(NS, tag);
  if (cls) el.setAttribute('class', cls);
  if (d) el.setAttribute('d', d);
  el.getBoundingClientRect = () => (box ? { ...box, width: box.right - box.left, height: box.bottom - box.top } : { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
  return el;
};
/** One engraved note group: heads (low to high as given) and, in its modifiers, the accidentals given. */
function engravedNote(svg, { heads, accidentals = [], dots = [] }) {
  const group = node('g', { cls: 'vf-stavenote', box: { left: 0, right: 100, top: 0, bottom: 300 } });
  for (const box of heads) { const head = node('g', { cls: 'vf-notehead', box }); head.appendChild(node('path', { box })); group.appendChild(head); }
  const modifiers = node('g', { cls: 'vf-modifiers' });
  for (const { box, d } of [...accidentals, ...dots]) modifiers.appendChild(node('path', { box, d }));
  group.appendChild(modifiers);
  svg.appendChild(group);
  return group;
}
function engraving() {
  const svg = node('svg');
  // The key signature's sharp, the printed size: 14 wide, 46 tall.
  const key = node('g', { cls: 'vf-keysignature' });
  key.appendChild(node('path', { d: 'M KEY', box: { left: 40, right: 54, top: 95, bottom: 141 } }));
  svg.appendChild(key);
  document.body.appendChild(svg);
  return svg;
}

describe('reminderGlyphs: the engraved accidental is the reminder\'s size and place', () => {
  it('takes the engraved slot\'s own outline, full size, however little room there was', () => {
    const svg = engraving();
    // An F sharp whose head starts at 100, with the engraved sharp just left of it (the engraver made the room).
    const el = engravedNote(svg, { heads: [{ left: 100, right: 113, top: 110, bottom: 120 }],
      accidentals: [{ box: { left: 84, right: 98, top: 92, bottom: 138 }, d: 'M SLOT' }] });
    const glyphs = reminderGlyphs({ svg, notes: [{ midi: 66, el }], keyFifths: 1 });
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0]).toMatchObject({ d: 'M SLOT', transform: null });
    expect(glyphs[0].slot.getAttribute('d')).toBe('M SLOT');
  });

  it('only notes the key alters get one; a dot right of the head is not an accidental', () => {
    const svg = engraving();
    const g = engravedNote(svg, { heads: [{ left: 100, right: 113, top: 110, bottom: 120 }], dots: [{ box: { left: 116, right: 120, top: 113, bottom: 117 }, d: 'M DOT' }] });
    expect(reminderGlyphs({ svg, notes: [{ midi: 67, el: g }], keyFifths: 1 })).toEqual([]);
    expect(reminderGlyphs({ svg, notes: [{ midi: 66, el: g }], keyFifths: 0 })).toEqual([]);
  });

  it('in a chord, each altered note takes the accidental level with its own head', () => {
    const svg = engraving();
    // D4 (low, y 150) and F sharp 4 (high, y 130) on one stem; the D's accidental is a printed natural, the F's the sharp.
    const el = engravedNote(svg, { heads: [{ left: 100, right: 113, top: 145, bottom: 155 }, { left: 100, right: 113, top: 125, bottom: 135 }],
      accidentals: [{ box: { left: 84, right: 98, top: 107, bottom: 153 }, d: 'M SHARP' }, { box: { left: 70, right: 80, top: 135, bottom: 165 }, d: 'M NATURAL' }] });
    const glyphs = reminderGlyphs({ svg, notes: [{ midi: 62, el }, { midi: 66, el }], keyFifths: 1 });
    expect(glyphs.map((g) => g.d)).toEqual(['M SHARP']);
  });

  it('a note the passage did not spell for the reminder keeps its printed accidental: no glyph, nothing hidden', () => {
    const svg = engraving();
    const el = engravedNote(svg, { heads: [{ left: 100, right: 113, top: 110, bottom: 120 }],
      accidentals: [{ box: { left: 84, right: 98, top: 92, bottom: 138 }, d: 'M PRINTED' }] });
    expect(reminderGlyphs({ svg, notes: [{ midi: 66, el, reminded: false }], keyFifths: 1, isReminded: (n) => n.reminded })).toEqual([]);
    expect(reminderGlyphs({ svg, notes: [{ midi: 66, el, reminded: true }], keyFifths: 1, isReminded: (n) => n.reminded })
      .map((g) => g.d)).toEqual(['M PRINTED']);
  });

  it('with no slot, the key signature\'s own glyph (the printed size), moved to just left of the head and level with it', () => {
    const svg = engraving();
    const el = engravedNote(svg, { heads: [{ left: 200, right: 213, top: 130, bottom: 140 }] });
    const [glyph] = reminderGlyphs({ svg, notes: [{ midi: 66, el }], keyFifths: 1, spacing: 10 });
    expect(glyph.d).toBe('M KEY');
    // Right edge 54 -> 200 - 2.5; middle 118 -> 135.
    expect(glyph.transform).toBe(`translate(${200 - 2.5 - 54} ${135 - 118})`);
  });
});

describe('KeyAccidentalLayer', () => {
  it('draws each glyph\'s outline in one pulsing layer, marked sharp or flat', () => {
    const glyphs = [{ key: 'a', d: 'M 1 1', transform: null }, { key: 'b', d: 'M 2 2', transform: 'translate(3 4)' }];
    const { container } = render(<KeyAccidentalLayer glyphs={glyphs} keyFifths={1} viewBox="0 0 10 10" />);
    expect(container.querySelectorAll('svg.piano-key-accidental')).toHaveLength(1);
    expect(container.querySelector('svg').getAttribute('viewBox')).toBe('0 0 10 10');
    const paths = [...container.querySelectorAll('.piano-key-accidental__glyph[data-acc="sharp"] path')];
    expect(paths.map((p) => [p.getAttribute('d'), p.getAttribute('transform')])).toEqual([['M 1 1', null], ['M 2 2', 'translate(3 4)']]);
    cleanup();
    expect(render(<KeyAccidentalLayer glyphs={glyphs} keyFifths={-2} />).container.querySelectorAll('[data-acc="flat"]')).toHaveLength(2);
  });

  it('draws nothing in C major or with no glyphs', () => {
    expect(render(<KeyAccidentalLayer glyphs={[{ key: 'a', d: 'M 1 1' }]} keyFifths={0} />).container.firstChild).toBeNull();
    cleanup();
    expect(render(<KeyAccidentalLayer glyphs={[]} keyFifths={1} />).container.firstChild).toBeNull();
  });
});
