import React from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import Weather from './Weather.jsx';
import WeatherForecast from './WeatherForecast.jsx';

it.each([Weather, WeatherForecast])('%s settles immediately without a configured source', Widget => {
  const {container} = render(<Widget />);
  expect(screen.getByRole('status').textContent).toContain('Weather is not connected');
  expect(container.querySelector('.ds-skeleton')).toBeNull();
});

it.each([{}, {temp:null}, {temp:''}, {temp:'invalid'}])('rejects incomplete current conditions %j', current => {
  render(<Weather weatherData={{current}} />);
  expect(screen.getByRole('status').textContent).toContain('Weather is not connected');
});

it('shows zero Celsius without inventing an air quality reading', () => {
  const {container} = render(<Weather weatherData={{current:{temp:0}}} />);
  expect(screen.getByText('32°')).toBeTruthy();
  expect(container.textContent).not.toContain('NaN');
  expect(screen.queryByRole('img',{name:'Air Quality'})).toBeNull();
});
