import { initialView, pageView } from './pageView.js';

const run = (...actions) => actions.reduce(pageView, initialView);

describe('pageView', () => {
  test('zoom steps up a ladder and stops at the top', () => {
    expect(run({ type: 'zoom', to: 'in' }).zoom).toBe(1.5);
    expect(run(...Array(9).fill({ type: 'zoom', to: 'in' })).zoom).toBe(4);
  });

  test('zooming out to 1 recentres the page', () => {
    const view = run({ type: 'zoom', to: 'in' }, { type: 'pan', dx: 0.2, dy: 0.1, limitX: 1, limitY: 1 }, { type: 'zoom', to: 'out' });
    expect(view).toEqual({ fit: 'page', zoom: 1, x: 0, y: 0 });
  });

  test('zoom reset returns to 1', () => {
    expect(run({ type: 'zoom', to: 'in' }, { type: 'zoom', to: 'in' }, { type: 'zoom', to: 'reset' }).zoom).toBe(1);
  });

  test('fit resets the zoom and the pan', () => {
    const view = run({ type: 'zoom', to: 'in' }, { type: 'pan', dx: 0.2, dy: 0.2, limitX: 1, limitY: 1 }, { type: 'fit', to: 'width' });
    expect(view).toEqual({ fit: 'width', zoom: 1, x: 0, y: 0 });
    expect(pageView(view, { type: 'fit', to: 'nonsense' }).fit).toBe('page');
  });

  test('pan is clamped to how far the picture overflows', () => {
    const view = run({ type: 'zoom', to: 'in' }, { type: 'pan', dx: 5, dy: -5, limitX: 0.25, limitY: 0.4 });
    expect(view.x).toBe(0.25);
    expect(view.y).toBe(-0.4);
  });

  test('pan with no overflow does not move', () => {
    expect(run({ type: 'pan', dx: 1, dy: 1 })).toEqual(initialView);
  });

  test('a page turn keeps the zoom and starts at the top of the new page', () => {
    const view = run({ type: 'zoom', to: 'in' }, { type: 'pan', dx: 0.2, dy: 0.3, limitX: 1, limitY: 1 }, { type: 'turn', limitY: 0.4 });
    expect(view).toEqual({ fit: 'page', zoom: 1.5, x: 0, y: -0.4 });
  });

  test('an unknown action changes nothing', () => {
    expect(pageView(initialView, { type: 'spin' })).toBe(initialView);
  });
});
