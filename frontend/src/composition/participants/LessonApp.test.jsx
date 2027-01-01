import React from 'react';
import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const begin = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock('./participantLaunchClient.js', () => ({ participantLaunchClient: { begin } }));
vi.mock('./participantBrowserRegistry.js', () => ({ LessonItemExperience: () => null }));
vi.mock('./ItemExperience.js', () => ({ itemExperienceProps: () => ({}) }));
import LessonApp from './LessonApp.jsx';

it('asks for a lesson, and starts nothing, when the address names none', () => {
  render(<LessonApp />);
  expect(screen.getByText(/No lesson was chosen/)).toBeTruthy();
  expect(begin).not.toHaveBeenCalled();
});

it('opens the lesson the address names', () => {
  render(<LessonApp lessonPath="tides/one" />);
  expect(screen.getByRole('status', { name: 'Opening lesson' }).querySelector('.ds-skeleton')).toBeTruthy();
  expect(begin.mock.calls[0][0].target.path).toBe('tides/one');
});
