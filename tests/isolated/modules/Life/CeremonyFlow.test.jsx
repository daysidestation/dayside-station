// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { LifeFeatures } from '../../../../__app_modules/personal/life/browser/hooks/useLifeFeatures.js';
import { CeremonyFlow } from "../../../../__app_modules/personal/life/browser/views/ceremony/CeremonyFlow.jsx";

/** Probe that exposes the current route so navigation clicks can be asserted. */
const LocationProbe = () => {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
};

const renderFlow = (props, enabled = () => true) => render(
  <MantineProvider>
    <MemoryRouter initialEntries={[`/life/ceremony/${props.type}`]}>
      <Routes>
        <Route path="*" element={<LifeFeatures.Provider value={{ enabled }}><CeremonyFlow {...props} /><LocationProbe /></LifeFeatures.Provider>} />
      </Routes>
    </MemoryRouter>
  </MantineProvider>
);

const jsonResponse = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

describe('CeremonyFlow error states', () => {
  it('renders the friendly no-plan card (not a raw error string) on NO_PLAN', async () => {
    fetch.mockResolvedValue(jsonResponse(404, {
      error: 'No life plan exists for this user yet',
      code: 'NO_PLAN',
    }));

    renderFlow({ type: 'unit_intention' });

    await waitFor(() => {
      expect(screen.getByText("You don't have a life plan yet")).toBeInTheDocument();
    });
    expect(screen.getByText('Create a life plan to start your first check-in.')).toBeInTheDocument();
    expect(screen.queryByText(/HTTP \d+/)).toBeNull();

    // Primary CTA navigates to the coach
    fireEvent.click(screen.getByRole('link', { name: 'Talk to your coach' }));
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/life/coach');
  });

  it('secondary link on the no-plan card navigates to /life/plan', async () => {
    fetch.mockResolvedValue(jsonResponse(404, {
      error: 'No life plan exists for this user yet',
      code: 'NO_PLAN',
    }));

    renderFlow({ type: 'unit_intention' });

    await waitFor(() => {
      expect(screen.getByText('See the plan page')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('See the plan page'));
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/life/plan');
  });

  it('renders the backend error message (not "HTTP 400") for other failures', async () => {
    fetch.mockResolvedValue(jsonResponse(400, { error: 'Unknown ceremony type: bogus' }));

    renderFlow({ type: 'bogus' });

    await waitFor(() => {
      expect(screen.getByText('Unknown ceremony type: bogus')).toBeInTheDocument();
    });
    expect(screen.queryByText('HTTP 400')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Talk to your coach' })).toBeNull();
  });

  it('falls back to a friendly message when the error body is not JSON', async () => {
    fetch.mockResolvedValue(new Response('<html>Bad Gateway</html>', {
      status: 502,
      headers: { 'Content-Type': 'text/html' },
    }));

    renderFlow({ type: 'unit_intention' });

    await waitFor(() => {
      expect(screen.getByText('Request failed (HTTP 502)')).toBeInTheDocument();
    });
  });
});

const advanceToLastStep = () => {
  // Every CEREMONY_STEPS entry has 3 steps → two Next clicks reach the last
  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
};

describe('CeremonyFlow submit errors', () => {
  it('keeps the form mounted on a failed Complete and allows a successful retry', async () => {
    fetch.mockResolvedValueOnce(jsonResponse(200, { type: 'unit_intention', periodId: '2026-U555', activeGoals: [] }));

    renderFlow({ type: 'unit_intention' });

    await waitFor(() => {
      expect(screen.getByText('Active Goals')).toBeInTheDocument();
    });
    advanceToLastStep();

    // POST fails — inline alert appears, form and Complete stay mounted
    fetch.mockResolvedValueOnce(jsonResponse(500, { error: 'disk full' }));
    fireEvent.click(screen.getByRole('button', { name: /Complete/ }));

    await waitFor(() => {
      expect(screen.getByText(/Couldn't save your responses/)).toBeInTheDocument();
    });
    expect(screen.getByText('disk full')).toBeInTheDocument();
    expect(screen.getByText('Review your intentions')).toBeInTheDocument(); // form still present
    expect(screen.getByRole('button', { name: /Complete/ })).toBeInTheDocument();
    // NOT the destructive full-screen fetch-error alert
    expect(screen.queryByText('Ceremony unavailable')).toBeNull();

    // Retry with the backend healthy again — completes normally
    fetch.mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    fireEvent.click(screen.getByRole('button', { name: /Complete/ }));

    await waitFor(() => {
      expect(screen.getByText('Ceremony Complete')).toBeInTheDocument();
    });
    expect(screen.queryByText(/Couldn't save your responses/)).toBeNull();
  });

  it('locks answers and step navigation while Complete is pending, then restores the draft on refusal', async () => {
    fetch.mockResolvedValueOnce(jsonResponse(200, {
      type: 'phase_review', periodId: '2026-P1', plan: { purpose: { statement: 'Build a good life' } },
    }));
    renderFlow({ type: 'phase_review' });
    await waitFor(() => expect(screen.getByText('Phase Overview')).toBeInTheDocument());
    advanceToLastStep();

    const adjustments = screen.getByRole('textbox', { name: 'Phase Adjustments' });
    fireEvent.change(adjustments, { target: { value: 'Run on Monday' } });
    let refuse;
    fetch.mockReturnValueOnce(new Promise(resolve => { refuse = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: /Complete/ }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));

    expect(adjustments).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    const submitted = fetch.mock.calls.find(([url, init]) => url.includes('/complete') && init.method === 'POST');
    expect(JSON.parse(submitted[1].body)).toEqual({ adjustments: 'Run on Monday' });

    await act(async () => refuse(jsonResponse(500, { error: 'disk full' })));
    await waitFor(() => expect(screen.getByText(/Couldn't save your responses/)).toBeInTheDocument());
    expect(adjustments).not.toBeDisabled();
    expect(adjustments).toHaveValue('Run on Monday');
    fireEvent.change(adjustments, { target: { value: 'Run on Tuesday' } });
    expect(adjustments).toHaveValue('Run on Tuesday');
    expect(screen.getByRole('button', { name: 'Back' })).not.toBeDisabled();
  });
});

describe('UnitCapture morning-intention echo', () => {
  it('shows "This morning you said" with the intention text and energy badge', async () => {
    fetch.mockResolvedValue(jsonResponse(200, {
      type: 'unit_capture',
      periodId: '2026-U555',
      activeGoals: [],
      morningIntention: {
        type: 'unit_intention',
        periodId: '2026-U555',
        completedAt: '2026-07-09T07:02:00Z',
        responses: { responses: { intentions: 'intervals at 6', energy: 'high' } },
      },
    }));

    renderFlow({ type: 'unit_capture' });

    await waitFor(() => {
      expect(screen.getByText('This morning you said')).toBeInTheDocument();
    });
    expect(screen.getByText('intervals at 6')).toBeInTheDocument();
    expect(screen.getByText('high')).toBeInTheDocument();
  });

  it('reads flat (non-wrapped) responses too', async () => {
    fetch.mockResolvedValue(jsonResponse(200, {
      type: 'unit_capture',
      periodId: '2026-U555',
      activeGoals: [],
      morningIntention: {
        type: 'unit_intention',
        periodId: '2026-U555',
        responses: { intentions: 'flat-shape plan', energy: 'medium' },
      },
    }));

    renderFlow({ type: 'unit_capture' });

    await waitFor(() => {
      expect(screen.getByText('flat-shape plan')).toBeInTheDocument();
    });
  });

  it('omits the echo block when morningIntention is null', async () => {
    fetch.mockResolvedValue(jsonResponse(200, {
      type: 'unit_capture',
      periodId: '2026-U555',
      activeGoals: [],
      morningIntention: null,
    }));

    renderFlow({ type: 'unit_capture' });

    await waitFor(() => {
      expect(screen.getByText('Review: How did this unit go?')).toBeInTheDocument();
    });
    expect(screen.queryByText('This morning you said')).toBeNull();
  });
});

describe('CeremonyFlow long reviews', () => {
  const plan = {
    purpose: { statement: 'Make more time for family' },
    goals: [{ id: 'g', name: 'Family suppers', state: 'committed' }],
    values: [{ id: 'v', name: 'Kindness', alignment: 'drifting' }],
  };
  it.each([
    ['season_alignment', 'Kindness', /Kindness · Drifting/, ['values', 'drift', 'realignment']],
    ['era_vision', 'Make more time for family', /Family suppers/, ['purpose', 'direction', 'vision']],
  ])('records the three steps of %s and preserves work when going back', async (type, first, next, fields) => {
    fetch.mockResolvedValueOnce(jsonResponse(200, { type, plan, periodId: '2026-S3' }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    renderFlow({ type, username: 'amy' });
    await screen.findByText(first);
    const steps = screen.getByRole('list', { name: 'Check-in steps' });
    expect(steps.querySelector('[aria-current="step"]')).toHaveTextContent('1.');
    const write = (value, index = 0) => fireEvent.change(screen.getAllByRole('textbox')[index], { target: { value } });
    const press = name => fireEvent.click(screen.getByRole('button', { name }));
    write('Earlier');
    press('Next');
    expect(screen.getByText(next)).toBeInTheDocument();
    write('Today');
    press('Back');
    expect(screen.getByRole('textbox')).toHaveValue('Earlier');
    advanceToLastStep();
    expect(steps.querySelector('[aria-current="step"]')).toHaveTextContent('3.');
    expect(screen.getByText('Today')).toBeInTheDocument();
    write('Later');
    write('Tomorrow', 1);
    press('Complete');
    await screen.findByText('Ceremony Complete');
    const [url, init] = fetch.mock.calls.at(-1);
    expect(url).toContain('/ceremony/' + type + '/complete?username=amy');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      [fields[0]]: 'Earlier', [fields[1]]: 'Today', [fields[2]]: 'Later', firstStep: 'Tomorrow',
    });
  });

  it.each(['season_alignment', 'era_vision'])('works with only check-ins enabled for %s', async type => {
    fetch.mockResolvedValueOnce(jsonResponse(200, { type, plan }));
    renderFlow({ type }, id => id === 'ceremonies');
    await screen.findByRole('textbox');
    expect(screen.queryByText(/Make more time|Kindness/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.queryByText(/Family suppers|Kindness/)).toBeNull();
    expect(screen.getByRole('textbox')).toBeEnabled();
  });

  it('still shows Complete on the last step for an implemented type', async () => {
    fetch.mockResolvedValue(jsonResponse(200, { type: 'unit_intention', periodId: '2026-U555', activeGoals: [] }));

    renderFlow({ type: 'unit_intention' });

    await waitFor(() => {
      expect(screen.getByText('Active Goals')).toBeInTheDocument();
    });
    advanceToLastStep();

    expect(screen.getByRole('button', { name: /Complete/ })).toBeInTheDocument();
  });
});
