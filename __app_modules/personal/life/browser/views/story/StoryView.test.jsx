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
  return <nav>{results.map(entry => <Link key={entry.label} to={entry.href} onClick={entry.onSelect}>{entry.label}</Link>)}</nav>;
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
    fireEvent.click(within(screen.getByRole('navigation')).getByRole('link', { name: 'Lee' }));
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
});
