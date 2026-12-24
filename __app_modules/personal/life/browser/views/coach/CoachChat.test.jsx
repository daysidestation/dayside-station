import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import CoachChat from './CoachChat.jsx';

it('offers prompts about goals in an empty conversation, and drafts the one that is chosen', async () => {
  render(<MantineProvider><CoachChat userId="robin" /></MantineProvider>);
  expect(await screen.findByText(/Talk over your goals/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Which goal needs my attention this week?' }));
  await waitFor(() => expect(screen.getByRole('textbox').value).toBe('Which goal needs my attention this week?'));
});
