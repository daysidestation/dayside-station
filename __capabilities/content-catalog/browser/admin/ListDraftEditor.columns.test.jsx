import React from 'react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ListDraftEditor from './ListDraftEditor.jsx';
import { clearCache } from '../lib/siblingsCache.js';
import { DATE_COLUMN_WIDTH } from './dateWindow.js';

vi.mock('./CapabilityWarning.jsx', () => ({ CapabilityWarning: () => null }));
vi.mock('./ImagePickerModal.jsx', () => ({ default: () => null }));

// Counts how often each cell value is rendered, to check that an edit in one
// row leaves the other rows alone.
const renders = vi.hoisted(() => new Map());
vi.mock('./catalogContentInfo.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useCatalogContentInfo: (value, picked) => {
      renders.set(value, (renders.get(value) || 0) + 1);
      return actual.useCatalogContentInfo(value, picked);
    },
  };
});

const logged = vi.hoisted(() => []);
vi.mock('../../../../frontend/src/lib/logging/singleton.js', () => {
  const logger = {
    info: (event, data) => logged.push({ event, data }),
    debug: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger,
  };
  return { getChildLogger: () => logger };
});

const list = {
  sections: [{
    uid: 's1',
    title: 'Rows',
    items: [
      { uid: 'row-a', title: 'Row A', play: { contentId: 'src:item/1' } },
      { uid: 'row-b', title: 'Row B', play: { contentId: 'src:item/2' } },
    ],
  }],
};

const columns = [
  { key: 'd1', label: 'Jan 4' },
  { key: 'd2', label: 'Jan 11', current: true },
];

const titles = { 'src:item/1': 'Item One', 'src:item/2': 'Item Two', 'src:item/3': 'Item Three' };

// Row A holds item 1 in every column; row B holds item 2 then item 3.
function cellFor(item, column) {
  if (item.uid === 'row-a') return { value: 'src:item/1', active: true };
  return { value: column.key === 'd1' ? 'src:item/2' : 'src:item/3', active: true };
}

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const path = new URL(url, location.origin).pathname;
    const match = path.match(/^\/api\/v1\/info\/src\/(.*)$/);
    if (match?.[1].startsWith('gone')) return Response.json({ message: 'Not found' }, { status: 404 });
    if (match?.[1].startsWith('down')) return Response.json({ message: 'Unavailable' }, { status: 500 });
    if (match) return Response.json({ title: titles[`src:${decodeURIComponent(match[1])}`] || 'Unknown' });
    return Response.json({ items: [] });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderEditor(props = {}) {
  const onEdit = props.onEdit || vi.fn();
  const view = render(
    <MantineProvider env="test">
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <ListDraftEditor list={list} {...props} onEdit={onEdit} />
      </MemoryRouter>
    </MantineProvider>,
  );
  return { ...view, onEdit };
}

function cellAt(column, rowIndex) {
  return document.querySelectorAll(`[data-column="${column}"]`)[rowIndex];
}

// A closed date cell is a button named for its row and date.
function cardButton(cell) {
  return within(cell).findByRole('button', { name: /^Change / });
}

async function openCell(column, rowIndex) {
  const cell = cellAt(column, rowIndex);
  fireEvent.click(await cardButton(cell));
  return searchInputIn(cell);
}

// The open cell's search input (its role becomes "combobox" once it lists results).
function searchInputIn(cell) {
  return within(cell).findByLabelText('Search content...');
}

function searchInputGone(cell) {
  return waitFor(() => expect(within(cell).queryByLabelText('Search content...')).toBeNull());
}

async function pickInCell(column, rowIndex, value) {
  const input = await openCell(column, rowIndex);
  fireEvent.change(input, { target: { value } });
  await act(async () => {
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
  });
}

it('renders one input heading and one cell per column', () => {
  renderEditor({ columns, cellFor });
  const headings = screen.getAllByTestId('column-heading').map((node) => node.textContent);
  expect(headings).toEqual(['Jan 4', 'Jan 11']);
  expect(document.querySelectorAll('[data-column="d2"]').length).toBe(2);
});

