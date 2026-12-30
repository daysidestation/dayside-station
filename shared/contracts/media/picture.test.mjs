import { expect, it } from 'vitest';
import { WHOLE_PICTURE, heldPicture, isPictureView } from './picture.mjs';

it('takes a zoom from 1 to 4 and a middle inside the picture, and nothing else', () => {
  for (const view of [WHOLE_PICTURE, { zoom: 4, x: 0, y: 1 }]) expect(isPictureView(view)).toBe(true);
  for (const view of [null, 'near', {}, { zoom: 0.9, x: 0.5, y: 0.5 }, { zoom: 4.1, x: 0.5, y: 0.5 }, { zoom: 2, x: -0.1, y: 0.5 }, { zoom: 2, x: 0.5 }, { zoom: '2', x: 0.5, y: 0.5 }])
    expect(isPictureView(view)).toBe(false);
});

it('keeps the edges of the picture outside the screen', () => {
  expect(heldPicture({ zoom: 1, x: 0, y: 1 })).toEqual(WHOLE_PICTURE);
  expect(heldPicture({ zoom: 2, x: 0, y: 0.6 })).toEqual({ zoom: 2, x: 0.25, y: 0.6 });
});
