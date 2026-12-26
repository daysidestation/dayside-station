import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { getBodyModule } from './index.js';
import { getContentPlugin } from '../../../contentPlugins/index.js';

const item = {
  id: 'fixture:1', title: 'Fixture title', body: 'A fixture excerpt that is not the title.',
  meta: { author: 'Fixture Author', score: 12, numComments: 3, tempF: 61, conditions: 'Clear', duration: 600, review: 'Fine.' },
};
const sources = ['default', 'reddit', 'weather', 'plex', 'readalong', 'goodreads', 'abs-ebooks', 'photo'];

it.each(sources)('the %s card body is styled by classes, with no inline styles', source => {
  const Body = getBodyModule(source);
  const { container } = render(<Body item={{ ...item, source }} />);
  expect(container.querySelectorAll('[style]')).toHaveLength(0);
  expect(container.querySelector('[class^="feed-card-"]')).not.toBeNull();
});

it('the YouTube card body uses the shared card title and excerpt classes', () => {
  const { ScrollBody } = getContentPlugin({ contentType: 'youtube' });
  const { container } = render(<ScrollBody item={{ ...item, contentType: 'youtube' }} />);
  expect(container.querySelector('h3')).toHaveClass('feed-card-title');
  expect(container.querySelector('p')).toHaveClass('feed-card-text', 'feed-clamp-2');
  expect(container.querySelectorAll('[style]')).toHaveLength(0);
});