it('marks the current column heading', () => {
  renderEditor({ columns, cellFor });
  const [first, second] = screen.getAllByTestId('column-heading');
  expect(first).not.toHaveAttribute('data-current');
  expect(second).toHaveAttribute('data-current');
});

it('shows each cell its own value', async () => {
  renderEditor({ columns, cellFor });
  expect(await within(cellAt('d1', 1)).findByText('Item Two')).toBeInTheDocument();
  expect(await within(cellAt('d2', 1)).findByText('Item Three')).toBeInTheDocument();
});

it('renders a host heading through the header slot', () => {
  const renderColumnHeader = (column) => <span>{`Week of ${column.label}`}</span>;
  renderEditor({ columns, cellFor, renderColumnHeader });
  const headings = screen.getAllByTestId('column-heading').map((node) => node.textContent);
  expect(headings).toEqual(['Week of Jan 4', 'Week of Jan 11']);
});

it('emits a cell edit with its column', async () => {
  const { onEdit } = renderEditor({ columns, cellFor });
  await pickInCell('d2', 0, 'src:item/9');
  expect(onEdit).toHaveBeenCalledWith({
    type: 'update-cell',
    itemUid: 'row-a',
    column: 'd2',
    changes: { input: 'src:item/9' },
  });
});

it('a readOnly column is inert', async () => {
  const held = [{ key: 'd0', label: 'Dec 28', readOnly: true }, ...columns];
  renderEditor({ columns: held, cellFor });
  const cell = cellAt('d0', 0);
  fireEvent.click(await within(cell).findByText('Item One'));
  expect(within(cell).queryByRole('button', { name: /^Change / })).toBeNull();
  expect(within(cell).queryByLabelText('Search content...')).toBeNull();
});

it('row-level edits keep their shape in column mode', () => {
  const { onEdit } = renderEditor({ columns, cellFor });
  fireEvent.click(screen.getByRole('button', { name: 'Delete Row A' }));
  expect(onEdit).toHaveBeenCalledWith({ type: 'delete-item', itemUid: 'row-a' });
});

it('renders exactly as before without columns', () => {
  const { container } = renderEditor({});
  expect(container.querySelectorAll('.col-input').length).toBe(3);
  expect(screen.queryAllByTestId('column-heading')).toHaveLength(0);
  expect(container.querySelector('[data-column]')).toBeNull();
});

