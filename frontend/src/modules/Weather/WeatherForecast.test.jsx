import React from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import WeatherForecast from './WeatherForecast.jsx';

it.each([null, {}, [null], [{temp:0}], [{time:new Date(Date.now()+3600000).toISOString(), temp:null}],
  [{time:new Date(Date.now()+40*3600000).toISOString(), temp:20}]].map(value => [value]))('settles an undrawable forecast %j', hourly => {
  const {container} = render(<WeatherForecast weatherData={{hourly}} />);
  expect(screen.getByRole('status')).toBeTruthy();
  expect(container.querySelector('.ds-skeleton')).toBeNull();
});
