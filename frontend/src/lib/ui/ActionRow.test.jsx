import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { ActionRow, MainAction } from './ActionRow.jsx';

const show = (ui) => render(<MantineProvider>{ui}</MantineProvider>);

test('one main action, its other ways under the arrow, the rest under More', () => {
  const [read, here, archive] = [vi.fn(), vi.fn(), vi.fn()];
  show(<ActionRow
    main={<MainAction label="Read on your Mac" icon="cast" onClick={read} othersLabel="Other ways to read"
      others={[{ label: 'Read here', onSelect: here }, null, { label: 'Open in browser', href: 'https://example.test/a' }]} />}
    more={[{ label: 'Archive', onSelect: archive }]} />);
  expect(screen.getAllByRole('button')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Read on your Mac' }));
  expect(read).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Other ways to read' }));
  expect(screen.getByRole('menuitem', { name: 'Open in browser' })).toHaveAttribute('rel', 'noopener noreferrer');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Read here' }));
  expect(here).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }));
  expect(archive).toHaveBeenCalledOnce();
});

test('no arrow and no More with nothing under them; a link opens a new tab', () => {
  show(<ActionRow main={<MainAction label="Open in browser" href="https://example.test/a" others={[null]} />} more={[false]} />);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByRole('link', { name: 'Open in browser' })).toHaveAttribute('target', '_blank');
});

test('room for other words widens the button and is never read out', () => {
  show(<ActionRow main={<MainAction label="Read" icon="notebook" roomFor="Continue reading" />} />);
  const button = screen.getByRole('button', { name: 'Read' });
  expect(button.querySelector('[aria-hidden="true"].ds-main-action__room')).toHaveTextContent('Continue reading');
  expect(button.querySelector('.ds-main-action__label')).toHaveTextContent(/^Read$/);
});
