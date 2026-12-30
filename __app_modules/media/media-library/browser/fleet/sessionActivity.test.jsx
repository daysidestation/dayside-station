// @vitest-environment dayside-dom
import React from 'react';
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { ActivityView } from './ActivityView.jsx';
import { sessionActivity } from './sessionActivity.js';

const session = { sessionId: 's', state: 'playing', position: 102, currentItem: { contentId: 'x:1', title: 'A small tune', duration: 250 }, config: {} };
const text = snapshot => render(<MantineProvider><ActivityView snapshot={snapshot} /></MantineProvider>).container.textContent;

it('reads a session in the words of every other activity', () => {
  expect(text(sessionActivity(session))).toContain('A small tune · playing · 1:42 of 4:10');
  expect(sessionActivity({ ...session, currentItem: null })).toBeNull();
});

it('stands still when nobody hears from the player', () => {
  const kept = sessionActivity(session, { still: true });
  expect(kept.activities[0].progress[0].advancing).toBe(false);
  expect(text(kept)).toContain('A small tune · 1:42 of 4:10');
});
