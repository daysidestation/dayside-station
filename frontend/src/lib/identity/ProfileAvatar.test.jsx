import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import ProfileAvatar from './ProfileAvatar.jsx';

const house = '/api/v1/static/img/users/user?w=96';

it('shows the house picture, never letters, for a person without an id', () => {
  const { container } = render(<ProfileAvatar name="Taylor Example" />);
  expect(container.querySelector('img').getAttribute('src')).toBe(house);
  expect(container.textContent).toBe('');
});

it('falls back to the house picture when a portrait fails, and tries the next person\'s own', () => {
  const { rerender, container } = render(<ProfileAvatar id="guest" name="Guest" />);
  fireEvent.error(screen.getByAltText('Guest'));
  expect(container.querySelector('img').getAttribute('src')).toBe(house);
  expect(container.textContent).toBe('');
  rerender(<ProfileAvatar id="sam" name="Sam Sample" />);
  expect(screen.getByAltText('Sam Sample').getAttribute('src')).toContain('/sam');
});

it('leaves a plain disc without letters when even the house picture is missing', () => {
  const { container } = render(<ProfileAvatar name="Taylor Example" />);
  fireEvent.error(container.querySelector('img'));
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('.piano-avatar')).toBeTruthy();
  expect(container.textContent).toBe('');
});
