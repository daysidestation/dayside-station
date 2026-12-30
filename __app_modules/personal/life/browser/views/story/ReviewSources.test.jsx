import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { notifySessionChange, setSessionUser } from '@/lib/auth.js';
import { LifeFeatures } from '../../hooks/useLifeFeatures.js';
import { LifeUserContext } from '../../hooks/useLifeUser.js';
import { useReviews } from '../../hooks/useReviews.js';
import { ReviewSources } from './ReviewSources.jsx';

vi.mock('../../hooks/useReviews.js', () => ({ useReviews: vi.fn() }));

const date = '2024-02-29';
const period = { start: date, end: '2024-03-02', zone: 'UTC' };
const first = { id: 'private-id-1', question: 'How was winter?', status: 'sealed', period };
const second = { ...first, id: 'private-id-2', question: 'What changed?' };
const draft = { ...first, id: 'draft-id', question: 'Unfinished', status: 'draft' };
const api = { load: vi.fn(), moments: vi.fn(), save: vi.fn(), seal: vi.fn(), followUp: vi.fn() };
const refresh = vi.fn();
const display = vi.fn(items => <p>{items.map(item => item.text).join(', ')}</p>);
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const source = (source, key) => ({ context: 'lifelog', source, date, key });
const kept = ref => ({ ref, label: 'Original caption', kept: 'yes' });
const note = { context: 'notes', key: 'private-note', date };
const calendar = source('calendar', 'private-calendar');
const map = source('location-waypoints', 'private-map');

function panel(member = 'reader', disabled = []) {
  return <LifeUserContext.Provider value={{ username: member }}>
    <LifeFeatures.Provider value={{ enabled: id => !disabled.includes(id) }}>
      <ReviewSources renderItems={display} />
    </LifeFeatures.Provider>
  </LifeUserContext.Provider>;
}

beforeEach(() => {
  setSessionUser({ sub: 'reader' });
  useReviews.mockReturnValue({ reviews: [draft, first, second], status: 'ready', refresh, api });
});
afterEach(() => {
  setSessionUser(null);
  for (const fn of [api.moments, api.save, api.seal, api.followUp]) expect(fn).not.toHaveBeenCalled();
  vi.resetAllMocks();
});

describe('Review sources for a story', () => {
  it('opens only an explicitly chosen sealed review and returns just corrected captions and eligible authored excerpts', async () => {
    const privateRefs = [note, source('journalist', 'journal'), source('notes', 'note'), map];
    const gone = source('fitness', 'gone');
    const dropped = source('work', 'dropped');
    api.load.mockResolvedValue({ unavailable: [1], review: {
      ...first, decisions: [{ text: 'Private decision' }], letter: { text: 'Private letter' },
      materials: [
        { ...kept(calendar), correction: ' Better caption ', raw: 'Private' }, kept(gone),
        { ...kept(dropped), kept: 'no' }, { ...kept(source('gmail', 'unset')), kept: 'unset' },
        ...privateRefs.map(kept),
      ],
      responses: [
        { basis: 'memory', text: 'Private baseline' },
        { basis: 'evidence', text: 'Author observation', materialRef: calendar },
        { basis: 'added', text: 'Another moment', occurredOn: date },
        { basis: 'added', text: 'Undated', occurredOn: '2024-02-30' },
        { basis: 'evidence', text: 'Personal finding' },
        ...[...privateRefs, gone, dropped].map(materialRef => ({ basis: 'evidence', text: 'Sensitive', materialRef })),
      ],
    } });
    render(panel('reader', ['map']));
    expect(screen.queryByText('Unfinished')).toBeNull();
    expect(screen.getByRole('button', { name: /How was winter/ })).toHaveTextContent('Mar 1, 2024');
    expect(api.load).not.toHaveBeenCalled();
    click(/How was winter/);
    expect(await screen.findByText(/Better caption/)).toBeVisible();
    expect(api.load).toHaveBeenCalledExactlyOnceWith(first.id);
    const items = display.mock.lastCall[0];
    expect(new Set(items.map(item => item.key)).size).toBe(5);
    expect(JSON.stringify(items)).not.toMatch(/private|original|sensitive|winter/i);
    expect(items.map(({ key, ...item }) => item)).toEqual([
      { kind: 'review', label: 'Kept · Calendar', text: 'Better caption', date },
      { kind: 'review', label: 'What mattered', text: 'Author observation', date },
      { kind: 'review', label: 'Moment you added', text: 'Another moment', date },
      { kind: 'review', label: 'Moment you added', text: 'Undated' },
      { kind: 'review', label: 'What mattered', text: 'Personal finding' },
    ]);
  });

  it('ignores a late response when the selection changes', async () => {
    let finish;
    api.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ review: { ...second, materials: [kept(map)] } });
    render(panel());
    click(/How was winter/);
    click(/What changed/);
    expect(await screen.findByText('Original caption')).toBeVisible();
    await act(async () => finish({ review: { ...first, responses: [{ basis: 'added', text: 'Stale' }] } }));
    expect(screen.queryByText('Stale')).toBeNull();
    expect(screen.getByRole('button', { name: /What changed/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps other profiles and disabled reviews out of the reader, including an account change during a load', async () => {
    const { rerender } = render(panel('child'));
    rerender(panel('reader', ['review']));
    expect(useReviews).not.toHaveBeenCalled();
    let finish;
    api.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    rerender(panel());
    click(/How was winter/);
    act(() => { setSessionUser({ sub: 'other' }); notifySessionChange(); });
    await act(async () => finish({ review: { ...first, materials: [kept(calendar)] } }));
    expect(display).not.toHaveBeenCalled();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('retries a failed or invalid load and offers no excerpts from drafts or unavailable items', async () => {
    api.load.mockRejectedValueOnce(new Error('private error'))
      .mockResolvedValueOnce({ review: { ...draft, materials: [kept(calendar)] } })
      .mockResolvedValueOnce({ review: { ...first, materials: [kept(calendar)] }, unavailable: [0] });
    render(panel());
    click(/How was winter/);
    expect(await screen.findByRole('alert')).not.toHaveTextContent('private error');
    click('Retry');
    await screen.findByRole('alert');
    click('Retry');
    expect(await screen.findByText(/No available moments/)).toBeVisible();
    expect(display).not.toHaveBeenCalled();
  });
});
