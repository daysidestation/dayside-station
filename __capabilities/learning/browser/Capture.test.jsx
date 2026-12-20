// @vitest-environment dayside-dom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { Capture, BeatView } from './public.mjs';
afterEach(cleanup);
it('opens the private queue and requires corrected question review without uploading the scan', async () => {
  const client = { view: async () => 'data:image/jpeg;base64,AA==', crop: vi.fn() };
  let draft = {
    beats: [],
    pendingCards: [{ scan: 's', id: 'c', number: 1, text: 'POLL Why?\nA. Rain\nB. Sun\nKEY C' }],
  };
  function Harness() {
    const [doc, set] = React.useState(draft);
    return (
      <Capture
        client={client}
        draft={doc}
        onChange={(changes) => set((draft = { ...doc, ...changes }))}
      />
    );
  }
  render(<Harness />);
  expect(await screen.findByText(/Check question/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Transcription'), {
    target: { value: draft.pendingCards[0].text.replace('KEY C', 'KEY B') },
  });
  const button = screen.getByText('Add slide');
  expect(button.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/I checked/));
  fireEvent.click(button);
  await waitFor(() => expect(draft.beats[0].answerKey).toBe(1));
  expect(draft.pendingCards).toEqual([]);
  expect(client.crop).not.toHaveBeenCalled();
  const { container } = render(<BeatView beat={{ ...draft.beats[0], narration: '/audio' }} />);
  expect(container.querySelector('audio').getAttribute('src')).toBe('/audio');
});

it('queues phone results in order, restores after interruption and resets crop confirmation', async () => {
  const items = [
    { scan: 'a', id: 'marked', number: 1, text: 'Tree' },
    { scan: 'b', id: 'plain', number: 2, text: '' },
  ];
  const client = {
    scan: async () => ({ items }),
    view: async () => 'data:image/jpeg;base64,AA==',
    crop: vi.fn(async () => '/api/v1/learning/images/art'),
  };
  let saved = { beats: [] };
  function Editor() {
    const [draft, setDraft] = React.useState(saved);
    return (
      <Capture
        draft={draft}
        client={client}
        onChange={(changes) => setDraft((saved = { ...draft, ...changes }))}
      />
    );
  }
  const first = render(<Editor />);
  const input = screen.getByLabelText('Take photo');
  expect(input.getAttribute('capture')).toBe('environment');
  fireEvent.change(input, { target: { files: [new File(['photo'], 'cards.jpg')] } });
  await screen.findByDisplayValue('Tree');
  fireEvent.change(screen.getByLabelText('Transcription'), { target: { value: 'Oak' } });
  first.unmount();
  render(<Editor />);
  expect(await screen.findByDisplayValue('Oak')).toBeTruthy();
  await screen.findByAltText('Private full scan');
  fireEvent.click(screen.getByLabelText(/Keep drawing/));
  const alt = screen.getByLabelText('Audience image description');
  expect(alt.value).toBe('');
  fireEvent.change(alt, { target: { value: 'Oak' } });
  fireEvent.click(screen.getByLabelText(/I checked/));
  fireEvent.change(screen.getByRole('slider'), { target: { value: '50' } });
  expect(screen.getByText('Add slide').disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/I checked/));
  fireEvent.click(screen.getByText('Add slide'));
  await waitFor(() =>
    expect(saved.beats).toEqual([
      {
        id: 'marked',
        use: 'image@1',
        with: { src: '/api/v1/learning/images/art', alt: 'Oak' },
        references: [],
      },
    ]),
  );
  expect(saved.pendingCards).toEqual([items[1]]);
  expect(client.crop).toHaveBeenCalledWith({ scan: 'a', confirmed: true, end: 50 });
});
it('replaces a marked drawing with fresh approved alt text and keeps edits made during crop', async () => {
  const old = {
    id: 'card',
    use: 'image@1',
    with: { src: '/old', alt: 'Tree' },
    narration: '/voice',
  };
  let saved = {
    objective: 'Before',
    beats: [old],
    pendingCards: [{ scan: 'again', number: 1, id: 'card', text: 'Oak\nKFY B' }],
  };
  let resolve;
  const client = {
    view: async () => 'data:image/jpeg;base64,AA==',
    crop: () => new Promise((r) => (resolve = r)),
  };
  function Editor() {
    const [draft, set] = React.useState(saved);
    const update = (changes) => set((saved = { ...draft, ...changes }));
    return (
      <>
        <button onClick={() => update({ objective: 'After' })}>Edit objective</button>
        <Capture draft={draft} client={client} onChange={update} />
      </>
    );
  }
  render(<Editor />);
  await screen.findByAltText('Private full scan');
  fireEvent.click(screen.getByLabelText(/Replace this slide/));
  fireEvent.click(screen.getByLabelText(/Keep drawing/));
  const alt = screen.getByLabelText('Audience image description');
  expect(alt.value).toBe('');
  fireEvent.change(alt, { target: { value: 'Tree' } });
  fireEvent.click(screen.getByLabelText(/I checked/));
  fireEvent.change(alt, { target: { value: 'Oak' } });
  expect(screen.getByText('Replace slide').disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/I checked/));
  fireEvent.click(screen.getByText('Replace slide'));
  fireEvent.click(screen.getByText('Edit objective'));
  resolve('/new');
  await waitFor(() => expect(saved.pendingCards).toEqual([]));
  expect(saved.objective).toBe('After');
  expect(saved.beats[0]).toMatchObject({
    id: 'card',
    narration: '/voice',
    with: { src: '/new', alt: 'Oak' },
  });
  expect(JSON.stringify(saved.beats)).not.toContain('KFY');
});
it.each(['audio@1', 'video@1'])('avoids competing autoplay for %s', (use) => {
  const { container } = render(
    <BeatView autoPlay beat={{ use, id: 'voice', with: { src: '/clip' }, narration: '/voice' }} />,
  );
  expect(container.querySelectorAll('[autoplay]')).toHaveLength(1);
});
it('disables labels for placement sheets', () => {
  render(<Capture client={{}} draft={{ beats: [] }} onChange={() => {}} />);
  fireEvent.change(screen.getByLabelText('Paper'), { target: { value: 'placement' } });
  expect(screen.getByLabelText('Print field labels').disabled).toBe(true);
});
