import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

const chartProps = vi.hoisted(() => []);
vi.mock('../../player/useFitnessModule.js', () => ({
  default: () => ({ collapseSidebar: () => {}, expandSidebar: () => {}, sidebarCollapsed: false, registerLifecycle: () => {} }),
}));
vi.mock('../../player/FitnessSidebar.jsx', () => ({ default: React.forwardRef(() => <div data-testid="sidebar" />) }));
vi.mock('../CameraViewApp/index.jsx', () => ({ default: () => null }));
vi.mock('../FitnessChart/index.jsx', () => ({ default: (props) => { chartProps.push(props); return <div data-testid="chart" />; } }));
vi.mock('../../shared/integrations/index.js', () => ({ FullscreenVitalsOverlay: () => null }));

import FitnessSessionApp from './FitnessSessionApp.jsx';

describe('FitnessSessionApp', () => {
  it('hides the chart focus legend in fullscreen, where the vitals overlay already shows everyone', () => {
    const { container } = render(<FitnessSessionApp />);
    expect(chartProps.at(-1).showFocusLegend).toBe(true);
    fireEvent.click(container.querySelector('.fitness-session-app__main'));
    expect(chartProps.at(-1).showFocusLegend).toBe(false);
  });
});
