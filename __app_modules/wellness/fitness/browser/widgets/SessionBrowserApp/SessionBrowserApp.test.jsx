import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock("../FitnessChart/FitnessChart.jsx", () => ({ default: () => <div /> }));
const { default: SessionBrowserApp } = await import("./SessionBrowserApp.jsx");

/** Answers the session lists at once; the list of dates waits for `release`. */
function serve(dates) {
  let release;
  const waiting = new Promise((resolve) => { release = () => resolve({ ok: true, json: async () => ({ dates }) }); });
  global.fetch = vi.fn((url) => (url.endsWith('/dates') ? waiting : Promise.resolve({ ok: true, json: async () => ({ sessions: [{ sessionId: 'a', startTime: 1, durationMs: 60000, participants: { dad: { displayName: 'Dad' }, kid: {} } }] }) })));
  return () => release();
}
const pad = (value) => String(value).padStart(2, '0');

describe('fitness history', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('opens on the latest day with a workout, in that month', async () => {
    serve(['2025-02-11', '2025-03-04', '2024-12-30'])();
    render(<SessionBrowserApp />);
    expect(await screen.findByText('Sessions for 2025-03-04')).toBeTruthy();
    expect(screen.getByText(/March 2025/)).toBeTruthy();
    expect(await screen.findByText(/Dad, kid/)).toBeTruthy();
    expect(global.fetch).toHaveBeenCalledWith('/api/v1/fitness/sessions?date=2025-03-04');
  });

  it('opens on today when there is no workout yet', async () => {
    serve([])();
    render(<SessionBrowserApp />);
    const now = new Date();
    expect(await screen.findByText(`Sessions for ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`)).toBeTruthy();
  });

  it('keeps a day somebody picked while the dates were loading', async () => {
    const release = serve(['2025-03-04']);
    render(<SessionBrowserApp />);
    fireEvent.click(screen.getByText('15'));
    release();
    await vi.waitFor(() => expect(document.querySelector('h3').textContent).toMatch(/-15$/));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.querySelector('h3').textContent).toMatch(/-15$/);
  });
});
