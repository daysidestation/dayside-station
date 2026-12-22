import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';

let due = false;
const seenUsername = vi.fn();
vi.mock("../../hooks/useReviewDue.js", () => ({ useReviewDue: (username) => { seenUsername(username); return due; } }));
vi.mock("../../hooks/useLifeUser.js", () => ({ useLifeUsername: () => 'member' }));
import { ReviewDueCard } from "./ReviewDueCard.jsx";

const show = () => render(<MantineProvider><MemoryRouter><ReviewDueCard /></MemoryRouter></MantineProvider>);

describe('ReviewDueCard', () => {
  it('renders nothing when no follow-up is due', () => {
    due = false;
    show();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByText(/follow-up/i)).not.toBeInTheDocument();
    expect(seenUsername).toHaveBeenCalledWith('member');
  });

  it('links to the Review tab when a follow-up is due, with no review named in the link', () => {
    due = true;
    show();
    expect(screen.getByText('A review follow-up is ready.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Review' })).toHaveAttribute('href', '/life/review');
  });
});