describe('cells across dates', () => {
  it('a cell checkbox turns the row on or off for that date only', () => {
    const { onEdit } = renderEditor({ columns, cellFor });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Row A on Jan 11' }));
    expect(onEdit).toHaveBeenCalledWith({
      type: 'update-cell',
      itemUid: 'row-a',
      column: 'd2',
      changes: { active: false },
    });
  });

  it('the row checkbox still emits a row toggle', () => {
    const { onEdit } = renderEditor({ columns, cellFor });
    const row = screen.getByTestId('item-row-0-0');
    fireEvent.click(within(row).getByRole('checkbox', { name: 'Row A active' }));
    expect(onEdit).toHaveBeenCalledWith({ type: 'update-item', itemUid: 'row-a', changes: { active: false } });
  });

  it('a cell the row filled itself is shown with less emphasis', async () => {
    const filled = (item, column) => ({ ...cellFor(item, column), filledByRow: column.key === 'd2' });
    renderEditor({ columns, cellFor: filled });
    await within(cellAt('d2', 1)).findByText('Item Three');
    expect(cellAt('d2', 1).querySelector('.content-value--muted')).not.toBeNull();
    expect(cellAt('d1', 1).querySelector('.content-value--muted')).toBeNull();
  });

  it('a cell shows the mark text its host gives it', async () => {
    const marked = (item, column) => ({
      ...cellFor(item, column),
      marks: item.uid === 'row-a' && column.key === 'd2' ? [{ key: 'repeat', text: 'Host wording' }] : [],
    });
    renderEditor({ columns, cellFor: marked });
    expect(await within(cellAt('d2', 0)).findByLabelText('Host wording')).toBeInTheDocument();
    expect(within(cellAt('d1', 0)).queryByLabelText('Host wording')).toBeNull();
  });

  it('a value that cannot be resolved shows the host\'s mark for it at once', async () => {
    const gone = (item, column) => (item.uid === 'row-a' && column.key === 'd2'
      ? { value: 'src:gone/1', active: true }
      : cellFor(item, column));
    const unresolvedMark = { key: 'cannot_play', text: 'Cannot play' };
    renderEditor({ columns, cellFor: gone, unresolvedMark });
    expect(await within(cellAt('d2', 0)).findByLabelText('Cannot play')).toBeInTheDocument();
    await within(cellAt('d1', 0)).findByText('Item One');
    expect(within(cellAt('d1', 0)).queryByLabelText('Cannot play')).toBeNull();
  });

  it('a source that cannot be reached is not called gone, and gets no mark', async () => {
    const down = (item, column) => (item.uid === 'row-a' && column.key === 'd2'
      ? { value: 'src:down/1', active: true }
      : cellFor(item, column));
    const unresolvedMark = { key: 'cannot_play', text: 'Cannot play' };
    renderEditor({ columns, cellFor: down, unresolvedMark });
    const cell = cellAt('d2', 0);
    expect(await within(cell).findByText('Can\'t reach Src right now')).toBeInTheDocument();
    expect(cell.textContent).not.toContain('Not found');
    expect(cell.textContent).not.toContain('Choose it again');
    expect(within(cell).queryByLabelText('Cannot play')).toBeNull();
  });

  it('a cell the server marks as gone reads "Not found" even when its source cannot be reached', async () => {
    const down = (item, column) => (item.uid === 'row-a' && column.key === 'd2'
      ? { value: 'src:down/2', active: true, marks: [{ key: 'cannot_play' }] }
      : cellFor(item, column));
    const unresolvedMark = { key: 'cannot_play', text: 'Cannot play' };
    renderEditor({ columns, cellFor: down, unresolvedMark });
    const cell = cellAt('d2', 0);
    expect(await within(cell).findByText('Not found')).toBeInTheDocument();
    expect(cell.textContent).not.toContain('Can\'t reach');
  });

  it('a mark without host text shows nothing', async () => {
    const bare = (item, column) => ({ ...cellFor(item, column), marks: [{ key: 'repeat' }] });
    renderEditor({ columns, cellFor: bare });
    await within(cellAt('d2', 0)).findByText('Item One');
    expect(within(cellAt('d2', 0)).queryByRole('img', { name: /./ })).toBeNull();
  });

  it('an empty cell offers a choice', () => {
    renderEditor({ columns, cellFor: () => ({ value: '' }) });
    expect(within(cellAt('d1', 0)).getByText('Choose…')).toBeInTheDocument();
  });

  it('Tab opens the next date on the same row, Shift+Tab the previous', async () => {
    renderEditor({ columns, cellFor });
    const first = await openCell('d1', 0);
    fireEvent.keyDown(first, { key: 'Tab', code: 'Tab' });
    const second = await within(cellAt('d2', 0)).findByRole('textbox', { name: 'Search content...' });
    await waitFor(() => expect(within(cellAt('d1', 0)).queryByRole('textbox')).toBeNull());
    fireEvent.keyDown(second, { key: 'Tab', code: 'Tab', shiftKey: true });
    await within(cellAt('d1', 0)).findByRole('textbox', { name: 'Search content...' });
    expect(within(cellAt('d1', 1)).queryByRole('textbox')).toBeNull();
  });

  it('Tab commits the highlighted search result and opens the next date', async () => {
    // The batch search path (no EventSource) answers every query with two items.
    vi.stubGlobal('EventSource', undefined);
    const found = {
      items: [
        { id: 'src:item/5', title: 'Item Five', source: 'src', type: 'track' },
        { id: 'src:item/6', title: 'Item Six', source: 'src', type: 'track' },
      ],
    };
    const answer = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation(async (url) => {
      const path = new URL(url, location.origin).pathname;
      if (path === '/api/v1/content/query/search') return Response.json(found);
      return answer(url);
    });
    const { onEdit } = renderEditor({ columns, cellFor });
    const cell = cellAt('d1', 0);
    await within(cell).findByText('Item One');
    fireEvent.click(await cardButton(cell));
    const input = await searchInputIn(cell);
    fireEvent.change(input, { target: { value: 'item' } });
    await screen.findByText('Item Six');
    fireEvent.keyDown(input, { key: 'ArrowDown', code: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown', code: 'ArrowDown' });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' });
    });
    expect(onEdit).toHaveBeenCalledWith({
      type: 'update-cell',
      itemUid: 'row-a',
      column: 'd1',
      changes: { input: 'src:item/6' },
    });
    await searchInputIn(cellAt('d2', 0));
  });

  it('Tab skips a held date', async () => {
    const held = [columns[0], { key: 'dh', label: 'Held', readOnly: true }, columns[1]];
    renderEditor({ columns: held, cellFor });
    const first = await openCell('d1', 0);
    fireEvent.keyDown(first, { key: 'Tab', code: 'Tab' });
    await within(cellAt('d2', 0)).findByRole('textbox', { name: 'Search content...' });
  });

  it('a cell that closes after Tab does not open again by itself', async () => {
    renderEditor({ columns, cellFor });
    const first = await openCell('d1', 0);
    fireEvent.keyDown(first, { key: 'Tab', code: 'Tab' });
    const second = await within(cellAt('d2', 0)).findByRole('textbox', { name: 'Search content...' });
    fireEvent.keyDown(second, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(within(cellAt('d2', 0)).queryByRole('textbox')).toBeNull());
    expect(within(cellAt('d1', 0)).queryByRole('textbox')).toBeNull();
  });

  it('Escape closes the cell and keeps its value', async () => {
    const { onEdit } = renderEditor({ columns, cellFor });
    const input = await openCell('d1', 0);
    fireEvent.change(input, { target: { value: 'src:item/7' } });
    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
    expect(await within(cellAt('d1', 0)).findByText('Item One')).toBeInTheDocument();
    expect(onEdit).not.toHaveBeenCalled();
  });
});

