import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup, act } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fixture from '../../../../../shared/contracts/content-segments/__fixtures__/1995.model.json';
import preludes from '../../../../../shared/contracts/content-segments/__fixtures__/preludes.model.json';

const calls = [];
let putReply = null;
let foldersFail = false;
const recording = (model = fixture) => ({
  model, contentId: 'plex:457910', title: '1995 Christmas with the Tabernacle Choir', kinds: ['introduction', 'song', 'speech'],
  versions: { sidecar: 'sv1', work: 'wv1' }, sharedBy: [], chapters: [], duration: 2290,
});
let current = recording();
const FOLDERS = { folders: [
  { folder: 'christmas/tabernacle', recordings: [{ file: '1995-christmas.yml', title: '1995 Christmas', contentId: 'plex:457910', segments: 11, confidence: { verified: 0, derived: 5, guessed: 6, other: 0 }, readOnly: null }] },
  { folder: 'sibelius', recordings: [{ file: 'symphony-5.yml', title: 'Symphony No. 5', contentId: 'plex:1', segments: 3, confidence: { verified: 3, derived: 0, guessed: 0, other: 0 }, readOnly: 'work missing' }] },
] };
vi.mock('../../../lib/api.mjs', () => ({
  DaysideAPI: async (path, body, method = 'GET') => {
    calls.push({ path, body, method });
    if (path.includes('/folders')) { if (foldersFail) throw new Error('HTTP 403'); return FOLDERS; }
    if (path.includes('/peaks')) return { state: 'pending' };
    if (path.includes('/recording') && method === 'PUT') { if (putReply) return putReply(body); return recording(body.model); }
    if (path.includes('/recording')) return current;
    if (path.includes('/versions')) return { versions: [{ id: '2026-12-07/120000-000', at: '2026-12-07T12:00:00', segments: 11, confidence: { verified: 0, derived: 5, guessed: 6, other: 0 } }] };
    if (path.includes('/restore')) return recording();
    throw new Error(`unexpected ${path}`);
  },
}));
vi.mock('../../../../../__app_modules/media/media-library/browser/playback.mjs', () => ({ default: () => <div data-testid="player" /> }));
const { previewStore } = await import('../../../../../__app_modules/media/media-library/browser/content-filter/adminWorkspace.mjs');
const { markStore } = await import('../shared/media/markStore.js');
const { ContentSegmentsLibrary, ContentSegmentsEditor } = await import('./ContentSegmentsAdmin.jsx');

const EDIT = '/admin/content/segments/edit?folder=christmas%2Ftabernacle&file=1995-christmas.yml';
const show = (at = EDIT) => render(
  <MantineProvider><MemoryRouter initialEntries={[at]}><Routes>
    <Route path="/admin/content/segments" element={<ContentSegmentsLibrary />} />
    <Route path="/admin/content/segments/edit" element={<ContentSegmentsEditor />} />
  </Routes></MemoryRouter></MantineProvider>,
);
const press = (key, init = {}) => fireEvent.keyDown(document.body, { key, ...init });
let now = 0;
const rows = () => document.querySelectorAll('[data-row-id]');
const row = (id) => document.querySelector(`[data-row-id="${id}"]`);
const puts = () => calls.filter((c) => c.method === 'PUT');
const leavesOfSent = (root) => root.flatMap((n) => (n.type === 'group' ? leavesOfSent(n.children) : [n]));
// Live editing: an edit saves itself a second after the last change.
const autosaved = (n = 1) => waitFor(() => expect(puts()).toHaveLength(n), { timeout: 3000 });

