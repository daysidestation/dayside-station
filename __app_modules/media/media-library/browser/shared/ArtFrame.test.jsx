// The one component that draws a cover, and the set it stands in.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ArtCollection } from './ArtCollection.jsx';
import { ArtFrame } from './ArtFrame.jsx';

const item = (id, shape, url = `/${id}.jpg`) => ({ id, title: id, type: 'movie', thumbnail: url, art: { url, shape } });
const film = item('film', 'tall');
const album = item('album', 'square');
const episode = item('episode', 'landscape');
const Icon = () => <svg data-testid="kind" />;

const set = (items, props = {}) => (
  <ArtCollection items={items} data-testid="set" {...props}>
    {items.map((it) => <ArtFrame key={it.id} item={it} icon={Icon} testId={`f-${it.id}`} />)}
  </ArtCollection>
);
const shapeOf = (id) => screen.getByTestId(`f-${id}`).getAttribute('data-art-frame');

afterEach(() => { vi.restoreAllMocks(); });

describe('ArtCollection', () => {
  it('declares its mix, its commonest shape and its frame', () => {
    render(set([film, album, film]));
    const el = screen.getByTestId('set');
    expect(el).toHaveAttribute('data-art-mix', 'mixed');
    expect(el).toHaveAttribute('data-art-shape', 'tall');
    expect(el).toHaveAttribute('data-art-frame', 'square');
  });

  it('with no picture at all it says none and names no shape', () => {
    render(set([item('bare', null, null)]));
    expect(screen.getByTestId('set')).toHaveAttribute('data-art-mix', 'none');
    expect(screen.getByTestId('set')).not.toHaveAttribute('data-art-shape');
  });

  it('draws the element it is told to', () => {
    render(<ArtCollection as="ul" items={[]} className="list" data-testid="set" />);
    expect(screen.getByTestId('set').tagName).toBe('UL');
    expect(screen.getByTestId('set')).toHaveClass('list');
  });

  it('a held set keeps its first frame when more items join, and still says what it holds', () => {
    const { rerender } = render(set([film], { hold: 'page' }));
    rerender(set([film, album], { hold: 'page' }));
    expect(screen.getByTestId('set')).toHaveAttribute('data-art-mix', 'mixed');
    expect(shapeOf('album')).toBe('tall');
    rerender(set([film, album], { hold: 'another page' }));
    expect(shapeOf('album')).toBe('square');
  });
});

describe('ArtFrame: the frame', () => {
  it('a uniform set: every frame has the one shape, the item with no picture too', () => {
    render(set([film, item('bare', null, null)]));
    expect([shapeOf('film'), shapeOf('bare')]).toEqual(['tall', 'tall']);
  });

  it('a mixed set: every frame is square', () => {
    render(set([film, album, episode]));
    expect(['film', 'album', 'episode'].map(shapeOf)).toEqual(['square', 'square', 'square']);
  });

  it('a set told its frame keeps it whatever joins, and still says what it holds', () => {
    const { rerender } = render(set([film], { frame: 'square' }));
    expect(screen.getByTestId('set')).toHaveAttribute('data-art-mix', 'uniform');
    expect(shapeOf('film')).toBe('square');
    rerender(set([film, album], { frame: 'square' }));
    expect(screen.getByTestId('set')).toHaveAttribute('data-art-mix', 'mixed');
    expect(['film', 'album'].map(shapeOf)).toEqual(['square', 'square']);
  });

  it('one cover alone: its own shape, inside a set or out of one', () => {
    render(<><ArtFrame item={film} testId="out" /><ArtCollection items={[film, album]}><ArtFrame alone item={episode} testId="in" /></ArtCollection></>);
    expect(screen.getByTestId('out')).toHaveAttribute('data-art-frame', 'tall');
    expect(screen.getByTestId('in')).toHaveAttribute('data-art-frame', 'landscape');
    expect(screen.getByTestId('in')).toHaveAttribute('data-art-alone');
  });

  it('alone, it keeps its shape while the item stays, and takes the next item\'s', () => {
    const { rerender } = render(<ArtFrame item={film} testId="one" />);
    rerender(<ArtFrame item={{ ...film, art: { ...film.art, shape: 'square' } }} testId="one" />);
    expect(screen.getByTestId('one')).toHaveAttribute('data-art-frame', 'tall');
    rerender(<ArtFrame item={album} testId="one" />);
    expect(screen.getByTestId('one')).toHaveAttribute('data-art-frame', 'square');
  });
});

