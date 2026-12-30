import { expect, it } from 'vitest';
import { WHOLE, seenPart, stepView, viewOf, widthView } from './pageFrame.js';

const tall = 3 / 4, wide = 3 / 2;

it('says which part of a page is on the screen', () => {
  expect(seenPart(tall, WHOLE)).toEqual({ left: 0, top: 0, width: 1, height: 1 });
  // A tall page has room beside it, so at twice its size its full width still fits.
  expect(seenPart(tall, { zoom: 2, x: 0.5, y: 0.5 })).toEqual({ left: 0, top: 0.25, width: 1, height: 0.5 });
  expect(seenPart(wide, { zoom: 2, x: 1, y: 0 })).toMatchObject({ top: 0, height: 0.5, left: expect.closeTo(0.407, 2) });
});

it('makes a page as wide as the screen, from its top', () => {
  const view = widthView(tall);
  expect(view.zoom).toBeCloseTo(2.37, 2);
  expect(seenPart(tall, view)).toMatchObject({ left: 0, top: 0, width: expect.closeTo(1) });
  expect(widthView(16 / 9)).toBe(WHOLE);
});

it('never leaves the picture, and nearly whole is whole', () => {
  expect(viewOf(tall, { zoom: 2, x: 0, y: 5 })).toEqual({ zoom: 2, x: 0.5, y: 0.75 });
  expect(viewOf(tall, { zoom: 9, x: 0.5, y: 0.5 }).zoom).toBe(4);
  expect(viewOf(tall, { zoom: 1.05, x: 0.2, y: 0.2 })).toBe(WHOLE);
});

it('steps in and out, from between two steps as well', () => {
  expect(stepView(tall, WHOLE, 1).zoom).toBe(1.5);
  expect(stepView(tall, { zoom: 2.37, x: 0.5, y: 0.5 }, 1).zoom).toBe(3);
  expect(stepView(tall, { zoom: 1.5, x: 0.5, y: 0.5 }, -1)).toBe(WHOLE);
  expect(stepView(tall, { zoom: 4, x: 0.5, y: 0.5 }, 1).zoom).toBe(4);
});