beforeEach(() => {
  cleanup(); calls.length = 0; putReply = null; current = recording(); now = 0; markStore.set(null);
  vi.spyOn(previewStore, 'currentTime').mockImplementation(() => now);
  vi.spyOn(previewStore, 'playSpan').mockImplementation(() => {});
  vi.spyOn(previewStore, 'seekTo').mockImplementation(() => {});
  vi.spyOn(previewStore, 'jumpToCue').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('Content Segments library', () => {
  it('lists each folder as a shelf with its recordings, how far they are checked, and a read-only reason', async () => {
    show('/admin/content/segments');
    expect(await screen.findByRole('heading', { name: /Tabernacle/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Sibelius' })).toBeTruthy();
    const first = screen.getByRole('link', { name: '1995 Christmas' }).closest('[data-recording]');
    expect(first.querySelector('[data-confidence]').textContent).toBe('11');
    expect(first.querySelector('[data-confidence]').dataset.confidence).toBe('0 / 5 / 6');
    expect(within(first).getByText('6 to check')).toBeTruthy();
    expect(within(first).getByRole('img').getAttribute('aria-label')).toBe('5 one signal, 6 guessed of 11');
    expect(screen.getByText('Read only: work missing')).toBeTruthy();
    expect(screen.getByRole('link', { name: '1995 Christmas' }).getAttribute('href')).toBe(EDIT);
  });
});

describe('Content Segments editor', () => {
  it('renders 11 rows in 5 groups', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    expect(document.querySelectorAll('[data-group-id]')).toHaveLength(5);
    expect(within(screen.getByRole('listbox')).getByText('Opening')).toBeTruthy();
  });

  it('O with the clock at 397.254 sets row 2\'s end to 397.25 and marks it dirty', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s1'));
    now = 397.254;
    press('o');
    expect(row('s1').getAttribute('data-end')).toBe('397.25');
    expect(row('s1').getAttribute('data-dirty')).toBe('true');
    expect(row('s0').getAttribute('data-dirty')).toBe('false');
  });

  it('an edit saves itself a second later: PUT with the model and its versions, no Save button', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    fireEvent.click(row('s1'));
    now = 397.254; press('o');
    expect(screen.getByRole('status').textContent).toBe('Saving soon…');
    await autosaved();
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^All changes saved/));
    const put = puts()[0];
    expect(put.path).toContain('/recording?folder=christmas%2Ftabernacle&file=1995-christmas.yml');
    expect(put.body.versions).toEqual({ sidecar: 'sv1', work: 'wv1' });
    const leaf = put.body.model.root[0].children[1];
    expect(leaf).toMatchObject({ id: 's1', end: 397.25, handSet: true });
  });

  it('a 409 changed shows the banner and keeps the edit', async () => {
    putReply = () => { const e = new Error('HTTP 409: Conflict - {"code":"changed"}'); e.status = 409; throw e; };
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s1'));
    now = 397.254; press('o');
    expect(await screen.findByText('Changed elsewhere. Reload to see it; your edits are still here.', {}, { timeout: 3000 })).toBeTruthy();
    expect(row('s1').getAttribute('data-dirty')).toBe('true');
    expect(row('s1').getAttribute('data-end')).toBe('397.25');
  });

  it('a 409 shared-work names the other files', async () => {
    putReply = () => { const e = new Error('HTTP 409'); e.status = 409; e.body = { code: 'shared-work', sharedBy: ['a/b', 'c/d'] }; throw e; };
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s1'));
    now = 397.254; press('o');
    expect(await screen.findByText('This work is shared with a/b, c/d; times can change here, but adding, removing or grouping must be done in the work file.', {}, { timeout: 3000 })).toBeTruthy();
  });

  it('I, O, Enter with nothing in hand adds a row and focuses the name', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    now = 2283; press('i');
    expect(markStore.get()).toBe(2283);
    now = 2289.5; press('o');
    press('Enter');
    await waitFor(() => expect(rows()).toHaveLength(12));
    const name = screen.getByLabelText('Name');
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(markStore.get()).toBeNull();
    // A new segment has no name yet: the save waits for one, and says why on its row.
    expect(screen.getByRole('status').textContent).toBe('Not saved: fix the marked row');
    expect(screen.getByText('A segment needs a name.')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 1300));
    expect(puts()).toHaveLength(0);
  });

  it('a read-only recording disables Save and every edit, with the reason in the header', async () => {
    current = recording({ ...fixture, readOnly: 'work missing' });
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    expect(screen.getByText('Read only: work missing')).toBeTruthy();
    fireEvent.click(row('s1'));
    now = 397.254; press('o');
    expect(row('s1').getAttribute('data-end')).toBe('398.6');
    expect(screen.getByRole('status').textContent).toBe('Not editable');
    expect(screen.getByLabelText('Name').disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Delete segment' }).disabled).toBe(true);
  });

  it('Shift-click selects a run and Group asks for a title', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s4'));
    fireEvent.click(row('s5'), { shiftKey: true });
    expect(row('s4').getAttribute('aria-selected')).toBe('true');
    expect(row('s5').getAttribute('aria-selected')).toBe('true');
    expect(row('s3').getAttribute('aria-selected')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Group 2' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Group title'), { target: { value: 'Birds and angels' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Group' }));
    await waitFor(() => expect(within(screen.getByRole('listbox')).getByText('Birds and angels')).toBeTruthy());
    expect(document.querySelectorAll('[data-group-id]')).toHaveLength(6);
  });

  it('Delete asks first, then removes the segment', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s8'));
    press('Delete');
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete segment' }));
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(row('s8')).toBeNull();
  });

  it('deleting a group\'s last segment says the group goes too; another segment does not', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s8'));
    press('Delete');
    expect((await screen.findByRole('dialog')).textContent).toContain('and the group "Jingle Bells", which would be left empty');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(row('s3'));
    press('Delete');
    await waitFor(() => expect(screen.getByRole('dialog').textContent).not.toContain('left empty'));
  });

  it('a shared work: Add, Delete, Group and Ungroup are off from the start, with the reason shown', async () => {
    current = { ...recording(), sharedBy: ['other/folder/2001.yml'] };
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    expect(screen.getByText('This work is shared with other/folder/2001.yml; times can change here, but adding, removing or grouping must be done in the work file.')).toBeTruthy();
    fireEvent.click(row('s1'));
    expect(screen.getByRole('button', { name: 'Delete segment' }).disabled).toBe(true);
    expect(within(document.querySelector('.cs-side__bar')).getByRole('button', { name: /Add segment/ }).disabled).toBe(true);
    screen.getAllByRole('button', { name: 'Ungroup' }).forEach((b) => expect(b.disabled).toBe(true));
    press('Delete');
    expect(screen.queryByRole('dialog')).toBeNull();
    // Times still change.
    now = 390;
    press('o');
    await waitFor(() => expect(row('s1').getAttribute('data-dirty')).toBe('true'));
  });

  it('a group title is renamed in place: Enter keeps it, Esc drops it', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(screen.getByRole('button', { name: 'Rename Carols' }));
    const input = screen.getByRole('textbox', { name: 'Group title' });
    fireEvent.change(input, { target: { value: 'Esc drops me' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(within(screen.getByRole('listbox')).getByText('Carols')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('All changes saved');
    fireEvent.click(screen.getByRole('button', { name: 'Rename Carols' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Group title' }), { target: { value: 'Carols of the season' } });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Group title' }), { key: 'Enter' });
    expect(within(screen.getByRole('listbox')).getByText('Carols of the season')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Saving soon…');
    await autosaved();
    expect(puts()[0].body.model.root[1].title).toBe('Carols of the season');
  });

  it('Rename is off on a read-only recording', async () => {
    current = recording({ ...fixture, readOnly: 'inline parts' });
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    expect(screen.getByRole('button', { name: 'Rename Carols' }).disabled).toBe(true);
  });

  it('a 400 unsupported shows the server\'s sentence, not the raw reply', async () => {
    putReply = () => {
      const body = { code: 'unsupported', error: 'spans are not a block list' };
      const e = new Error(`HTTP 400: Bad Request - ${JSON.stringify(body)}`); e.status = 400; e.body = body; throw e;
    };
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s1'));
    now = 390;
    press('o');
    expect(await screen.findByText('Not saved: spans are not a block list', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByText(/HTTP 400/)).toBeNull();
  });

  it('Ctrl+Z undoes an edit not yet saved; Ctrl+Shift+Z puts it back', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s1'));
    now = 397.254; press('o');
    expect(row('s1').getAttribute('data-end')).toBe('397.25');
    await act(async () => { press('z', { ctrlKey: true }); });
    expect(row('s1').getAttribute('data-end')).toBe('398.6');
    await act(async () => { press('z', { ctrlKey: true, shiftKey: true }); });
    expect(row('s1').getAttribute('data-end')).toBe('397.25');
  });

  it('History lists earlier versions and Restore puts one back', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(screen.getByRole('button', { name: /History/ }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText('11 segments')).toBeTruthy());
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' })); });
    const post = calls.find((c) => c.method === 'POST' && c.path.includes('/restore'));
    expect(post.body).toEqual({ id: '2026-12-07/120000-000', versions: { sidecar: 'sv1', work: 'wv1' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a gap shows in the list with Add segment, which fills it', async () => {
    const shrunk = JSON.parse(JSON.stringify(fixture));
    shrunk.root[0].children[1].end = 250;
    current = recording(shrunk);
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    expect(screen.getByText(/^Nothing marked 4:10\.0–6:41\.1/)).toBeTruthy();
    fireEvent.click(within(document.querySelector('.cs-gap')).getByRole('button', { name: /Add segment/ }));
    await waitFor(() => expect(rows()).toHaveLength(12));
    const added = [...rows()][2];
    expect(added.getAttribute('data-end')).toBe('401.1');
    expect(previewStore.jumpToCue).toHaveBeenLastCalledWith({ in: 250 });
  });

  it('S splits the segment in hand at the playhead; V marks it checked', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s1'));
    now = 300; press('s');
    await waitFor(() => expect(rows()).toHaveLength(12));
    expect(row('s1').getAttribute('data-end')).toBe('300');
    document.activeElement?.blur(); // the split focuses the new segment's name
    fireEvent.click(row('s0'));
    press('v');
    expect(row('s0').querySelector('[data-conf]').getAttribute('data-conf')).toBe('verified');
  });

  it('a right-click on a segment opens its menu', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.contextMenu(row('s2'), { clientX: 50, clientY: 60 });
    const item = await screen.findByRole('menuitem', { name: /Mark as checked/ });
    fireEvent.click(item);
    await waitFor(() => expect(row('s2').querySelector('[data-conf]').getAttribute('data-conf')).toBe('verified'));
  });

  it('Esc in the name field keeps the segment in hand', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s1'));
    const name = screen.getByLabelText('Name');
    name.focus();
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(document.activeElement).not.toBe(name);
    expect(row('s1').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByLabelText('Name')).toBeTruthy();
  });

  it('after a save that adds a segment earlier in play order, the hand stays on the same piece', async () => {
    // The server numbers segments by play order (s<i>): the added one shifts every later id by one.
    putReply = (body) => { const m = JSON.parse(JSON.stringify(body.model)); let i = 0; const walk = (ns) => { ns.filter((n) => n.type === 'segment').forEach((n) => { n.id = `s${i}`; n.origin = i; i += 1; }); ns.filter((n) => n.type === 'group').forEach((g) => walk(g.children)); }; walk(m.root); return recording(m); };
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    now = 165; press('i');
    now = 167; press('o');
    press('Enter');
    await waitFor(() => expect(rows()).toHaveLength(12));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Interlude' } });
    fireEvent.click(row('s5'));
    expect(screen.getByLabelText('Name').value).toBe('O Tannenbaum');
    await autosaved();
    await waitFor(() => expect(row('s11')).not.toBeNull());
    expect(row('s6').getAttribute('aria-selected')).toBe('true');
    expect(row('s5').getAttribute('aria-selected')).toBe('false');
    expect(screen.getByLabelText('Name').value).toBe('O Tannenbaum');
    expect(document.querySelector('[data-edge="In"]').textContent).toBe('16:17.30');
    expect(document.querySelector('[data-edge="Out"]').textContent).toBe('19:28.70');
  });

  it('Delete segment waits while a save is in flight', async () => {
    let answer;
    putReply = (body) => new Promise((r) => { answer = () => r(recording(body.model)); });
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s1'));
    now = 397.254; press('o');
    await autosaved();
    expect(screen.getByRole('button', { name: 'Delete segment' }).disabled).toBe(true);
    await act(async () => { answer(); });
    expect(screen.getByRole('button', { name: 'Delete segment' }).disabled).toBe(false);
  });

  it('P plays the cut in hand', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s2'));
    press('p');
    expect(previewStore.playSpan).toHaveBeenCalledWith(401.1, 570.9);
  });

  it('Tab goes to the next cut and plays from just before it; Shift+Tab goes back', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    fireEvent.click(row('s1'));
    press('Tab');
    expect(row('s2').className).toContain('is-hand');
    expect(previewStore.jumpToCue).toHaveBeenLastCalledWith({ in: 401.1 });
    press('PageDown');
    expect(row('s3').className).toContain('is-hand');
    press('Tab', { shiftKey: true });
    expect(row('s2').className).toContain('is-hand');
  });

  it('Tab with nothing in hand takes the first cut after the playhead', async () => {
    show();
    await waitFor(() => expect(rows()).toHaveLength(11));
    now = 500;
    press('Tab');
    expect(row('s3').className).toContain('is-hand');
    expect(previewStore.jumpToCue).toHaveBeenLastCalledWith({ in: 574.5 });
  });

  it('a start-timed recording: boundaries are shared, so an out point moves the next piece\'s start', async () => {
    current = { ...recording(preludes), duration: 2450 };
    show();
    await waitFor(() => expect(rows()).toHaveLength(24));
    expect(screen.getByText('Start points: each piece ends where the next one begins')).toBeTruthy();
    fireEvent.click(row('s1'));
    now = 180.5; press('o');
    expect(row('s1').getAttribute('data-end')).toBe('180.5');
    await waitFor(() => expect(row('s2').getAttribute('data-dirty')).toBe('true'));
    // The in point may move earlier than the old boundary (into the previous piece, not past its start).
    now = 40; press('i');
    expect(row('s0').getAttribute('data-end')).toBe('40');
    await autosaved();
    const sent = leavesOfSent(puts()[0].body.model.root);
    expect(sent.slice(0, 3).map((l) => [l.start, l.end])).toEqual([[0, 40], [40, 180.5], [180.5, 246]]);
    expect(sent[2].handSet).toBe(true);
  });
});

describe('a load that fails', () => {
  it('offers a retry that loads the recordings', async () => {
    foldersFail = true;
    show('/admin/content/segments');
    const retry = await screen.findByRole('button', { name: 'Retry' });
    foldersFail = false;
    fireEvent.click(retry);
    expect(await screen.findByText('Symphony No. 5')).toBeTruthy();
  });

  it('says so when the address names no recording', () => {
    show('/admin/content/segments/edit');
    expect(screen.getByText('Open a recording from the Content Segments list.')).toBeTruthy();
  });
});
