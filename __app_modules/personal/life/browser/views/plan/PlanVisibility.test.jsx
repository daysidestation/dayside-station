import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { LifeFeatures } from '../../hooks/useLifeFeatures.js';
import { PurposeView } from './PurposeView.jsx';
import { QualitiesView } from './QualitiesView.jsx';
import { CeremonyConfig } from './CeremonyConfig.jsx';

vi.mock('../../hooks/useLifePlan.js', () => ({
  useLifePlan: () => ({ plan: { qualities: [] }, loading: false }),
  useCeremonyConfig: () => ({ ceremonies: {
    unit_capture: { enabled: true }, unit_intention: { enabled: false }, era_vision: { enabled: true }, season_alignment: { enabled: true },
  } }),
}));

function page(component, allowed) {
  return <MantineProvider><MemoryRouter><LifeFeatures.Provider value={{ enabled: id => allowed.includes(id) }}>
    {component}
  </LifeFeatures.Provider></MemoryRouter></MantineProvider>;
}

describe('Plan navigation', () => {
  it('omits coaching when disabled while keeping purpose editing available', () => {
    const view = render(page(<PurposeView />, ['purpose']));
    expect(screen.getByRole('button', { name: 'Edit purpose' })).toBeEnabled();
    expect(screen.queryByText(/coach/i)).toBeNull();
    view.rerender(page(<QualitiesView />, ['qualities']));
    expect(screen.queryByText(/coach/i)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    view.rerender(page(<QualitiesView />, ['qualities', 'portrait']));
    expect(screen.getByRole('link')).toHaveAttribute('href', '/life/self');
  });

  it('offers a direct start only for enabled check-ins that have a working flow', () => {
    render(page(<CeremonyConfig />, ['ceremonies']));
    expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '/life/ceremony/unit_capture', '/life/ceremony/season_alignment', '/life/ceremony/era_vision',
    ]);
  });
});
