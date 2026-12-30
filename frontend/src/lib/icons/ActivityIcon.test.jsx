import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import ActivityIcon from './ActivityIcon.jsx';

afterEach(cleanup);

it.each(['rings', 'ring-improved', 'race', 'glider-score', 'invaders-score', 'reflex-streak', 'chess-level',
  'checkers-level', 'connect-four-level', 'tiles-2048-score', 'tetris-score', 'medallions-bronze', 'medallions-silver', 'medallions-gold',
  'week-met', 'debrief-week', 'piano-practice', 'card-goal', 'story-read', 'book-finished', 'cards-mastered',
  'piano-whole-piece', 'game-variety', 'something-new'])('draws an icon for %s, hidden from screen readers', activity => {
  const { container } = render(<ActivityIcon activity={activity} />);
  expect(container.querySelector('svg')).toBeInTheDocument();
  expect(container.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
});
