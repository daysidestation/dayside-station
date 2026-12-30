import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { StoryProvider, StoryView, AtlasView, useStorySearch } from './StoryView.jsx';

const features = vi.hoisted(() => new Set());
vi.mock('../../hooks/useLifeFeatures.js', () => ({ useLifeFeatures: () => ({ enabled: key => features.has(key) }) }));
const fixture = `volume: Train journeys
parts:
  - {title: A first visit, dates: 2024-02-29..2024-03-01}
cast: [{person: lee}]
places: [{place: Oslo}]`;
function Find() {
  const results = useStorySearch('lee');
  return <nav aria-label="Search results">{results.map(entry => <Link key={entry.label} to={entry.href} onClick={entry.onSelect}>{entry.label}</Link>)}</nav>;
}
function Day() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(-1)}>Back to the story</button>;
}
function App({ member = 'one', start = '/life/story' }) {
  return <MemoryRouter initialEntries={[start]}>
    <StoryProvider key={member}>
      <Find />
      <Link to="/life/story" state={{ compose: true, prompt: 'A year from today', date: '2024-02-29' }}>Begin reflection</Link>
      <Routes>
        <Route path="/life/story" element={<StoryView />} />
        <Route path="/life/atlas" element={<AtlasView />} />
        <Route path="/life/log/2024-02-29" element={<Day />} />
      </Routes>
    </StoryProvider>
  </MemoryRouter>;
}
function open(name, text) {
  fireEvent.change(screen.getByLabelText('Choose archive files'), { target: { files: [{ name, size: text.length, text: async () => text }] } });
}
afterEach(() => {
  features.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Life local history', () => {
  it('opens a day from a volume, follows a person across Atlas and resets on a member change', async () => {
    ['timeline', 'story', 'atlas'].forEach(key => features.add(key));
    const view = render(<App />);
    open('Vol 1.index.yaml', fixture);
    await screen.findByText('A first visit');
    const day = document.querySelector('a[href="/life/log/2024-02-29"]');
    fireEvent.click(day);
    fireEvent.click(screen.getByText('Back to the story'));
    expect(screen.getByText('A first visit')).toBeVisible();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Search results' })).getByRole('link', { name: 'Lee' }));
    expect(screen.getByRole('heading', { name: 'Lee' })).toBeVisible();
    expect(within(screen.getByRole('article')).getByRole('link', { name: 'Train journeys' })).toHaveAttribute('href', '/life/story');
    view.rerender(<App member="two" />);
    expect(screen.queryByText('Train journeys')).toBeNull();
    expect(screen.queryByText('Lee')).toBeNull();
  });

  it('opens the dated writer from a prompt without pre-filling or replacing a draft', async () => {
    features.add('story');
    render(<App />);
    open('journeys.yaml', fixture);
    await screen.findByText('A first visit');
    fireEvent.click(screen.getByText('Begin reflection'));
    expect(screen.getByText('A year from today')).toBeVisible();
    fireEvent.click(screen.getByText('Write in my own words'));
    expect(screen.getByLabelText('Date')).toHaveValue('2024-02-29');
    expect(screen.getByLabelText('Title')).toHaveValue('');
    expect(screen.getByLabelText('Your story')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Your story'), { target: { value: 'Already started.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Train journeys' }));
    fireEvent.click(screen.getByText('Begin reflection'));
    expect(screen.getByLabelText('Your story')).toHaveValue('Already started.');
  });

  it('supports standalone Story, suppresses disabled destinations and renders imported prose without network links', async () => {
    features.add('story');
    render(<App />);
    open('story.md', '---\ntitle: A walk\ndate: 2024-02-29\npeople: [Lee]\n---\n[Read](https://example.com) ![photo](//example.com/x)\n<img src="https://example.com/x">');
    await screen.findByRole('heading', { name: 'A walk' });
    expect(document.querySelector('img,a[href^="http"],a[href^="/life/atlas"],a[href^="/life/log"]')).toBeNull();
    expect(screen.getByText('Read')).toBeVisible();
  });

  it('keeps a draft while visiting Atlas, then downloads a file and reads the new memory', async () => {
    features.add('story');
    features.add('atlas');
    const create = vi.fn(() => 'blob:story');
    vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = vi.fn(); });
    render(<App />);
    const enter = (key, value) => fireEvent.change(screen.getByLabelText(key), { target: { value } });
    expect(screen.queryByRole('textbox', { name: 'Your story' })).toBeNull();
    fireEvent.click(screen.getByText('Write in my own words'));
    const save = screen.getByRole('button', { name: 'Download story' });
    expect(save).toBeDisabled();
    enter('Title', 'Snow day');
    enter('Your story', 'We went sledding.');
    enter('Places', 'The park');
    fireEvent.click(screen.getByText('Clear draft'));
    expect(screen.queryByLabelText('Your story')).toBeNull();
    fireEvent.click(screen.getByText('Undo clear'));
    expect(screen.getByLabelText('Your story')).toHaveValue('We went sledding.');
    fireEvent.click(screen.getByText('Explore Atlas'));
    fireEvent.click(screen.getByText('My Story'));
    expect(screen.getByLabelText('Your story')).toHaveValue('We went sledding.');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Download story' }));
    expect(click).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
    expect(screen.getByText('We went sledding.')).toBeVisible();
    fireEvent.click(screen.getByText('Explore Atlas'));
    expect(screen.getByRole('heading', { name: 'The park' })).toBeVisible();
  });

  it('revisits one passage in a volume, keeping the chosen excerpt with a weekly while browsing', async () => {
    ['story','story-weekly','story-volume','story-thread'].forEach(id => features.add(id));
    render(<App/>);
    const button = name => screen.getByRole('button', { name });
    expect(screen.queryByLabelText('Your story')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Years' })).toBeNull();
    fireEvent.click(button('Weeklies'));
    fireEvent.click(button('New weekly'));
    open('volume.yaml', fixture + '\nthreads: [{title: New route, opened: First train to the coast}]');
    await screen.findByText('A first visit');
    fireEvent.click(button('Threads'));
    fireEvent.click(button('Train journeys'));
    expect(screen.getByRole('heading', { name: 'New route' })).toBeVisible();
    fireEvent.click(button('Use this passage'));
    const selected = screen.getByRole('region', { name: 'Selected sources' });
    expect(selected).toHaveTextContent('First train to the coast');
    expect(selected).not.toHaveTextContent('A first visit');
    fireEvent.click(button('Start with excerpts'));
    expect(screen.getByLabelText('Your story').value).toContain('First train to the coast');
    expect(screen.getByLabelText('From').value).toBeTruthy();
    expect(screen.getByLabelText('Through').value).toBeTruthy();
    fireEvent.click(button('Volumes'));
    fireEvent.click(button('Train journeys'));
    fireEvent.click(button('Resume writing'));
    expect(screen.getByLabelText('Your story').value).toContain('First train to the coast');
  });

  it('groups enabled collections by time and story and shares selection with the compact picker', () => {
    ['story', 'story-zero', 'story-weekly', 'story-thread'].forEach(id => features.add(id));
    render(<App />);
    const picker = screen.getByRole('combobox', { name: 'Story collection' });
    const groupLabels = name => within(within(picker).getByRole('group', { name }))
      .getAllByRole('option').map(item => item.textContent);
    expect(groupLabels('By time')).toEqual(['Weeklies']);
    expect(groupLabels('By story')).toEqual(['Memories', 'Threads']);
    const sidebarGroup = name => within(screen.getByLabelText(name, { selector: '[role="group"]' }));
    expect(picker).toHaveDisplayValue('Current chapter');
    fireEvent.click(sidebarGroup('By time').getByRole('button', { name: 'Weeklies' }));
    expect(picker).toHaveDisplayValue('Weeklies');
    fireEvent.change(picker, { target: { value: 'thread' } });
    expect(sidebarGroup('By story').getByRole('button', { name: 'Threads' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { name: 'Threads' })).toBeVisible();
  });

  it('keeps Volume Zero and Atlas independently optional', () => {
    features.add('story');
    features.add('atlas');
    render(<App />);
    expect(screen.getByText('Explore Atlas')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Volume Zero' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Volume Zero' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'By time' })).toBeNull();
  });

  it('links a main arc across volumes and preserves both the draft and the selected profile', async () => {
    ['story','story-zero','story-volume'].forEach(id => features.add(id));
    const view = render(<App/>);
    const button = name => screen.getByRole('button', { name });
    fireEvent.click(button('Write in my own words'));
    fireEvent.change(screen.getByLabelText('Your story'), { target: { value: 'My own words' } });
    fireEvent.click(button('Volume Zero'));
    expect(screen.queryByText('Explore Atlas')).toBeNull();
    const files = [
      ['Vol 0/arcs/teaching.yml', 'key: teach\ntitle: Teaching\nwhy_it_matters: A recurring joy'],
      ['First.yml', 'volume: School\nthreads: [{arc: teach, title: Peer tutoring, opened: Met after lunch}]'],
      ['Second.yml', 'volume: Work\nthreads: [{arc: teach, title: Mentorship, opened: First mentee}]'],
    ].map(([name, body]) => ({ name, size: body.length, text: async () => body }));
    fireEvent.change(screen.getByLabelText('Choose archive files'), { target: { files } });
    fireEvent.click(await screen.findByRole('button', { name: /^Teaching/ }));
    expect(screen.getByText('A recurring joy')).toBeVisible();
    expect(screen.getByText(/Met after lunch/)).toBeVisible();
    expect(screen.getByText(/First mentee/)).toBeVisible();
    fireEvent.click(button('School'));
    expect(screen.getByRole('heading', { name: 'Peer tutoring' })).toBeVisible();
    fireEvent.click(button('Back to Volume Zero'));
    fireEvent.click(button('Link to current chapter'));
    fireEvent.click(button('Current chapter'));
    expect(screen.getByLabelText('Your story')).toHaveValue('My own words');
    expect(button('Unlink Teaching')).toBeVisible();
    fireEvent.click(button('Unlink Teaching'));
    expect(screen.queryByRole('region', { name: 'Linked profiles' })).toBeNull();
    view.rerender(<App member="two" />);
    fireEvent.click(button('Volume Zero'));
    expect(screen.queryByText('A recurring joy')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Teaching/ })).toBeNull();
  });

  it('creates a profile without a date and follows its link from a newly written story', () => {
    ['story','story-zero','story-daily'].forEach(id => features.add(id));
    const create = vi.fn(() => 'blob:profile');
    vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = vi.fn(); });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<App/>);
    const button = name => screen.getByRole('button', { name });
    const enter = (key, value) => fireEvent.change(screen.getByLabelText(key), { target: { value } });
    fireEvent.click(button('Volume Zero'));
    fireEvent.click(button('People'));
    expect(document.querySelector('input[type="date"]')).toBeNull();
    enter('Name', 'River');
    enter(/How do you know/, 'We lived on the same street.');
    fireEvent.click(button('Current chapter'));
    fireEvent.click(button('Volume Zero'));
    expect(screen.getByLabelText('Name')).toHaveValue('River');
    fireEvent.click(button('Download profile'));
    expect(screen.getByText('We lived on the same street.')).toBeVisible();
    fireEvent.click(button('Link to current chapter'));
    fireEvent.click(button('Current chapter'));
    fireEvent.click(button('Write in my own words'));
    enter('Title', 'The visit');
    enter('Your story', 'We rode bikes together again.');
    fireEvent.click(button('Download story'));
    expect(click).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByText('In Volume Zero'));
    fireEvent.click(button('River'));
    expect(screen.getByText('We lived on the same street.')).toBeVisible();
    expect(button('The visit')).toBeVisible();
    fireEvent.click(button('Daily records'));
    expect(screen.queryByRole('button', { name: /River/ })).toBeNull();
    expect(button(/The visit/)).toBeVisible();
  });
});