describe('layout', () => {
  it('marks the table as having columns only when it has them', () => {
    const { container, unmount } = renderEditor({ columns, cellFor });
    expect(container.querySelector('.lists-view.has-columns')).not.toBeNull();
    unmount();
    const plain = renderEditor({});
    expect(plain.container.querySelector('.has-columns')).toBeNull();
  });

  it('a label that may be cut short carries its full text as a tooltip', () => {
    const { container } = renderEditor({ columns, cellFor });
    const labels = [...container.querySelectorAll('.col-label .editable-text')];
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      expect(label.getAttribute('title')).toBe(label.textContent);
    }
  });

  it('at narrow width the other columns are never rendered, not even once', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 700px'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    // Row B holds item 3 only on Jan 11, the column that stays hidden.
    renders.delete('src:item/3');
    renderEditor({ columns, cellFor, focusColumn: 'd1' });
    expect(renders.get('src:item/3')).toBeUndefined();
  });

  it('at narrow width shows one column: the focused one', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query.includes('max-width: 700px'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    renderEditor({ columns, cellFor, focusColumn: 'd1' });
    expect(screen.getAllByTestId('column-heading').map((node) => node.textContent)).toEqual(['Jan 4']);
    expect(document.querySelectorAll('[data-column="d2"]').length).toBe(0);
    expect(document.querySelectorAll('[data-column="d1"]').length).toBe(2);
  });

  it('host indicators and modal sections reach each row', async () => {
    const { IconRepeat } = await import('@tabler/icons-react');
    renderEditor({
      columns,
      cellFor,
      indicatorsFor: (item) => {
        const fills = { key: 'fills', icon: IconRepeat, label: 'Fills itself' };
        return item.uid === 'row-a' ? [fills] : [];
      },
      paramSectionsFor: () => [{ key: 'over-time', title: 'Over time', render: () => <p>How it fills</p> }],
    });
    const rowA = within(screen.getByTestId('item-row-0-0'));
    expect(rowA.getByRole('button', { name: 'Edit settings for Row A (Fills itself)' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('item-row-0-1')).getByRole('button', { name: /^Parameters for Row B/ }));
    expect(await screen.findByText('How it fills')).toBeInTheDocument();
  });
});

