import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { medicalSeries } from './medicalSeries.js';
import { MedicalView } from './MedicalView.jsx';

const apiMock = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...args) => apiMock(...args) }));

it('removes a deleted reading from a replacement Medical view when its acknowledgement arrives', async () => {
  const removal = Promise.withResolvers();
  const reading = { id: 'one', date: '2026-09-05', value: 60, note: 'Earlier reading' };
  let metrics = [{ metric: 'resting_hr', readings: [reading], latest: reading }];
  apiMock.mockImplementation((path, _body, method) => {
    if (method === 'DELETE') return removal.promise.then(() => { metrics = []; });
    return Promise.resolve({ metrics });
  });
  vi.stubGlobal('confirm', () => true);
  try {
    const mount = () => render(<MantineProvider><MedicalView /></MantineProvider>);
    const first = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Resting Heart Rate on 2026-09-05, 60' }));
    expect(apiMock).toHaveBeenCalledWith('api/v1/health/medical/one', {}, 'DELETE');
    first.unmount();
    mount();
    await screen.findByText('Earlier reading');
    await act(async () => removal.resolve());
    expect(await screen.findByText('No medical readings yet')).toBeVisible();
  } finally { vi.unstubAllGlobals(); }
});

it('admits one delete per reading, then exposes an explicit retry after refusal', async () => {
  const firstDelete = Promise.withResolvers();
  const first = { id: 'one', date: '2026-09-05', value: 60, note: 'Earlier reading' };
  const second = { id: 'two', date: '2026-09-06', value: 62, note: 'Later reading' };
  const metrics = [{ metric: 'resting_hr', readings: [first, second], latest: second }];
  const confirmMock = vi.fn(() => true);
  let deleteCount = 0;
  apiMock.mockReset().mockImplementation((_path, _body, method) => {
    if (method === 'DELETE') {
      deleteCount += 1;
      return deleteCount === 1 ? firstDelete.promise : Promise.resolve({ removed: true });
    }
    return Promise.resolve({ metrics });
  });
  vi.stubGlobal('confirm', confirmMock);
  try {
    render(<MantineProvider><MedicalView /></MantineProvider>);
    const deleteFirst = await screen.findByRole('button', { name: 'Delete Resting Heart Rate on 2026-09-05, 60' });
    const deleteSecond = screen.getByRole('button', { name: 'Delete Resting Heart Rate on 2026-09-06, 62' });

    fireEvent.click(deleteFirst);
    fireEvent.click(deleteFirst);
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(apiMock.mock.calls.filter(([, , method]) => method === 'DELETE')).toHaveLength(1);
    expect(deleteSecond).toBeEnabled();

    await act(async () => firstDelete.reject(new Error('write refused')));
    expect(await screen.findByRole('alert')).toHaveTextContent('write refused');
    expect(deleteFirst).toBeEnabled();

    fireEvent.click(deleteFirst);
    await act(async () => {});
    expect(confirmMock).toHaveBeenCalledTimes(2);
    expect(apiMock.mock.calls.filter(([, , method]) => method === 'DELETE')).toHaveLength(2);
  } finally { vi.unstubAllGlobals(); }
});

it('identifies the latest reading once with its date and units and offers familiar metric examples', async () => {
  const reading = { id: 'paired', value: 120, value2: 80, date: '2026-11-01', unit: 'mmHg' };
  apiMock.mockReset().mockResolvedValue({ metrics: [{ metric: 'bp', latest: reading, readings: [reading], unit: 'mmHg' }] });
  render(<MantineProvider><MedicalView /></MantineProvider>);
  const latest = await screen.findByText('Latest');
  expect(latest.parentElement).toHaveTextContent('2026-11-01');
  expect(screen.getAllByText('120/80 mmHg')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Add reading' }));
  expect(await screen.findByPlaceholderText(/blood pressure/i)).toBeVisible();
  expect(document.querySelector('.mantine-NumberInput-control')).toBeNull();
});

it('keeps glucose units separate and BP paired across the inclusive calendar window', () => {
  const date = '2026-12-26';
  const groups = [
    { metric: 'glucose', unit: 'mg/dL', readings: [
      { date, value: 5.4, unit: 'mmol/L' },
      { date, value: null },
      { date: '2026-12-27', value: 99 },
      { date: '2026-12-19', value: 100 },
      { date: '2026-12-20', value: 98 },
    ] },
    { metric: 'bp', unit: 'mmHg', readings: [{ date, value: 120, value2: 80 }] },
  ];
  const glucose = { metric: 'glucose', days: 7 };
  expect(medicalSeries(groups, { ...glucose, unit: 'mg/dL' }, date)).toEqual([{ date: '2026-12-20', value: 98 }]);
  expect(medicalSeries(groups, { ...glucose, unit: 'mmol/L' }, date)).toEqual([{ date, value: 5.4 }]);
  expect(medicalSeries(groups, { metric: 'bp', unit: 'mmHg' }, date)).toEqual([{ date, value: 120, value2: 80 }]);
});
