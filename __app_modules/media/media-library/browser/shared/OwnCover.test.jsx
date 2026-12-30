// The one cover of an item's own page: sharp, in its own proportions, in room kept from the first paint.
import React from 'react';
import { describe, it, expect } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { OwnCover } from './OwnCover.jsx';

const SIZES = [{ width: 800, url: '/page/1?w=800' }, { width: 1200, url: '/page/1?w=1200' }];
const issue = { id: 'komga:b', type: 'issue', mediaType: 'document', thumbnail: '/small.jpg', art: { url: '/small.jpg', shape: 'tall', sizes: SIZES } };
const draw = (item) => {
  const { container } = render(<OwnCover item={item} />);
  return { box: () => container.querySelector('.own-cover'), img: () => container.querySelector('img') };
};
const load = (img, width, height) => {
  Object.defineProperties(img, { naturalWidth: { value: width }, naturalHeight: { value: height } });
  fireEvent.load(img);
};

describe('OwnCover', () => {
  it('offers every size its source draws, and the small one to a browser that takes none', () => {
    const { img } = draw(issue);
    expect(img().getAttribute('srcset')).toBe('/page/1?w=800 800w, /page/1?w=1200 1200w');
    expect(img()).toHaveAttribute('sizes');
    expect(img().getAttribute('src')).toBe('/small.jpg');
  });
  it('keeps its room by the shape it was told, then draws the picture in the picture\'s own proportions', () => {
    const { box, img } = draw(issue);
    expect(box()).toHaveAttribute('data-art-frame', 'tall');
    expect(box().querySelector('svg')).not.toBeNull();
    load(img(), 800, 1040);
    expect(box()).toHaveAttribute('data-loaded');
    expect(img().style.aspectRatio).toMatch(/^800 ?\/ ?1040$/);
    expect(img()).not.toHaveAttribute('data-narrow');
    expect(box().querySelector('svg')).toBeNull();
  });
  it('a picture narrower than its room is as high as the room', () => {
    const { img } = draw(issue);
    load(img(), 450, 800);
    expect(img()).toHaveAttribute('data-narrow');
  });
  it('a large size that cannot be drawn gives way to the small one, and that one to the sign', () => {
    const { box, img } = draw(issue);
    fireEvent.error(img());
    expect(img()).not.toHaveAttribute('srcset');
    expect(img().getAttribute('src')).toBe('/small.jpg');
    fireEvent.error(img());
    expect(img()).toBeNull();
    expect(box().querySelector('svg')).not.toBeNull();
  });
});
