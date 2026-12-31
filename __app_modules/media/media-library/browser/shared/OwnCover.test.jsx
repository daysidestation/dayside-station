// The one cover of an item's own page: sharp, in its own proportions, in room kept from the first paint.
import React from 'react';
import { describe, it, expect } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { OwnCover } from './OwnCover.jsx';

const SIZES = [{ width: 800, url: '/page/1?w=800' }, { width: 1200, url: '/page/1?w=1200' }];
const issue = { id: 'komga:b', type: 'issue', mediaType: 'document', thumbnail: '/small.jpg', art: { url: '/small.jpg', shape: 'tall', sizes: SIZES } };
const draw = (item) => {
  const { container } = render(<OwnCover item={item} />);
  return {
    box: () => container.querySelector('.own-cover'), sign: () => container.querySelector('svg'),
    small: () => container.querySelector('img:not([srcset])'), large: () => container.querySelector('img[srcset]'),
  };
};
const load = (img, width, height) => {
  Object.defineProperties(img, { naturalWidth: { value: width }, naturalHeight: { value: height } });
  fireEvent.load(img);
};

describe('OwnCover', () => {
  it('asks for the small picture and offers every size its source draws', () => {
    const { small, large } = draw(issue);
    expect(small().getAttribute('src')).toBe('/small.jpg');
    expect(large().getAttribute('srcset')).toBe('/page/1?w=800 800w, /page/1?w=1200 1200w');
    expect(large()).toHaveAttribute('sizes');
  });
  it('keeps its room by the shape it was told, then draws the picture in the picture\'s own proportions', () => {
    const { box, small, sign } = draw({ ...issue, art: { url: '/small.jpg', shape: 'tall' } });
    expect(box()).toHaveAttribute('data-art-frame', 'tall');
    expect(sign()).not.toBeNull();
    load(small(), 800, 1040);
    expect(box()).toHaveAttribute('data-loaded');
    expect(small().style.aspectRatio).toMatch(/^800 ?\/ ?1040$/);
    expect(small()).not.toHaveAttribute('data-narrow');
    expect(sign()).toBeNull();
  });
  it('shows the small picture until the large one is there, and the large one in the same place', () => {
    const { box, small, large, sign } = draw(issue);
    load(small(), 231, 300);
    expect(box()).toHaveAttribute('data-loaded');
    expect(sign()).toBeNull();
    expect(small()).toHaveAttribute('data-ready');
    expect(large()).not.toHaveAttribute('data-ready');
    load(large(), 800, 1037);
    expect(large()).toHaveAttribute('data-ready');
    expect(small()).toHaveAttribute('data-ready');
    // The two are a hair apart in shape: the first one there says the shape for both, so nothing moves.
    expect(large().style.aspectRatio).toBe(small().style.aspectRatio);
    expect(large().style.aspectRatio).toMatch(/^231 ?\/ ?300$/);
  });
  it('a picture narrower than its room is as high as the room', () => {
    const { small, large } = draw(issue);
    load(large(), 450, 800);
    expect(large()).toHaveAttribute('data-narrow');
    expect(small()).toHaveAttribute('data-narrow');
  });
  it('a large size that cannot be drawn leaves the small one, and without either there is the sign', () => {
    const { box, small, large, sign } = draw(issue);
    fireEvent.error(large());
    expect(large()).toBeNull();
    load(small(), 231, 300);
    expect(small()).toHaveAttribute('data-ready');
    expect(box()).toHaveAttribute('data-loaded');
    const none = draw(issue);
    fireEvent.error(none.large());
    fireEvent.error(none.small());
    expect(none.small()).toBeNull();
    expect(none.sign()).not.toBeNull();
    expect(sign()).toBeNull();
  });
});
