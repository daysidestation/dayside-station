// What each panel says when there is nothing behind it: plain words, no error text and no endless placeholder.
import { MantineProvider } from '@mantine/core';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, weather } = vi.hoisted(() => ({ api: vi.fn(), weather: { data: null } }));
vi.mock('../../../lib/api.mjs', async (original) => ({ ...await original(), DaysideAPI: api, daysideApiResponse: api }));
vi.mock('../../../../../__capabilities/screen-host/browser/data.mjs', () => ({ useScreenData: () => weather.data }));
vi.mock('highcharts-react-official', () => ({ default: () => <div data-testid="chart" /> }));
vi.mock('../../../../../__app_modules/media/media-library/browser/menu.mjs', () => ({ MenuStack: () => <div data-testid="menu" /> }));
vi.mock('../../../../../__capabilities/screen-host/browser/overlays.mjs', () => ({ useScreenOverlay: () => ({ overlaySuspendsNavStack: false }) }));

import Weather from '../../../modules/Weather/Weather.jsx';
import WeatherForecast from '../../../modules/Weather/WeatherForecast.jsx';
import Upcoming from '../../../../../__app_modules/household/home/browser/upcoming.mjs';
import EntropyPanel from '../../../../../__app_modules/household/home/browser/entropy/EntropyPanel.jsx';
import Weight from '../../../../../__app_modules/wellness/health/browser/weight-widget.mjs';
import MenuWidget from './MenuWidget.jsx';

const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const says = (text) => expect(screen.getByRole('status')).toHaveTextContent(text);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-22T12:00:00') });
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
  api.mockReset();
  weather.data = null;
});
afterEach(() => vi.useRealTimers());

describe('panels with nothing behind them', () => {
  it.each([['Weather', Weather], ['WeatherForecast', WeatherForecast]])('%s says weather is not connected', async (_name, Widget) => {
    weather.data = {};
    const view = render(<Widget />);
    says('Weather is not connected');
    view.unmount();
    weather.data = null;
    render(<Widget />);
    says('Weather is not connected');
  });

  it('shows a freezing day as a temperature', () => {
    weather.data = { current: { temp: -17.8, feel: -20, code: 0, aqi: 20 }, hourly: [] };
    render(<Weather />);
    expect(screen.getByText('0°')).toBeTruthy();
  });

  it('says when the saved forecast has run out', () => {
    weather.data = { hourly: [{ time: '2026-12-20 10:00:00', temp: 4, precip: 0 }] };
    render(<WeatherForecast />);
    says('No forecast for today');
  });

  it('says there is nothing coming up on an empty calendar', async () => {
    api.mockResolvedValue([]);
    render(<Upcoming />);
    await wait(0);
    says('Nothing coming up');
  });

  it.each([
    ['calendar', Upcoming, {}, 'The calendar is not available right now'],
    ['weight', Weight, {}, 'Weight is not available right now'],
    ['menu', MenuWidget, { source: 'tv' }, 'This menu is not available right now'],
  ])('explains a failed %s load without the error text', async (_name, Widget, props, text) => {
    api.mockRejectedValue(new Error('HTTP 503 {"error":"nope"}'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Widget {...props} />);
    await wait(0);
    says(text);
    expect(document.body.textContent).not.toContain('503');
  });

  it('offers retry after a failed reminders load', async () => {
    api.mockResolvedValue(new Response(null, {status:503}));
    render(<MantineProvider><EntropyPanel /></MantineProvider>);
    await wait(0);
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load reminders');
    expect(screen.getByRole('button', {name:'Retry'})).toBeTruthy();
    expect(document.body.textContent).not.toContain('503');
  });

  it('says so when no weight or reminders exist yet', async () => {
    api.mockResolvedValue([]);
    const view = render(<Weight />);
    await wait(0);
    says('No weight recorded yet');
    view.unmount();
    api.mockResolvedValue(Response.json({ items: [] }, {headers:{'X-Entropy-Source':'personal'}}));
    render(<MantineProvider><EntropyPanel /></MantineProvider>);
    await wait(0);
    says('No reminders are set up');
  });

  it('clears the personal freshness report when a refresh loses access', async () => {
    api.mockResolvedValueOnce(Response.json({ items: [{ id: 'fixture', value: 17 }] }))
      .mockResolvedValueOnce(new Response(null, {status:403}));
    render(<MantineProvider><EntropyPanel /></MantineProvider>);
    await wait(0);
    expect(screen.getByText('17')).toBeTruthy();
    await wait(300_000);
    expect(screen.queryByText('17')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Sign in with a personal account');
  });
});
