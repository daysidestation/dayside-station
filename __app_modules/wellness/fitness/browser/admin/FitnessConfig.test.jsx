import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let file;
let current;
vi.mock('../../../../../frontend/src/modules/Admin/shared/ConfigFormWrapper.jsx', () => ({
  default: function Form({ children }) {
    const [data, setData] = useState(file);
    current = data;
    return children({ data, setData });
  },
}));
vi.mock('../../../../../__capabilities/content-catalog/browser/picker.mjs', () => ({ default: () => null }));
vi.mock('./ReflexBallReview.jsx', () => ({ default: () => null }));

const { default: FitnessConfig } = await import('./FitnessConfig.jsx');
const show = () => render(<MantineProvider env="test"><FitnessConfig /></MantineProvider>);

beforeEach(() => { current = null; });

describe('the Fitness settings form', () => {
  it('shows and changes the content section when the file has one', () => {
    file = { content_source: 'files', content: { library: 'video/workouts', voice_memo_prompt_threshold_seconds: 300, nav_items: [{ name: 'Videos', type: 'collection', order: 1 }] } };
    show();
    expect(screen.queryByText('Plex Settings')).toBeNull();
    expect(screen.getByDisplayValue('Videos')).toBeTruthy();
    expect(screen.getByLabelText('Voice Memo Prompt Threshold (seconds)').value).toBe('300');
    const library = screen.getByLabelText('Library');
    expect(library.value).toBe('video/workouts');
    fireEvent.change(library, { target: { value: 'video/classes' } });
    expect(current.content.library).toBe('video/classes');
    expect(current.plex).toBeUndefined();
  });

  it('keeps to the plex section for a file that has only that', () => {
    file = { plex: { library_id: 14 } };
    show();
    expect(screen.getByText('Plex Settings')).toBeTruthy();
    const library = screen.getByLabelText('Library ID');
    expect(library.value).toBe('14');
    fireEvent.change(library, { target: { value: '15' } });
    expect(current).toEqual({ plex: { library_id: 15 } });
  });
});
