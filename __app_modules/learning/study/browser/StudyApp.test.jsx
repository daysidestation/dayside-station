// @vitest-environment dayside-dom
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import StudyApp from './StudyApp.jsx';

it('identifies Study in the browser and branded header', () => {
  render(<StudyApp />);
  expect(document.title).toBe('Study | Dayside Station');
  const title = screen.getByRole('heading', { level: 1, name: 'Dayside Study' });
  expect(title.querySelector('img').getAttribute('src')).toBe('/icon.svg');
  expect(screen.getByRole('button', { name: 'Appearance' })).toBeTruthy();
  expect(screen.getByText('Study is coming soon')).toBeTruthy();
});
