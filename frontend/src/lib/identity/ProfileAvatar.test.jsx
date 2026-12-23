import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import ProfileAvatar from './ProfileAvatar.jsx';

it('tries the next person\'s portrait after one fails', () => {
  const { rerender, container } = render(<ProfileAvatar id="guest" name="Guest" />);
  fireEvent.error(screen.getByAltText('Guest'));
  expect(container.querySelector('img')).toBeNull();
  rerender(<ProfileAvatar id="olive" name="Olive Oyl" />);
  expect(screen.getByAltText('Olive Oyl').getAttribute('src')).toContain('/olive');
});
