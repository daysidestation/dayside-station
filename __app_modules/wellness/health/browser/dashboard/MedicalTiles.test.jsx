import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MedicalTile, MedicalTilesProvider } from './MedicalTiles.jsx';

const api = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));

const date = '2026-12-26';
const tiles = [
  { type: 'medicalTrend', metric: 'glucose', unit: 'mg/dL', days: 30 },
  { type: 'medicalTrend', metric: 'bp', unit: 'mmHg', days: 30 },
  { type: 'medicalReadings', metrics: ['glucose', 'bp'] },
];

function dashboard(enabled, width = 300) {
  return <MantineProvider>
    <MedicalTilesProvider enabled={enabled}>
      {tiles.map((tile, index) => <MedicalTile key={index} tile={tile}
        frame={{ width, wide: false, visible: enabled }} session={{ date, today: date }} />)}
    </MedicalTilesProvider>
  </MantineProvider>;
}

it('shares one medical read across two trends and a filtered list and refreshes after adding', async () => {
  const glucose = { metric: 'glucose', unit: 'mg/dL', readings: [] };
  const metrics = [
    glucose,
    { metric: 'bp', unit: 'mmHg', readings: [{ id: 'bp', date, value: 120, value2: 80 }] },
    { metric: 'custom', readings: [{ id: 'other', date, value: 1 }] },
  ];
  api.mockReset().mockImplementation(async (_, body, method) => {
    if (method === 'POST') glucose.readings.push({ id: 'new', ...body });
    return { metrics };
  });
  const view = render(dashboard(false));
  expect(api).not.toHaveBeenCalled();
  view.rerender(dashboard(true));
  expect(await screen.findAllByText('120/80 mmHg')).toHaveLength(2);
  expect(screen.queryByText('custom')).toBeNull();
  expect(api.mock.calls.map(([path]) => path)).toEqual(['api/v1/health/medical']);
  fireEvent.click(screen.getByRole('button', { name: 'Add reading' }));
  fireEvent.change(await screen.findByPlaceholderText(/blood pressure/i), { target: { value: 'glucose' } });
  fireEvent.change(screen.getByLabelText('Value'), { target: { value: '98' } });
  fireEvent.change(screen.getByLabelText(/Date/), { target: { value: date } });
  view.rerender(dashboard(true, 180));
  fireEvent.click(screen.getByRole('button', { name: 'Save reading' }));
  expect(await screen.findAllByText('98 mg/dL')).toHaveLength(2);
  expect(api.mock.calls.map(([, , method]) => method)).toEqual(['GET', 'POST', 'GET']);
});

it('plots both pressure values without connecting across gaps and keeps historical metrics in the full list', async () => {
  api.mockReset().mockResolvedValue({ metrics: [
    { metric: 'bp', unit: 'mmHg', readings: [
      { id: 'first', date: '2026-12-22', value: 122, value2: 82 },
      { id: 'second', date: '2026-12-23', value: 121, value2: 81 },
      { id: 'third', date, value: 120, value2: 80 },
    ] },
    { metric: 'custom', readings: [{ id: 'other', date, value: 1 }] },
  ] });
  render(<MantineProvider>
    <MedicalTilesProvider enabled>
      <MedicalTile tile={tiles[1]} frame={{ visible: true, width: 160 }} session={{ date }} />
      <MedicalTile tile={{ type: 'medicalReadings' }} frame={{ visible: true }} session={{ date }} />
    </MedicalTilesProvider>
  </MantineProvider>);
  await screen.findByText('custom');
  const chart = screen.getByRole('region', { name: 'Blood Pressure' });
  expect(chart).toHaveTextContent('120/80 mmHg');
  expect(chart.querySelectorAll('circle')).toHaveLength(6);
  expect(chart.querySelectorAll('line')).toHaveLength(2);
});