describe('cell keyboard and rendering', () => {
  it('Tab from a cell checkbox moves focus on as usual', async () => {
    renderEditor({ columns, cellFor });
    const checkbox = within(cellAt('d1', 0)).getByRole('checkbox', { name: 'Row A on Jan 4' });
    checkbox.focus();
    const notPrevented = fireEvent.keyDown(checkbox, { key: 'Tab', code: 'Tab' });
    expect(notPrevented).toBe(true);
  });

  it('Tab from a cell checkbox while that cell is open moves focus on as usual', async () => {
    renderEditor({ columns, cellFor });
    await openCell('d1', 0);
    const checkbox = within(cellAt('d1', 0)).getByRole('checkbox', { name: 'Row A on Jan 4' });
    expect(fireEvent.keyDown(checkbox, { key: 'Tab', code: 'Tab' })).toBe(true);
  });

  it('an opened cell does not reopen when it remounts', async () => {
    const view = renderEditor({ columns, cellFor });
    const first = await openCell('d1', 0);
    fireEvent.keyDown(first, { key: 'Tab', code: 'Tab' });
    const second = await searchInputIn(cellAt('d2', 0));
    fireEvent.keyDown(second, { key: 'Escape', code: 'Escape' });
    await searchInputGone(cellAt('d2', 0));
    const held = columns.map((column) => ({ ...column, readOnly: true }));
    const rerender = (cols) => view.rerender(
      <MantineProvider env="test">
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <ListDraftEditor list={list} columns={cols} cellFor={cellFor} onEdit={view.onEdit} />
        </MemoryRouter>
      </MantineProvider>,
    );
    rerender(held);
    rerender(columns);
    await within(cellAt('d2', 0)).findByText('Item One');
    expect(within(cellAt('d2', 0)).queryByLabelText('Search content...')).toBeNull();
  });

  it('typing in one cell and saving it do not re-render the other rows', async () => {
    // Row B's cells hold values no row uses as its own input, so the counts
    // are the cells' alone.
    let rowAValue = 'src:item/1';
    const live = (item, column) => {
      if (item.uid === 'row-a') return { value: column.key === 'd1' ? rowAValue : 'src:item/1', active: true };
      return { value: column.key === 'd1' ? 'src:item/8' : 'src:item/3', active: true };
    };
    const view = renderEditor({ columns, cellFor: live });
    await within(cellAt('d2', 1)).findByText('Item Three');
    const input = await openCell('d1', 0);
    const before = { eight: renders.get('src:item/8'), three: renders.get('src:item/3') };
    fireEvent.change(input, { target: { value: 'something' } });
    rowAValue = 'src:item/4';
    view.rerender(
      <MantineProvider env="test">
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <ListDraftEditor list={list} columns={columns} cellFor={live} onEdit={view.onEdit} />
        </MemoryRouter>
      </MantineProvider>,
    );
    expect(renders.get('src:item/8')).toBe(before.eight);
    expect(renders.get('src:item/3')).toBe(before.three);
  });

  it('a date cell logs its column with the change', async () => {
    logged.length = 0;
    renderEditor({ columns, cellFor });
    await pickInCell('d2', 1, 'src:item/9');
    expect(logged).toContainEqual({
      event: 'input.change',
      data: { index: 1, column: 'd2', oldInput: 'src:item/3', newInput: 'src:item/9' },
    });
  });
});

