import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { DaysideAPI } from '@/lib/api.mjs';
import { notifySessionChange, setSessionUser } from '@/lib/auth.js';
import { LifeUserContext } from '../../hooks/useLifeUser.js';
import { StoryDistiller } from './StoryDistiller.jsx';

vi.mock('@/lib/api.mjs', async importOriginal => ({ ...await importOriginal(), DaysideAPI: vi.fn() }));

const sources = [
  { label: 'Walk', date: '2026-05-03', text: '  Down by the river.\nWe found a shell.  ', path: '/private/path', kind: 'journal' },
  { label: 'Family outing', privateMetadata: 'private' },
];

function open({ member = 'amy', account = 'amy', kind = 'weekly', selected = sources } = {}) {
  setSessionUser(account ? { sub: account } : null);
  const onUse = vi.fn();
  const view = (items, username) => (
    <LifeUserContext.Provider value={{ username }}>
      <StoryDistiller sources={items} kind={kind} onUse={onUse} />
    </LifeUserContext.Provider>
  );
  const { rerender, unmount } = render(view(selected, member));
  return { onUse, unmount, change: (items, username = member) => rerender(view(items, username)) };
}

const button = name => screen.getByRole('button', { name });
const click = name => fireEvent.click(button(name));

afterEach(() => {
  setSessionUser(null);
  DaysideAPI.mockReset();
});

describe('Story draft consent', () => {
  it.each(['response', 'content'])('shows the exact evidence before sending and awaits approval of the %s', async field => {
    DaysideAPI.mockResolvedValue({ [field]: 'I found a shell.', provider: 'fixture' });
    const { onUse } = open();
    click('Draft with AI');
    expect(screen.getByRole('list', { name: 'Selected excerpts' }).textContent).toContain(sources[0].text);
    expect(screen.getByText('2026-05-03', { exact: false })).toBeVisible();
    expect(screen.getByText('Family outing')).toBeVisible();
    expect(screen.getByText(/AI provider/)).toBeVisible();
    expect(DaysideAPI).not.toHaveBeenCalled();
    click('Send to AI');
    expect(await screen.findByText('I found a shell.')).toBeVisible();
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    const [path, body, method] = DaysideAPI.mock.calls[0];
    expect([method, path]).toEqual(['POST', 'api/v1/ai/chat']);
    expect(body.messages[0]).toMatchObject({ role: 'system', content: expect.stringContaining('Weekly') });
    expect(JSON.parse(body.messages[1].content)).toEqual([
      { label: 'Walk', date: '2026-05-03', text: sources[0].text }, { label: 'Family outing' },
    ]);
    expect(JSON.stringify(body)).not.toContain('private');
    expect(onUse).not.toHaveBeenCalled();
    click('Use draft');
    expect(onUse).toHaveBeenCalledWith('I found a shell.');
    expect(screen.queryByText('I found a shell.')).toBeNull();
  });

  it.each([
    { account: null }, { member: 'ben' }, { selected: [{ label: 'Walk', text: '  ' }] },
    { selected: [{ label: 'Walk', text: 'x'.repeat(12000) }] },
  ])('keeps other profiles, empty text and oversized excerpts local', options => {
    open(options);
    expect(button('Draft with AI')).toBeDisabled();
    click('Draft with AI');
    expect(DaysideAPI).not.toHaveBeenCalled();
  });

  it('cancels before sending and discards a draft without using it or rendering returned markup', async () => {
    const { onUse } = open();
    click('Draft with AI');
    click('Cancel');
    expect(DaysideAPI).not.toHaveBeenCalled();
    DaysideAPI.mockResolvedValue({ content: '<img src="/tracking">' });
    click('Draft with AI');
    click('Send to AI');
    await screen.findByText('<img src="/tracking">');
    expect(document.querySelector('img')).toBeNull();
    click('Discard draft');
    expect(onUse).not.toHaveBeenCalled();
  });

  it.each(['selection', 'member', 'account', 'cancel', 'unmount'])('withdraws pending approval on %s', async reason => {
    const reply = Promise.withResolvers();
    DaysideAPI.mockReturnValue(reply.promise);
    const { onUse, change, unmount } = open();
    click('Draft with AI');
    click('Send to AI');
    const { signal } = DaysideAPI.mock.calls[0][3];
    expect(button('Drafting…')).toBeDisabled();
    if (reason === 'selection') change([{ label: 'Walk', text: 'A different walk' }]);
    if (reason === 'member') change(sources, 'ben');
    if (reason === 'account') act(() => { setSessionUser({ sub: 'ben' }); notifySessionChange(); });
    if (reason === 'cancel') click('Cancel');
    if (reason === 'unmount') unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => reply.resolve({ response: 'Stale reply' }));
    expect(screen.queryByText('Stale reply')).toBeNull();
    expect(onUse).not.toHaveBeenCalled();
  });

  it('keeps provider errors private and offers an explicit retry', async () => {
    DaysideAPI.mockRejectedValueOnce({ status: 503, message: 'Private provider details' })
      .mockResolvedValueOnce({ response: 'Another walk' });
    open();
    click('Draft with AI');
    click('Send to AI');
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
    expect(screen.queryByText(/Private provider/)).toBeNull();
    click('Send to AI');
    await screen.findByText('Another walk');
    expect(DaysideAPI).toHaveBeenCalledTimes(2);
  });
});