describe('ArtFrame: a shape said after the picture', () => {
  // The picture is known, its shape is not yet.
  const unsaid = { ...film, art: undefined };
  const frame = () => screen.getByTestId('f').getAttribute('data-art-frame');
  const inSet = (it) => <ArtCollection items={[album]}><ArtFrame item={it} testId="f" /></ArtCollection>;
  const alone = (it) => <ArtCollection items={[album]}><ArtFrame alone item={it} testId="f" /></ArtCollection>;

  it('is taken while the box is its set\'s: standing alone later, the cover has it', () => {
    const { rerender } = render(inSet(unsaid));
    rerender(inSet(film));
    expect(frame()).toBe('square');
    rerender(alone(film));
    expect(frame()).toBe('tall');
  });

  it('is not taken by a cover alone, whose box it would resize', () => {
    const { rerender } = render(alone(unsaid));
    rerender(alone(film));
    expect(frame()).toBe('square');
  });

  it('once said, no other replaces it', () => {
    const { rerender } = render(inSet(unsaid));
    rerender(inSet(film));
    rerender(inSet({ ...film, art: episode.art }));
    rerender(alone({ ...film, art: episode.art }));
    expect(frame()).toBe('tall');
    // One that agrees with the frame it already has is said too.
    rerender(alone({ ...film, id: 'other', art: undefined }));
    rerender(alone({ ...film, id: 'other', art: album.art }));
    rerender(inSet({ ...film, id: 'other' }));
    rerender(alone({ ...film, id: 'other' }));
    expect(frame()).toBe('square');
  });
});

describe('ArtFrame: the picture', () => {
  const img = () => screen.getByTestId('one').querySelector('img');

  it('stands on the kind\'s sign until it has arrived, in the same box', () => {
    render(<ArtFrame item={film} icon={Icon} testId="one" />);
    expect(screen.getByTestId('kind')).toBeInTheDocument();
    expect(img()).toHaveAttribute('src', expect.stringContaining('/film.jpg'));
    expect(img()).toHaveAttribute('alt', '');
    const before = screen.getByTestId('one').getAttribute('data-art-frame');
    fireEvent.load(img());
    expect(screen.queryByTestId('kind')).toBeNull();
    expect(screen.getByTestId('one')).toHaveAttribute('data-art-frame', before);
  });

  it('no picture: the sign of its kind, never a letter', () => {
    render(<ArtFrame item={{ id: 'x', title: 'Sample', type: 'album' }} testId="one" />);
    expect(img()).toBeNull();
    expect(screen.getByTestId('one').querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('one')).toHaveTextContent('');
  });

  it('a picture that fails to load: the sign, and the caller hears of it once', () => {
    const onFailed = vi.fn();
    const { rerender } = render(<ArtFrame item={film} icon={Icon} testId="one" onFailed={onFailed} />);
    fireEvent.error(img());
    expect(img()).toBeNull();
    expect(screen.getByTestId('kind')).toBeInTheDocument();
    expect(onFailed).toHaveBeenCalledTimes(1);
    rerender(<ArtFrame item={{ ...film, thumbnail: '/new.jpg' }} icon={Icon} testId="one" />);
    expect(img()).toHaveAttribute('src', expect.stringContaining('/new.jpg'));
  });
});

describe('ArtFrame: what plays', () => {
  const pictures = () => [...document.querySelectorAll('img')].map((img) => [img.getAttribute('src').split('/').pop(), img.hasAttribute('data-art-kept')]);
  const frame = (it) => <ArtFrame alone steady item={it} icon={Icon} imgTestId="now" />;

  it('keeps the last picture until the next one has loaded, then lets it go', () => {
    const { rerender } = render(frame(item('one', 'square')));
    expect(screen.getByTestId('kind')).toBeInTheDocument();
    fireEvent.load(screen.getByTestId('now'));
    const first = screen.getByTestId('now');
    rerender(frame(item('two', 'square')));
    expect(document.querySelector('[data-art-kept]')).toBe(first); // the same element: it is not read again
    expect(pictures()).toEqual([['one.jpg', true], ['two.jpg', false]]);
    expect(screen.queryByTestId('kind')).toBeNull();
    expect(screen.getByTestId('now')).toHaveAttribute('data-art-coming');
    // A skip before it came: the first picture still stands.
    rerender(frame(item('three', 'square')));
    expect(pictures()).toEqual([['one.jpg', true], ['three.jpg', false]]);
    fireEvent.load(screen.getByTestId('now'));
    expect(screen.getByTestId('now')).not.toHaveAttribute('data-art-coming');
    fireEvent.transitionEnd(screen.getByTestId('now'));
    expect(pictures()).toEqual([['three.jpg', false]]);
  });

  it('a picture that fails, or none, is never stood in for by the last one', () => {
    const { rerender } = render(frame(item('one', 'square')));
    fireEvent.load(screen.getByTestId('now'));
    rerender(frame(item('two', 'square')));
    fireEvent.error(screen.getByTestId('now'));
    expect(pictures()).toEqual([]);
    expect(screen.getByTestId('kind')).toBeInTheDocument();
    rerender(frame(item('bare', null, null)));
    expect(pictures()).toEqual([]);
  });
});