// A host that keeps each cell's value and applies the cell edits it receives,
// as a real host does, so a commit shows up as the cell's new value.
function StatefulHost({ onEdit, cols = columns }) {
  const [values, setValues] = React.useState({});
  const statefulCellFor = (item, column) => {
    const key = `${item.uid}:${column.key}`;
    if (key in values) return { value: values[key], active: true };
    return cellFor(item, column);
  };
  const handleEdit = (edit) => {
    onEdit(edit);
    if (edit.type !== 'update-cell' || !edit.changes.input) return;
    setValues((old) => ({ ...old, [`${edit.itemUid}:${edit.column}`]: edit.changes.input }));
  };
  return <ListDraftEditor list={list} columns={cols} cellFor={statefulCellFor} onEdit={handleEdit} />;
}

function renderStateful(props = {}) {
  const onEdit = vi.fn();
  render(
    <MantineProvider env="test">
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <StatefulHost onEdit={onEdit} {...props} />
      </MemoryRouter>
    </MantineProvider>,
  );
  return { onEdit };
}

// Search answers from the batch endpoint (no EventSource): `searchItems` for
// a picker query, `resolveItems` for the background resolve (take=1).
function answerSearch({ searchItems = [], resolveItems = [] } = {}) {
  vi.stubGlobal('EventSource', undefined);
  const answer = globalThis.fetch.getMockImplementation();
  globalThis.fetch.mockImplementation(async (url) => {
    const parsed = new URL(url, location.origin);
    if (parsed.pathname !== '/api/v1/content/query/search') return answer(url);
    const items = parsed.searchParams.get('take') === '1' ? resolveItems : searchItems;
    return Response.json({ items });
  });
}

describe('a date cell keeps its editor while work is pending', () => {
  it('an app that needs a parameter shows its picker and saves the full value', async () => {
    answerSearch();
    const { onEdit } = renderStateful();
    const input = await openCell('d1', 0);
    fireEvent.change(input, { target: { value: 'glympse' } });
    await screen.findByText('Glympse');
    fireEvent.keyDown(input, { key: 'ArrowDown', code: 'ArrowDown' });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    });
    const paramInput = await within(cellAt('d1', 0)).findByPlaceholderText('Type id...');
    fireEvent.change(paramInput, { target: { value: 'abc' } });
    await act(async () => {
      fireEvent.keyDown(paramInput, { key: 'Enter', code: 'Enter' });
    });
    expect(onEdit).toHaveBeenCalledWith({
      type: 'update-cell',
      itemUid: 'row-a',
      column: 'd1',
      changes: { input: 'app:glympse/abc' },
    });
  });

  it('typed text is saved, then replaced by the item it resolves to', async () => {
    answerSearch({ resolveItems: [{ id: 'src:item/5', title: 'Item Five', source: 'src', type: 'track' }] });
    const { onEdit } = renderStateful();
    const input = await openCell('d1', 0);
    fireEvent.change(input, { target: { value: 'evening song' } });
    await screen.findByText(/No results/);
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    });
    expect(onEdit).toHaveBeenCalledWith({
      type: 'update-cell', itemUid: 'row-a', column: 'd1', changes: { input: 'evening song' },
    });
    await waitFor(() => expect(onEdit).toHaveBeenCalledWith({
      type: 'update-cell', itemUid: 'row-a', column: 'd1', changes: { input: 'src:item/5' },
    }));
  });
});

