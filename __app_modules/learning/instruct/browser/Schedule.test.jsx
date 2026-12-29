import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Grid } from './Schedule.jsx';

it('numbers unnamed activities within their own lesson, as the Library does', () => {
  const activity = (slotId, section) => ({ slotId, section, provider: 'instruct.prompt', config: { instructions: slotId } });
  const plans = [
    { id: 'one', title: 'One', activities: [activity('a'), activity('b', 'Warm-up'), activity('c')] },
    { id: 'two', title: 'Two', activities: [activity('d'), activity('e')] },
  ];
  const occurrence = (key, plan) => ({ key, planId: plan.id, position: 1, effectiveDate: key, originalDate: key,
    rows: plan.activities.map(item => ({ slotId: item.slotId, selection: 0, reason: 'repeat' })) });
  render(<Grid materials={[]} edit={() => {}}
    preview={{ plans, occurrences: [occurrence('2026-01-01', plans[0]), occurrence('2026-01-08', plans[1])] }} />);
  const names = within(screen.getByRole('table')).getAllByRole('rowheader').map(cell => cell.textContent);
  expect(names).toEqual(['Activity 1', 'Warm-up', 'Activity 3', 'Activity 1', 'Activity 2']);
});
