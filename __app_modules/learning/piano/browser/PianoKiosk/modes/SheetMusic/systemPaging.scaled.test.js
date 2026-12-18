// @vitest-environment dayside-dom
import { describe, it, expect } from 'vitest';
import { engravedSystems, systemCuts, pageAt, pageStops } from './systemPaging.js';
import { measureInk } from './useSystemPaging.js';
import { boxOfEl, layoutPerScreenPx } from '../../../../../../../__capabilities/music-notation/browser/renderers/osmdRender.js';

// The kiosk's design canvas fitted to a bigger screen: every box on screen is 1.35x its layout size.
const SCALE = 1.35;
const rect = (top, bottom, left = 0, right = 100) => ({ top, bottom, left, right, width: right - left, height: bottom - top });
const onScreen = (b) => rect(b.top * SCALE, b.bottom * SCALE, b.left * SCALE, b.right * SCALE);

// Three systems in layout px, 260 apart, each 200 of staff, with an ink strip (a slur, a tempo mark) over each.
const layoutSystems = [0, 1, 2].map((i) => ({ top: 40 + i * 260, bottom: 240 + i * 260 }));
function engraving() {
  const container = document.createElement('div');
  const renderer = document.createElement('div');
  renderer.className = 'musicxml-renderer';
  Object.defineProperty(renderer, 'offsetWidth', { value: 1000 });
  renderer.getBoundingClientRect = () => rect(0, 800 * SCALE, 0, 1000 * SCALE);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const s of layoutSystems) {
    for (const box of [{ ...s, left: 10, right: 900 }, { top: s.top - 20, bottom: s.top - 5, left: 10, right: 60 }]) {
      const leaf = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      leaf.getBoundingClientRect = () => onScreen(box);
      svg.appendChild(leaf);
    }
  }
  renderer.appendChild(svg);
  container.appendChild(renderer);
  return container;
}

describe('page fit on a scaled screen', () => {
  it('measureInk reports the ink in layout px, not screen px', () => {
    const ink = measureInk(engraving());
    expect(ink[0][0]).toBeCloseTo(40, 6);
    expect(ink[0][1]).toBeCloseTo(240, 6);
    expect(ink[1][0]).toBeCloseTo(20, 6);
  });

  it('a page holds only whole systems: no cut runs through a staff, and none shows past the window', () => {
    const systems = engravedSystems(layoutSystems.map((s, i) => ({ ...s, left: 0, right: 10, system: i })));
    const cuts = systemCuts(systems, 800, measureInk(engraving()));
    // A window of 500 layout px holds two systems (40..500 with their marks), never two and a slice of the third.
    const viewport = 500;
    for (const start of pageStops(cuts, viewport)) {
      const page = pageAt(cuts, start, viewport);
      for (const s of systems) {
        const shown = Math.min(page.bottom, s.bottom) - Math.max(page.top, s.top);
        expect(shown <= 0 || (s.top >= page.top && s.bottom <= page.bottom)).toBe(true);
      }
      // Every mark the page shows lands inside the window it is shifted into.
      expect(cuts.ink[page.start][0] + page.shift).toBeGreaterThanOrEqual(0);
      expect(cuts.ink[page.end - 1][1] + page.shift).toBeLessThanOrEqual(viewport);
    }
  });

  it('note boxes are measured in offset space: boxOfEl takes a scaled ancestor back out', () => {
    const op = document.createElement('div');
    Object.defineProperty(op, 'offsetWidth', { value: 1000 });
    const opRect = rect(10 * SCALE, 900 * SCALE, 0, 1000 * SCALE);
    op.getBoundingClientRect = () => opRect;
    const head = document.createElement('div');
    head.getBoundingClientRect = () => onScreen({ top: 110, bottom: 120, left: 50, right: 60 });
    const k = layoutPerScreenPx(op, opRect);
    expect(k).toBeCloseTo(1 / SCALE, 6);
    const box = boxOfEl(head, opRect, k);
    expect(box.top).toBeCloseTo(100, 6);
    expect(box.bottom).toBeCloseTo(110, 6);
    expect(box.x).toBeCloseTo(55, 6);
  });
});

describe('feet: rows under a system stay on its page', () => {
  it('the cut under a system is never above a foot drawn under it', () => {
    const systems = [{ top: 0, bottom: 200 }, { top: 300, bottom: 500 }];
    // The widest free strip is 200..300; a foot (the left hand's numbers) takes 205..235.
    const cuts = systemCuts(systems, 520, [], [], [[205, 235]]);
    expect(cuts[1]).toBeGreaterThanOrEqual(235);
    expect(cuts[1]).toBeLessThanOrEqual(300);
  });
});