describe('focus after a date cell closes', () => {
  it('Escape returns focus to the cell', async () => {
    renderEditor({ columns, cellFor });
    const input = await openCell('d1', 0);
    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
    const card = await within(cellAt('d1', 0)).findByRole('button', { name: 'Change Row A on Jan 4' });
    await waitFor(() => expect(document.activeElement).toBe(card));
  });

  it('Enter returns focus to the cell', async () => {
    renderStateful();
    const input = await openCell('d1', 0);
    fireEvent.change(input, { target: { value: 'src:item/7' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    });
    const card = await within(cellAt('d1', 0)).findByRole('button', { name: 'Change Row A on Jan 4' });
    await waitFor(() => expect(document.activeElement).toBe(card));
  });
});

describe('focus is left where the person put it', () => {
  it('a click outside the open cell keeps focus where it went', async () => {
    renderEditor({ columns, cellFor });
    const input = await openCell('d1', 0);
    const elsewhere = within(cellAt('d1', 1)).getByRole('checkbox', { name: 'Row B on Jan 4' });
    elsewhere.focus();
    fireEvent.blur(input);
    await searchInputGone(cellAt('d1', 0));
    await within(cellAt('d1', 0)).findByRole('button', { name: 'Change Row A on Jan 4' });
    expect(document.activeElement).toBe(elsewhere);
  });

  it('a slow resolve after Enter does not pull focus back from elsewhere', async () => {
    vi.stubGlobal('EventSource', undefined);
    let finishResolve;
    const resolveAnswer = new Promise((resolve) => { finishResolve = resolve; });
    const answer = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation(async (url) => {
      const parsed = new URL(url, location.origin);
      if (parsed.pathname !== '/api/v1/content/query/search') return answer(url);
      if (parsed.searchParams.get('take') !== '1') return Response.json({ items: [] });
      await resolveAnswer;
      return Response.json({ items: [{ id: 'src:item/5', title: 'Item Five', source: 'src', type: 'track' }] });
    });
    const { onEdit } = renderStateful();
    const input = await openCell('d1', 0);
    fireEvent.change(input, { target: { value: 'evening song' } });
    await screen.findByText(/No results/);
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    });
    const elsewhere = within(cellAt('d1', 1)).getByRole('checkbox', { name: 'Row B on Jan 4' });
    elsewhere.focus();
    await act(async () => {
      finishResolve();
    });
    await waitFor(() => expect(onEdit).toHaveBeenCalledWith({
      type: 'update-cell', itemUid: 'row-a', column: 'd1', changes: { input: 'src:item/5' },
    }));
    await within(cellAt('d1', 0)).findByRole('button', { name: 'Change Row A on Jan 4' });
    expect(document.activeElement).toBe(elsewhere);
  });
});

