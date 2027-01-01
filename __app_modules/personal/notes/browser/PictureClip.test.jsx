import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import PictureClip from './PictureClip.jsx';
import { NotePicture, isNotePicture } from './NotePicture.jsx';
import { deliverNote } from './deliver.js';
import { saysNothing } from './pictureTitle.js';

const ID = 'A1b2c3d4-e5f6-4718-a93a-4b5c6d7e8f90', picture = { data: 'data:image/png;base64,iVBORw0KGgo=', words: 'An open house' };
let calls, pictures, headline;
const answers = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
beforeEach(() => {
  localStorage.clear(); calls = []; pictures = () => answers(201, {}); headline = async () => answers(200, { title: null });
  vi.stubGlobal('fetch', vi.fn(async (address, init = {}) => {
    const { pathname } = new URL(String(address), 'http://localhost');
    if (pathname.endsWith('/pictures/title')) return headline(JSON.parse(init.body));
    if (init.body) calls.push([pathname, JSON.parse(init.body)]);
    if (pathname.includes('/pictures')) return pictures(pathname);
    if (pathname.endsWith('/notebooks')) return answers(200, { notebook: { id: 'inbox' }, notebooks: [{ id: 'inbox', title: 'Inbox' }] });
    return answers(201, { id: 'n' });
  }));
});
afterEach(() => vi.unstubAllGlobals());
const mount = props => {
  const onSave = vi.fn();
  render(<MantineProvider><PictureClip picture={picture} title="Messages" source="https://chat.example/c/9" onSave={onSave} {...props} /></MantineProvider>);
  return onSave;
};

it('keeps the picture first and then the note that shows it, with its page as the source', async () => {
  const onSave = mount();
  expect(calls).toEqual([]);
  fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'Bring *cake*' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  const [entry, name] = onSave.mock.calls[0];
  expect(name).toBe('An open house');
  expect(await deliverNote(entry, ID)).toBeNull();
  const { id } = entry.picture;
  expect(calls.slice(1)).toEqual([['/api/v1/notes/pictures', { id, data: 'iVBORw0KGgo=' }],
    ['/api/v1/notes', { id: ID.replaceAll('-', '').toLowerCase(), title: 'An open house', notebookId: 'inbox', sourceUrl: 'https://chat.example/c/9', body: `![An open house](:/${id})\n\nBring \\*cake\\*` }]]);
  // Pressed again, it is the same picture.
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
  expect(onSave.mock.calls[1][0].picture.id).toBe(id);
});

it('makes no note when the picture is refused, and tries again when the station failed', async () => {
  const onSave = mount({ picture: { ...picture, words: 'an attached image' } });
  expect(screen.getByRole('textbox', { name: 'Title' }).value).toBe('Messages');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  pictures = () => answers(415, {});
  expect(await deliverNote(onSave.mock.calls[0][0], ID)).toMatch(/cannot keep this kind/);
  pictures = () => answers(502, {});
  await expect(deliverNote(onSave.mock.calls[0][0], ID)).rejects.toMatchObject({ status: 502 });
  expect(calls.some(([path]) => path === '/api/v1/notes')).toBe(false);
});

it('takes the headline the station reads in it, also when Save is pressed first', async () => {
  let answer;
  headline = vi.fn(() => new Promise(done => { answer = () => done(answers(200, { title: 'Miller Open House 8 Jan 4:30pm' })); }));
  const onSave = mount();
  await waitFor(() => expect(headline).toHaveBeenCalledWith({ data: 'iVBORw0KGgo=' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(onSave).not.toHaveBeenCalled();
  answer();
  await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
  expect(onSave.mock.calls[0][0]).toMatchObject({ title: 'Miller Open House 8 Jan 4:30pm', body: expect.stringMatching(/^!\[Miller Open House 8 Jan 4:30pm\]/) });
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Title' }).value).toBe('Miller Open House 8 Jan 4:30pm'));
});

it('leaves a title alone that the person typed, and does not wait for another', async () => {
  let answer;
  headline = vi.fn(() => new Promise(done => { answer = () => done(answers(200, { title: 'Other' })); }));
  const onSave = mount();
  await waitFor(() => expect(headline).toHaveBeenCalled());
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Mine' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSave.mock.calls[0]?.[0].title).toBe('Mine'));
  answer();
  await waitFor(() => expect(screen.queryByLabelText('Reading the picture')).toBeNull());
  expect(screen.getByRole('textbox', { name: 'Title' }).value).toBe('Mine');
});

it('does without a headline when the station has none to give', async () => {
  headline = async () => { throw new TypeError('offline'); };
  const onSave = mount();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSave.mock.calls[0]?.[0].title).toBe('An open house'));
});

it('knows a description that says nothing', () => {
  expect(['', 'Image', 'IMG_1234.jpg', 'an attached image', 'Attached photo', 'image attachment', 'Photo.'].map(saysNothing)).not.toContain(false);
  expect(['An open house', 'Photo of the new kitchen', 'attached house plan'].map(saysNothing)).not.toContain(true);
});

it('says so when there is no picture', () => {
  mount({ picture: null });
  expect(screen.getByRole('alert').textContent).toMatch(/could not be taken/);
  expect(screen.queryByRole('button')).toBeNull();
});

it('shows a kept picture in a note, and says when it is not there', async () => {
  const id = 'c'.repeat(32);
  expect([`:/${id}`, ':/x', 'https://a.example/b.png', undefined].map(isNotePicture)).toEqual([true, false, false, false]);
  pictures = path => (path.endsWith(id) ? new Response(new Blob(['x'], { type: 'image/png' })) : answers(404, {}));
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue();
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:kept');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const { unmount } = render(<><NotePicture src={`:/${id}`} alt="Here" /><NotePicture src={`:/${'d'.repeat(32)}`} alt="Gone" /></>);
  await waitFor(() => expect(screen.getByAltText('Here').getAttribute('src')).toBe('blob:kept'));
  await screen.findByText('Picture not available: Gone');
  unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:kept');
});

it('retires a save awaiting the old picture title after replacement', async () => {
  const gate = Promise.withResolvers(), onSave = vi.fn();
  headline = vi.fn().mockReturnValueOnce(gate.promise).mockResolvedValue(answers(200, {}));
  const view = data => <MantineProvider><PictureClip picture={{ ...picture, data }} onSave={onSave} /></MantineProvider>;
  const { rerender } = render(view(picture.data));
  await waitFor(() => expect(headline).toHaveBeenCalled());
  fireEvent.click(screen.getByText('Save'));
  rerender(view(picture.data + 'new'));
  gate.resolve(answers(200, { title: 'Old' }));
  await waitFor(() => expect(screen.queryByLabelText('Reading the picture')).toBeNull());
  expect(onSave).not.toHaveBeenCalled();
});
