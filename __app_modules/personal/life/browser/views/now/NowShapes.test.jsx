import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import {
  ActionLogShape, DashboardShape, LatelyShape, NowShape, ReviewDueShape, TriageSessionShape,
} from './NowShapes.jsx';

describe('Life landing shapes', () => {
  it.each([
    ['Today', <NowShape />, '.life-now-lists .life-decision', 6],
    ['Inbox', <NowShape section="inbox" />, '.life-decision', 6],
    ['In focus', <NowShape section="focus" />, '.life-focus-item', 2],
    ['Triage', <TriageSessionShape />, '.life-triage__card', 1],
    ['Action log', <ActionLogShape count={2} />, '.life-triage__log-row', 2],
    ['Overview', <LatelyShape />, '.life-day-link', 7],
    ['Recent days', <LatelyShape section="days" days={30} />, '.life-day-link', 30],
    ['Recent photos', <LatelyShape section="photos" />, '.life-negative-strip > *', 12],
    ['Reflections', <LatelyShape section="reflections" />, '.life-shortcut', 3],
    ['Review follow-up', <ReviewDueShape />, '.ds-card__body', 1],
    ['Alignment', <DashboardShape />, '.life-priority', 3],
  ])('reserves %s without interactive or readable placeholder content', (_, shape, selector, count) => {
    const { container } = render(<MantineProvider>{shape}</MantineProvider>);
    expect(container.querySelectorAll(selector)).toHaveLength(count);
    expect(container.querySelector('.ds-skeleton').parentElement.closest('[aria-hidden="true"]')).toBeTruthy();
    expect(container.querySelector('a, button, input, select, textarea, [tabindex]')).toBeNull();
    expect(container.querySelector('.ds-slot__fallback')).toBeNull();
  });
});
