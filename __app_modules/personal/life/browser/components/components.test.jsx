import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { DataSlot } from '@/lib/ui';
import { LifeRouteShape } from './LifeRouteShape.jsx';
import { LifePage, EmptyState, ErrorState, SectionCard } from './index.js';

const wrap = (ui) => render(<MantineProvider>{ui}</MantineProvider>);

describe('Life primitives', () => {
  it('LifePage renders a title and actions', () => {
    wrap(<LifePage title="Goals" actions={<button>Add</button>}>body</LifePage>);
    expect(screen.getByText('Goals')).toBeInTheDocument();
    expect(screen.getByText('Add')).toBeInTheDocument();
    expect(screen.getByText('body')).toBeInTheDocument();
  });
  // EmptyState/SectionCard are straight re-exports of the DS
  // components now (see index.js) — their own contracts are covered by
  // frontend/src/lib/ui/states.test.jsx and cards.test.jsx. Here we just pin
  // that Life's call-site prop shape (title/hint/action) still renders.
  it('EmptyState shows title, hint, and an action', () => {
    wrap(<EmptyState title="No goals yet" hint="Add one to get started." action={{ label: 'Add goal', onClick: () => {} }} />);
    expect(screen.getByText('No goals yet')).toBeInTheDocument();
    expect(screen.getByText('Add one to get started.')).toBeInTheDocument();
    expect(screen.getByText('Add goal')).toBeInTheDocument();
  });
  it.each([
    ['log', '.life-log-week'], ['now', '.life-now'], ['lately', '.life-lately'],
    ['story', '.life-story'], ['plan/goals', '.life-goal-item'], ['coach', '.life-ask'],
  ])('holds the %s layout without interactive controls while resolving a member', (path, selector) => {
    const { container } = wrap(<MemoryRouter initialEntries={['/life/' + path]}>
      <DataSlot name="profile" outcome="loading" placeholder={LifeRouteShape} />
    </MemoryRouter>);
    const held = container.querySelector('[aria-busy="true"] .ds-slot__body[aria-hidden="true"]');
    expect(held.querySelector(selector)).toBeInTheDocument();
    expect(held.querySelector('button, a, input, select, textarea, [tabindex], .ds-slot__fallback')).toBeNull();
    if (path === 'log') expect(held.querySelectorAll('.life-day-link')).toHaveLength(7);
  });
  it('ErrorState normalizes a string error into the DS message field and retries', () => {
    let retried = false;
    wrap(<ErrorState error="HTTP 500" onRetry={() => { retried = true; }} />);
    expect(screen.getByText(/failed to load/i)).toBeInTheDocument();
    expect(screen.getByText('HTTP 500')).toBeInTheDocument();
    screen.getByText(/retry/i).click();
    expect(retried).toBe(true);
  });
  it('ErrorState preserves a caller-provided title when adapting to the DS primitive', () => {
    wrap(<ErrorState title="Ceremony unavailable" error="HTTP 503" onRetry={() => {}} />);
    expect(screen.getByText('Ceremony unavailable')).toBeInTheDocument();
  });
  it('SectionCard renders a heading', () => {
    wrap(<SectionCard title="Priorities">inner</SectionCard>);
    expect(screen.getByText('Priorities')).toBeInTheDocument();
    expect(screen.getByText('inner')).toBeInTheDocument();
  });
});
