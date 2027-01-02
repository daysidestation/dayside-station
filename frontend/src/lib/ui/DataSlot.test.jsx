// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DataSlot } from './DataSlot.jsx';
import { dataOutcome } from './dataOutcome.js';

describe('dataOutcome', () => {
  it('is loading until something is known, even before the read starts', () => {
    expect(dataOutcome()).toBe('loading');
    expect(dataOutcome({ data: null, loading: true, error: new Error('last try') })).toBe('loading');
  });
  it('separates failed, empty and loaded', () => {
    expect(dataOutcome({ error: new Error('x') })).toBe('failed');
    expect(dataOutcome({ data: [] })).toBe('empty');
    expect(dataOutcome({ data: { rows: [] }, isEmpty: d => !d.rows.length })).toBe('empty');
    expect(dataOutcome({ data: [1] })).toBe('loaded');
  });
  it('keeps known data through a refresh and a failed refresh', () => {
    expect(dataOutcome({ data: [1], loading: true })).toBe('loaded');
    expect(dataOutcome({ data: [1], error: new Error('x') })).toBe('loaded');
    expect(dataOutcome({ data: [], loading: true })).toBe('empty');
  });
});

describe('DataSlot', () => {
  const Shape = ({ count = 1 }) => <i data-testid="shape" data-count={count} />;
  const slot = (props) => <DataSlot name="Weight" placeholder={Shape} header={<h2>Weight</h2>} onRetry={() => {}} {...props}><b>152</b></DataSlot>;

  it('draws the component\'s own shape, hidden from a screen reader', () => {
    const { container } = render(slot({ outcome: 'loading', count: 4 }));
    expect(container.firstChild.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByTestId('shape').dataset.count).toBe('4');
    expect(screen.getByTestId('shape').closest('[aria-hidden="true"]')).toBeTruthy();
    expect(screen.queryByText('152')).toBeNull();
  });

  it('keeps the heading element, and focus after Retry, through every outcome', () => {
    const onRetry = vi.fn();
    const { container, rerender } = render(slot({ outcome: 'failed', onRetry }));
    const heading = screen.getByRole('heading');
    expect(screen.getByRole('alert').textContent).toContain('Couldn’t load Weight');
    expect(screen.getByTestId('shape')).toBeTruthy(); // still holds the height
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    for (const outcome of ['loading', 'empty', 'loaded']) {
      rerender(slot({ outcome, onRetry }));
      expect(screen.getByRole('heading')).toBe(heading);
      expect(document.activeElement).toBe(container.firstChild);
    }
    expect(screen.getByText('152')).toBeTruthy();
  });

  it('lets the caller choose what empty does with the space', () => {
    const { rerender } = render(slot({ outcome: 'empty', empty: <p>Nothing yet</p> }));
    expect(screen.getByText('Nothing yet')).toBeTruthy();
    rerender(slot({ outcome: 'empty', empty: 'reserve' }));
    expect(screen.getByTestId('shape')).toBeTruthy();
    rerender(slot({ outcome: 'empty' }));
    expect(screen.queryByTestId('shape')).toBeNull();
  });

  it('notes a failed refresh beside the content it kept', () => {
    render(slot({ outcome: 'loaded', refreshFailed: true }));
    expect(screen.getByText('152')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Couldn’t refresh Weight');
  });

  it('falls back to a generic shape when none is declared', () => {
    const { container } = render(slot({ outcome: 'loading', placeholder: undefined }));
    expect(container.querySelector('.ds-slot__fallback')).toBeTruthy();
  });
});

it('fades in once, however many slots one wait passes through', () => {
  const start = performance.now() + 1e6;
  const clock = vi.spyOn(performance, 'now');
  const Shape = () => <i />;
  const delay = () => document.querySelector('.ds-slot__body').style.animationDelay;
  const slot = key => <DataSlot key={key} name="x" outcome="loading" placeholder={Shape} />;
  clock.mockReturnValue(start);
  const view = render(slot('access'));
  expect(delay()).toBe('140ms');
  clock.mockReturnValue(start + 500);
  view.rerender(slot('data'));
  expect(delay()).toBe('-360ms');
  view.unmount();
  clock.mockReturnValue(start + 9000);
  render(slot('later'));
  expect(delay()).toBe('140ms');
  clock.mockRestore();
});

it('gives a quick retry its own appearance delay without restarting it on rerender', () => {
  const start = performance.now() + 2e6;
  const clock = vi.spyOn(performance, 'now').mockReturnValue(start);
  const Shape = () => <i />;
  const slot = (outcome, key = 'initial') => <DataSlot key={key} name="rows" outcome={outcome} placeholder={Shape} />;
  try {
    const view = render(slot('loading'));
    clock.mockReturnValue(start + 400);
    view.rerender(slot('failed'));
    clock.mockReturnValue(start + 420);
    view.rerender(slot('loading'));
    const body = view.container.querySelector('.ds-slot__body');
    expect(body.style.animationDelay).toBe('140ms');
    clock.mockReturnValue(start + 440);
    view.rerender(slot('loading'));
    expect(view.container.querySelector('.ds-slot__body')).toBe(body);
    expect(body.style.animationDelay).toBe('140ms');
    clock.mockReturnValue(start + 450);
    view.rerender(slot('loading', 'handoff'));
    expect(view.container.querySelector('.ds-slot__body').style.animationDelay).toBe('110ms');
  } finally { clock.mockRestore(); }
});
