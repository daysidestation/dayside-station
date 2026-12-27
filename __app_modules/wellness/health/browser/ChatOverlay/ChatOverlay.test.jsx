import { useState } from 'react';
import { CoachLauncher } from '../dashboard/CoachLauncher.jsx';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ChatOverlay } from "./index.jsx";
import { DismissStackProvider } from '@/lib/ui';

function r(ui) { return render(<MantineProvider defaultColorScheme="dark"><DismissStackProvider>{ui}</DismissStackProvider></MantineProvider>); }

describe('ChatOverlay', () => {
  it('aria-hidden when closed', () => {
    r(<ChatOverlay open={false} onClose={vi.fn()} userId="kc">child</ChatOverlay>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('aria-hidden=false when open', () => {
    r(<ChatOverlay open={true} onClose={vi.fn()} userId="kc">child</ChatOverlay>);
    expect(screen.getByRole('dialog', { name: 'Health Coach' })).toBeInTheDocument();
  });

  it('Esc closes', async () => {
    const onClose = vi.fn();
    r(<ChatOverlay open={true} onClose={onClose} userId="kc">child</ChatOverlay>);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('scrim click closes', () => {
    const onClose = vi.fn();
    r(<ChatOverlay open={true} onClose={onClose} userId="kc">child</ChatOverlay>);
    fireEvent.click(document.querySelector('.ds-sheet__scrim'));
    expect(onClose).toHaveBeenCalled();
  });

  it('labels the conversation', () => {
    r(<ChatOverlay open={true} onClose={vi.fn()} userId="user_1">x</ChatOverlay>);
    expect(screen.getByRole('dialog', { name: 'Health Coach' })).toBeInTheDocument();
  });
});


function Launcher({ blocked }) {
  const [open, show] = useState(false);
  return <CoachLauncher open={open} onOpen={() => show(true)} onClose={() => show(false)} blocked={blocked}>
    <input aria-label="Ask a question" />
  </CoachLauncher>;
}
it('returns focus on Escape and reopens with Ctrl+K', async () => {
  r(<Launcher />);
  const trigger = screen.getByRole('button', { name: /Coach/ });
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByRole('dialog', { name: 'Health Coach' })).toBeVisible();
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(trigger).toHaveFocus());
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
});
it('leaves the keyboard to an active recording', () => {
  r(<Launcher blocked />);
  fireEvent.keyDown(document, { key: 'k', metaKey: true });
  expect(screen.queryByRole('button', { name: /Coach/ })).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(fireEvent.keyDown(document, { key: 'Escape' })).toBe(true);
});

it('will not launch over an existing sheet from the document hotkey', () => {
  r(<><Launcher /><ChatOverlay open onClose={vi.fn()}>Other conversation</ChatOverlay></>);
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
});
