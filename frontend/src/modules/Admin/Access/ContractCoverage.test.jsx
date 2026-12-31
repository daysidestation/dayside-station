import React from 'react';
import { expect, test } from 'vitest';
import { render } from '@testing-library/react';
import ContractCoverage from './ContractCoverage.jsx';

test('renders every result for one variant with its owner and next action only', () => {
  const id = 'nfc.household~map';
  const dimensions = { registration: 'confirmed', implementation: 'missing', identity: 'confirmed', IAM: 'failing',
    documentation: 'missing', publication: 'missing', validation: 'inapplicable', sandbox: 'expired',
    discoverability: 'confirmed', compatibility: 'confirmed', editorial: 'missing' };
  const report = { byId: { [id]: { owner: '__capabilities/device-dispatch', dimensions, reviewer: 'PRIVATE_CANARY' },
    'nfc.household~read': { owner: 'PRIVATE_CANARY' } } };
  const { container, rerender } = render(<ContractCoverage report={report} id={id} />);
  for (const [key, value] of Object.entries(dimensions)) {
    const row = [...container.querySelectorAll('tr')].find(tr => tr.cells[0].textContent.toLowerCase() === key.toLowerCase());
    expect(row.cells[1].textContent.toLowerCase()).toBe(value);
    if (value === 'missing') expect(row.cells[2].textContent.length).toBeGreaterThan(8);
  }
  expect(container.textContent).toContain('__capabilities/device-dispatch');
  expect(container.textContent).not.toContain('PRIVATE_CANARY');
  rerender(<ContractCoverage id={id} />);
  expect(container.textContent).toMatch(/unavailable/i);
});
