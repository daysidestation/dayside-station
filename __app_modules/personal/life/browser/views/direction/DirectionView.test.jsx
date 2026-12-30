import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DirectionProvider, DirectionView, useDirectionDirty, useDirectionSearch } from './DirectionView.jsx';
import { LifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useLifePlan } from '../../hooks/useLifePlan.js';
import { blankEntry, books, importBook, exportBook } from './workbook.mjs';

vi.mock('../../hooks/useLifePlan.js', () => ({ useLifePlan: vi.fn() }));

beforeEach(() => {
  useLifePlan.mockReset().mockReturnValue({ plan: { purpose: { statement: 'Understand the world.' } } });
});

function Probe() {
  const dirty = useDirectionDirty();
  const results = useDirectionSearch('Orchard');
  return <div>{dirty ? 'Unsaved' : 'Clean'} {results.length}</div>;
}

function page(moduleId, allowed = [moduleId], member = 'a') {
  return <MemoryRouter><LifeFeatures.Provider value={{ enabled: id => allowed.includes(id) }}>
    <DirectionProvider key={member}><Probe /><DirectionView moduleId={moduleId} /></DirectionProvider>
  </LifeFeatures.Provider></MemoryRouter>;
}
const field = label => screen.getByLabelText(label);
const type = (label, value) => fireEvent.change(field(label), { target: { value } });
const click = label => fireEvent.click(screen.getByRole('button', { name: label }));

describe('Personal workbooks', () => {
  it.each(Object.entries(books))('round trips %s with earlier states and multiline prose', (id, book) => {
    const entry = { ...blankEntry(book), date: '2026-04-07', subject: 'Orchard', body: 'One\n---\nTwo' };
    if (book.date) entry.until = '2027-04-07';
    const entries = [[entry, { ...entry, date: '2025-05-17', subject: 'Pears' }]];
    const file = exportBook(id, entries);
    expect(importBook(id, file)).toEqual(entries);
    expect(importBook(id, file.replaceAll('\n', '\r\n'))).toEqual(entries);
    expect(() => importBook(id, file.replace('2025-05-17', '2025-02-29'))).toThrow();
  });

  it('preserves a draft across module navigation, keeps dated revisions and clears it on member switch', () => {
    const pageRender = render(page('portrait'));
    type(books.portrait.subject, 'Orchard');
    expect(screen.getByText('Unsaved 0')).toBeInTheDocument();
    pageRender.rerender(page('vision'));
    expect(field(books.vision.subject)).toHaveValue('');
    pageRender.rerender(page('portrait'));
    expect(field(books.portrait.subject)).toHaveValue('Orchard');
    click('Add portrait');
    click('Revise');
    type(books.portrait.subject, 'Orchard in spring');
    click('Keep revision');
    expect(screen.getByText('Earlier versions (1)')).toBeInTheDocument();
    expect(screen.getByText('Unsaved 1')).toBeInTheDocument();
    expect(useLifePlan).not.toHaveBeenCalled();
    pageRender.rerender(page('vision'));
    expect(screen.getByText('Unsaved 0')).toBeInTheDocument();
    pageRender.rerender(page('portrait', ['portrait'], 'b'));
    expect(screen.getByText('Clean 0')).toBeInTheDocument();
    expect(field(books.portrait.subject)).toHaveValue('');
  });

  it('keeps the workbook in place while enabled plan sources load and refresh', () => {
    const view = () => page('portrait', ['portrait', 'purpose', 'values']);
    const refetch = vi.fn();
    useLifePlan.mockReturnValue({ plan: null, loading: true, refetch });
    const { rerender, container } = render(view());
    const title = screen.getByRole('heading', { name: 'From your plan' });
    const input = field(books.portrait.subject);
    type(books.portrait.subject, 'Orchard');
    expect(container.querySelectorAll('.ds-slot--loading .life-action')).toHaveLength(2);
    const plan = { purpose: { statement: 'Understand the world.' } };
    useLifePlan.mockReturnValue({ plan, loading: false, refetch });
    rerender(view());
    const purpose = screen.getByText('Understand the world.');
    useLifePlan.mockReturnValue({ plan, loading: false, error: 'Offline', refetch });
    rerender(view());
    expect(title).toBeInTheDocument();
    expect(input).toHaveValue('Orchard');
    expect(purpose).toBeVisible();
    expect(container.querySelector('.ds-skeleton')).toBeNull();
    click('Retry');
    expect(refetch).toHaveBeenCalledOnce();
  });

  it('only renders the enabled live plan links and never sends worksheet edits to the plan', () => {
    render(page('portrait', ['portrait', 'purpose']));
    expect(screen.getByText('Understand the world.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Purpose' })).toHaveAttribute('href', '/life/plan');
    expect(screen.getAllByRole('link')).toHaveLength(1);
    type(books.portrait.subject, 'Orchard');
    click('Add portrait');
    expect(screen.getByText('Understand the world.')).toBeInTheDocument();
  });

  it('refuses files for a different module and will not overwrite an unsaved draft', async () => {
    render(page('projects'));
    const content = exportBook('portrait', [[{ ...blankEntry(books.portrait), date: '2026-12-01', subject: 'Orchard' }]]);
    fireEvent.change(field('Choose a workbook'), { target: { files: [{ size: content.length, text: async () => content }] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Projects Markdown');
    type(books.projects.subject, 'New path');
    expect(screen.getByRole('button', { name: 'Open file' })).toBeDisabled();
    click('Cancel');
    expect(screen.getByRole('button', { name: 'Open file' })).toBeEnabled();
  });

  it('closes a local file and removes its contents from search without affecting other modules', async () => {
    render(page('portrait', ['portrait', 'timeline']));
    const entry = { ...blankEntry(books.portrait), date: '2026-05-16', subject: 'Orchard', interests: 'Pears' };
    const content = exportBook('portrait', [[entry]]);
    fireEvent.change(field('Choose a workbook'), { target: { files: [{ size: content.length, text: async () => content }] } });
    expect(await screen.findByRole('link')).toHaveAttribute('href', '/life/log/2026-05-16');
    expect(screen.getByText('Clean 1')).toBeInTheDocument();
    click('Close file');
    expect(screen.getByText('Clean 0')).toBeInTheDocument();
    expect(field(books.portrait.subject)).toHaveValue('');
  });

  it('ignores a file that finishes reading after a new draft starts in another visit', async () => {
    const request = Promise.withResolvers();
    const view = render(page('portrait'));
    fireEvent.change(field('Choose a workbook'), { target: { files: [{ size: 400, text: () => request.promise }] } });
    view.rerender(page('projects'));
    view.rerender(page('portrait'));
    type(books.portrait.subject, 'New draft');
    const entry = { ...blankEntry(books.portrait), date: '2026-04-01', subject: 'Orchard' };
    await act(async () => request.resolve(exportBook('portrait', [[entry]])));
    expect(field(books.portrait.subject)).toHaveValue('New draft');
  });
});
