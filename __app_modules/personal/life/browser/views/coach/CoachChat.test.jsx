import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import CoachChat from './CoachChat.jsx';
import { LifeFeatures } from '../../hooks/useLifeFeatures.js';

it('offers prompts about goals in an empty conversation, and drafts the one that is chosen', async () => {
  render(<MantineProvider><CoachChat userId="robin" /></MantineProvider>);
  expect(await screen.findByText(/What’s on your mind/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Which goal needs my attention this week?' }));
  await waitFor(() => expect(screen.getByRole('textbox').value).toBe('Which goal needs my attention this week?'));
});

it('limits topics to enabled tools and keeps the draft when changing topics', async () => {
  render(<MantineProvider>
    <LifeFeatures.Provider value={{ enabled: id => ['coach', 'journal'].includes(id) }}>
      <CoachChat userId="river" />
    </LifeFeatures.Provider>
  </MantineProvider>);
  expect(screen.queryByRole('button', { name: 'Goals' })).toBeNull();
  const question = 'Ask me one question at a time about my day';
  fireEvent.click(await screen.findByRole('button', { name: question }));
  await waitFor(() => expect(screen.getByRole('textbox').value).toBe(question));
  fireEvent.change(screen.getByRole('combobox', { name: 'Topic' }), { target: { value: 'coach' } });
  expect(screen.getByRole('button', { name: 'Help me name the decision I’m putting off' })).toBeTruthy();
  expect(screen.getByRole('textbox').value).toBe(question);
});
