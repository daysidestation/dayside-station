import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import InstructLesson from './InstructLesson.jsx';

vi.mock('../../../../../__capabilities/playback/browser/player/renderers/paged/useBoxSize.js', () => ({
  useBoxSize: () => [() => {}, { width: 480, height: 720 }, null],
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const question = {
  kind: 'room', index: 1, total: 2, revision: 4, poll: { status: 'open', count: 0 },
  beat: { id: 'c2', use: 'choice@1', response: 'each', with: { prompt: 'Which freezes?', options: ['Water', 'Fire'] } },
};

it('resumes the pending answer', async () => {
  const gradeWrites = vi.fn();
  const pages = [1, 2, 3].map(index => ({ index, url: '/api/v1/proxy/komga/page/book/' + index,
    width: 1200, height: 1800, label: 'Page ' + index, description: 'Example page ' + index }));
  const fetch = vi.fn(async () => Response.json({ title: 'Science', totalPages: 3, pages }));
  vi.stubGlobal('fetch', fetch);
  render(<MantineProvider><InstructLesson view={question} name="Sam" direct={gradeWrites} /></MantineProvider>);
  click('Water');
  const armed = screen.getByRole('button', { pressed: true });
  click('Open reference');
  fireEvent.change(await screen.findByLabelText('Content ID'), { target: { value: 'komga:book' } });
  fireEvent.change(screen.getByLabelText('Page'), { target: { value: '2' } });
  click('Show reference');
  await screen.findByText('Page 2 of 3');
  fireEvent.keyDown(window, { key: '+' });
  await waitFor(() => expect(document.querySelector('[style*="scale("]')?.style.transform).toContain('scale(1.5)'));
  click('Return to lesson');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('button', { pressed: true })).toBe(armed);
  expect(screen.getByText('Which freezes?')).toBeTruthy();
  expect(gradeWrites).not.toHaveBeenCalled();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/v1/content/manifest/komga/book']);
  fireEvent.click(armed);
  expect(gradeWrites).toHaveBeenCalledWith({ type: 'vote', choice: 0 });
});

it('leaves the card revealed without recording a rating when video playback fails', async () => {
  const direct = vi.fn();
  const face = text => ({ blocks: [{ type: 'text', text }] });
  const view = { kind: 'cards', index: 1, total: 3, card: { id: 'c2', front: face('Nile'), back: face('River') } };
  render(<MantineProvider><InstructLesson view={view} direct={direct} name="Sam" /></MantineProvider>);
  click('Show answer');
  click('Open reference');
  fireEvent.change(await screen.findByLabelText('Reference type'), { target: { value: 'video' } });
  fireEvent.change(screen.getByLabelText('Content ID'), { target: { value: 'plex:123' } });
  click('Show reference');
  fireEvent.error(document.querySelector('video'));
  expect(screen.getByRole('alert').textContent).toMatch(/unavailable/);
  click('Return to lesson');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByText('River')).toBeTruthy();
  expect(direct).not.toHaveBeenCalled();
  click('Got it');
  expect(direct).toHaveBeenCalledWith({ type: 'rate', rating: 'good', cardId: 'c2' });
});

it('says why the slide buttons are off for an observer', () => {
  const view = { kind: 'room', index: 0, total: 2, beat: { id: 'b1', use: 'text@1', with: { text: 'Ice' } } };
  const { rerender } = render(<MantineProvider><InstructLesson view={view} name="Sam" /></MantineProvider>);
  expect(screen.getByRole('button', { name: 'Next slide' }).closest('fieldset').disabled).toBe(true);
  expect(screen.getByText('Watching only. The person directing this lesson has the controls.')).toBeTruthy();
  rerender(<MantineProvider><InstructLesson view={view} name="Sam" paused /></MantineProvider>);
  expect(screen.getByText('Lesson paused. Resume it to use these controls.')).toBeTruthy();
  rerender(<MantineProvider><InstructLesson view={view} name="Sam" direct={() => {}} /></MantineProvider>);
  expect(screen.queryByText(/Watching only|Lesson paused/)).toBeNull();
});