describe('adding a row in the table', () => {
  it('an empty last row takes a pick on the current date and adds the row there', async () => {
    const { onEdit } = renderEditor({ columns, cellFor, inlineAdd: true });
    expect(screen.queryByRole('button', { name: 'Add item' })).toBeNull();
    const empty = document.querySelector('.item-row.empty-row');
    expect(empty.querySelectorAll('.col-input')).toHaveLength(columns.length);
    const where = empty.querySelector('[data-column="d2"]');
    fireEvent.click(within(where).getByRole('button', { name: 'Add a row on Jan 11' }));
    const input = await searchInputIn(where);
    fireEvent.change(input, { target: { value: 'src:item/3' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({
      type: 'add-item',
      sectionUid: 's1',
      column: 'd2',
      item: expect.objectContaining({ title: 'Item Three', play: { contentId: 'src:item/3' } }),
    })));
  });

  it('without inlineAdd the list keeps its Add item button', () => {
    renderEditor({ columns, cellFor });
    expect(screen.getByRole('button', { name: 'Add item' })).toBeTruthy();
    expect(document.querySelector('.item-row.empty-row')).toBeNull();
  });
});

describe('a passed date', () => {
  it('shows nothing where nothing was played, rather than a prompt to choose', async () => {
    const passed = [{ key: 'd0', label: 'Dec 28', readOnly: true }, ...columns];
    const sparse = (item, column) => {
      if (column.key === 'd0' && item.uid === 'row-b') return { value: '', active: false };
      return cellFor(item, column);
    };
    renderEditor({ columns: passed, cellFor: sparse });
    await within(cellAt('d0', 0)).findByText('Item One');
    expect(within(cellAt('d0', 1)).queryByText('Choose…')).toBeNull();
    expect(within(cellAt('d1', 1)).queryByText('Choose…')).toBeNull();
  });
});

describe('the dates that fit', () => {
  const many = [
    { key: 'w0', label: 'Dec 6', readOnly: true },
    { key: 'w1', label: 'Dec 13', current: true },
    { key: 'w2', label: 'Dec 20' },
    { key: 'w3', label: 'Dec 27' },
    { key: 'w4', label: 'Jan 3' },
    { key: 'w5', label: 'Jan 10' },
  ];
  const fill = () => ({ value: 'src:item/1', active: true });

  // The table measures as wide as three date columns, its row columns taking no room.
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
      const width = this.classList?.contains('lists-view') ? 3 * DATE_COLUMN_WIDTH + 20 : 0;
      return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0 };
    });
  });

  function headings() {
    return [...document.querySelectorAll('[data-column-heading]')].map((cell) => cell.dataset.columnHeading);
  }

  it('shows whole columns only, from the current date while three do not fit after it', async () => {
    renderEditor({ columns: many, cellFor: fill });
    await waitFor(() => expect(headings()).toEqual(['w1', 'w2', 'w3']));
    expect(document.querySelectorAll('[data-column="w4"]')).toHaveLength(0);
  });

  it('‹ and › in the outer headings move the dates by one', async () => {
    const arrow = (go, text) => <button type="button" disabled={!go} onClick={go}>{text}</button>;
    const renderColumnHeader = (column, step) => (
      <span>
        {step && 'previous' in step && arrow(step.previous, '‹')}
        {column.label}
        {step && 'next' in step && arrow(step.next, '›')}
      </span>
    );
    renderEditor({ columns: many, cellFor: fill, renderColumnHeader });
    await waitFor(() => expect(headings()).toEqual(['w1', 'w2', 'w3']));
    fireEvent.click(screen.getByRole('button', { name: '‹' }));
    await waitFor(() => expect(headings()).toEqual(['w0', 'w1', 'w2']));
    expect(screen.getByRole('button', { name: '‹' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '›' }));
    await waitFor(() => expect(headings()).toEqual(['w1', 'w2', 'w3']));
  });

  it('the focused › keeps focus as the dates move, and the dates shown are announced', async () => {
    const renderColumnHeader = (column, step) => (
      <span>
        {column.label}
        {step && 'next' in step && <button type="button" onClick={step.next || undefined}>›</button>}
      </span>
    );
    renderEditor({ columns: many, cellFor: fill, renderColumnHeader });
    await waitFor(() => expect(headings()).toEqual(['w1', 'w2', 'w3']));
    const next = screen.getByRole('button', { name: '›' });
    next.focus();
    fireEvent.click(next);
    await waitFor(() => expect(headings()).toEqual(['w2', 'w3', 'w4']));
    expect(document.activeElement).toBe(next);
    const statuses = screen.getAllByRole('status').map((status) => status.textContent);
    expect(statuses).toContain('Showing Dec 20 to Jan 3');
  });
});

describe('the date a new row is added on', () => {
  it('is never a column that takes no new rows (noAdd), even when it is the only one shown', async () => {
    const { addColumnOf } = await import('./EmptyItemRow.jsx');
    expect(addColumnOf([{ key: 'x/2026-01-07-1', noAdd: true, current: true }])).toBeNull();
    expect(addColumnOf([{ key: 'x/2026-01-07-1', noAdd: true, current: true }, { key: '2026-01-11' }]).key).toBe('2026-01-11');
  });

  it('is no row at all when every column shown takes no new rows', () => {
    const cellFor = () => ({ value: 'src:item/1', active: true });
    const view = renderEditor({ inlineAdd: true, columns: [{ key: 'x/2026-01-07-1', label: 'Wed, Jan 7', noAdd: true }], cellFor });
    expect(screen.queryByPlaceholderText('New item label...')).toBeNull();
    view.unmount();
    renderEditor({ inlineAdd: true, columns: [{ key: '2026-01-11', label: 'Sun, Jan 11' }], cellFor });
    expect(screen.queryAllByPlaceholderText('New item label...').length).toBeGreaterThan(0);
  });
});
