import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { EquationStrip } from "./EquationStrip.jsx";

const budget = { budget: 1791, food: 1603, exercise: 231, remaining: 419, status: 'under' };
const wrapper = ({ children }) => <MantineProvider>{children}</MantineProvider>;
const coverage = (protein, carbs, fat) => ({
  protein: { value: protein, covered: 3, total: 3 },
  carbs: { value: carbs, covered: 3, total: 3 },
  fat: { value: fat, covered: 3, total: 3 },
});
const strip = props => render(<EquationStrip date="2026-09-22" today="2026-09-23" {...props} />, { wrapper });

describe('EquationStrip — budget bar', () => {
  const width = el => parseFloat(el.style.width);
  const left = el => parseFloat(el.style.left);

  it('headlines what is left and states the terms without a negative number', () => {
    strip({ budget: { ...budget, maintenance: 2291 }, macroCoverage: coverage(88, 135, 82) });
    expect(screen.getByTestId('budget-headline')).toHaveTextContent('419 kcal left');
    const terms = screen.getByTestId('budget-terms').textContent;
    expect(terms).toContain('1,603 eaten');
    expect(terms).toContain('231 burned');
    expect(terms).toContain('1,372 net');
    expect(terms).toContain('919 deficit');
    expect(document.body.textContent).not.toMatch(/[−-]\s?\d/);
  });

  it('marks the goal and break even on a fixed scale and fills net calories', () => {
    const { container } = strip({ budget: { ...budget, maintenance: 2291 } });
    const scale = 2291 * 1.12;
    const bar = screen.getByRole('img', { name: /1,372 net kcal of 1,791 goal, break even 2,291/ });
    expect(width(bar.querySelector('.health-budget__net'))).toBeCloseTo((1372 / scale) * 100, 1);
    // Exercise: the light band from net up to what was eaten.
    const burned = bar.querySelector('.health-budget__burned');
    expect(left(burned)).toBeCloseTo((1372 / scale) * 100, 1);
    expect(width(burned)).toBeCloseTo((231 / scale) * 100, 1);
    expect(bar.querySelector('.health-budget__over-goal')).toBeNull();
    expect(left(container.querySelector('.health-budget__mark--goal'))).toBeCloseTo((1791 / scale) * 100, 1);
    expect(left(container.querySelector('.health-budget__mark--even'))).toBeCloseTo((2291 / scale) * 100, 1);
    expect(container.querySelector('.health-budget__mark--goal').textContent).toBe('Goal 1,791');
    expect(container.querySelector('.health-budget__mark--even').textContent).toBe('Break even 2,291');
  });

  it('past the goal: amber up to break even, red beyond it, and a surplus', () => {
    const { container } = strip({ budget: { budget: 1800, maintenance: 2300, food: 2600, exercise: 100, remaining: -700, status: 'over' } });
    expect(container.querySelector('.health-equation--over')).toBeTruthy();
    expect(screen.getByTestId('budget-headline')).toHaveTextContent('700 kcal over goal');
    expect(screen.getByTestId('budget-terms')).toHaveTextContent('200 surplus');
    const scale = 2600 * 1.12;
    const bar = screen.getByRole('img', { name: /2,500 net kcal of 1,800 goal/ });
    expect(width(bar.querySelector('.health-budget__net'))).toBeCloseTo((1800 / scale) * 100, 1);
    expect(width(bar.querySelector('.health-budget__over-goal'))).toBeCloseTo((500 / scale) * 100, 1);
    expect(width(bar.querySelector('.health-budget__surplus-fill'))).toBeCloseTo((200 / scale) * 100, 1);
  });

  it('one mark when there is no planned deficit, and no break even when the server sends none', () => {
    const { container, unmount } = strip({ budget: { ...budget, maintenance: 1791 } });
    expect(container.querySelectorAll('.health-budget__mark')).toHaveLength(1);
    expect(container.querySelector('.health-budget__mark').textContent).toBe('Goal · break even 1,791');
    unmount();
    const again = strip({ budget });
    expect(again.container.querySelectorAll('.health-budget__mark')).toHaveLength(1);
    expect(screen.getByTestId('budget-terms').textContent).not.toMatch(/deficit|surplus/);
  });

  it('rounds readouts without touching the precise data', () => {
    const precise = Object.freeze({ budget: 2100.4, food: 1280.7, exercise: 0, remaining: 819.7, status: 'under' });
    strip({ budget: precise });
    expect(screen.getByTestId('budget-headline')).toHaveTextContent('820 kcal left');
    expect(screen.getByTestId('budget-terms')).toHaveTextContent('1,281 eaten');
    expect(screen.getByTestId('budget-terms').textContent).not.toContain('burned');
    expect(precise.food).toBe(1280.7);
  });

  it('budget failure renders a setup notice, not a crash', () => {
    const err = new Error('conflict'); err.status = 409;
    strip({ budget: null, budgetError: err, onSetupGoals: () => {} });
    expect(screen.getByRole('button', { name: /set up goals/i })).toBeTruthy();
  });
});

describe('EquationStrip — macros', () => {
  it('shows grams without a bar when no goal is set, keeping the partial marker', () => {
    strip({ budget, macroCoverage: { ...coverage(60, 100, 30), protein: { value: 60, covered: 2, total: 3 } } });
    expect(screen.getByLabelText(/^Protein/)).toHaveTextContent('60+ g');
    expect(screen.getByLabelText(/^Carbs/)).toHaveTextContent('100 g');
    expect(document.querySelector('.health-macro-meter__track')).toBeNull();
  });

  it('draws a bar against each macro goal and flags over-goal', () => {
    strip({ budget, macroCoverage: coverage(88, 135, 82), goals: { macroGoals: { proteinG: 140, carbsG: 180, fatG: 70 } } });
    expect(screen.getByLabelText(/^Protein/)).toHaveTextContent('88 / 140 g');
    const fat = screen.getByLabelText(/^Fat/);
    expect(fat).toHaveTextContent('82 / 70 g');
    expect(fat.className).toContain('health-macro-meter--over');
    const fill = el => parseFloat(el.querySelector('.health-macro-meter__fill').style.width);
    expect(fill(screen.getByLabelText(/^Protein/))).toBeCloseTo((88 / 140) * 100, 1);
    expect(fill(fat)).toBe(100);
  });

  it('uses a compact line without target tracks', () => {
    strip({ budget, macroCoverage: coverage(82, 127, 41), goals: {} });
    expect(document.querySelector('.health-nutrition-line')).toBeTruthy();
    expect(document.querySelectorAll('.health-macro-meter__track')).toHaveLength(0);
  });

  it('collapses the line when no grams or targets are available', () => {
    strip({ budget, macroCoverage: coverage(null, null, null) });
    expect(document.querySelector('.health-nutrition-line')).toBeNull();
    expect(screen.queryByLabelText(/^Protein/)).toBeNull();
  });

  it('keeps known zero grams and shows unknown grams only for a positive target', () => {
    strip({ budget, macroCoverage: coverage(null, 0, null), goals: { macroGoals: { proteinG: 140, carbsG: 0, fatG: -1 } } });
    expect(screen.getByLabelText(/^Protein/)).toHaveTextContent('— / 140 g');
    expect(screen.getByLabelText(/^Carbs/)).toHaveTextContent('0 g');
    expect(screen.queryByLabelText(/^Fat/)).toBeNull();
    expect(document.querySelectorAll('.health-macro-meter__track')).toHaveLength(1);
  });
});

describe('EquationStrip — goal position and energy balance', () => {
  const ranged = { budget: 1791, maintenance: 2291, range: { floor: 1200, top: 1791 }, declared: null, status: 'under' };
  const live = { date: '2026-09-25', today: '2026-09-25' };
  const sept25 = { ...ranged, complete: true, food: 1470, exercise: 311, net: 1159, zone: 'in-range', remaining: 632 };

  const allowances = () => screen.getByRole('group', { name: 'Daily allowances' });

  it('discloses the adjusted limits and their inputs', () => {
    strip({ ...live, budget: sept25 });
    const summary = screen.getByText('Accounting');
    expect(summary.closest('details').open).toBe(false);
    fireEvent.click(summary);
    const table = screen.getByRole('table', { name: 'Calorie accounting' });
    expect(Array.from(table.rows, row => [row.cells[0].textContent, row.cells[1].textContent])).toEqual([
      ['Floor', '1,200 kcal'], ['Adjusted ceiling', '2,102 kcal'], ['Exercise', '311 kcal'],
      ['Intake', '1,470 kcal'], ['Estimated expenditure', '2,602 kcal'],
    ]);
  });

  it('keeps Accounting open while changing dates without showing prior values', () => {
    const { rerender } = strip({ ...live, budget: sept25 });
    const summary = screen.getByText('Accounting');
    fireEvent.click(summary);
    rerender(<EquationStrip loading today={live.today} date="2026-09-24" />);
    expect(summary.closest('details').open).toBe(true);
    expect(screen.getByRole('table')).not.toHaveTextContent('1,470');
    rerender(<EquationStrip budget={{ ...sept25, complete: false, food: 0 }} today={live.today} date="2026-09-24" />);
    expect(screen.getByText('Accounting').closest('details').open).toBe(true);
    expect(screen.getByRole('row', { name: 'Intake 0 kcal' })).toBeVisible();
  });

  it('does not announce a deficit for an incomplete past log', () => {
    strip({ budget: { ...ranged, zone: 'incomplete', complete: false, food: 300 } });
    expect(document.body).not.toHaveTextContent(/deficit/i);
    expect(screen.getByTestId('budget-ruler').getAttribute('aria-label')).not.toMatch(/deficit/i);
  });

  it('shows a surplus on a closed day', () => {
    strip({ ...live, budget: { ...sept25, declared: 'done', zone: 'past-even', food: 2702 } });
    expect(screen.getByTestId('budget-headline')).toHaveTextContent('100 kcal Estimated surplus');
    expect(screen.getByTestId('budget-sub')).toHaveTextContent('600 kcal over goal range');
  });

  it('shows both allowances inside the goal range', () => {
    strip({ ...live, budget: sept25 });
    expect(allowances()).toHaveTextContent(/632 kcal.*Left in goal.*1,132 kcal.*To estimated break-even/);
    expect(screen.getByTestId('budget-ruler').querySelector('[data-budget-available]')).toBeNull();
    expect(screen.getByTestId('budget-ruler').getAttribute('aria-label'))
      .toContain('goal start 1,200, base goal end 1,791, goal end 2,102, break even 2,602');
  });

  it('the terms line is only what was eaten and burned', () => {
    strip({ ...live, budget: sept25 });
    const terms = screen.getByTestId('budget-terms').textContent;
    expect(terms).toContain('1,470 eaten');
    expect(terms).toContain('311 burned');
    expect(terms).not.toMatch(/net|deficit|surplus/);
  });

  it('the logging floor and budget boundaries have distinct key entries', () => {
    strip({ ...live, budget: sept25 });
    expect(screen.getByTestId('budget-key')).toHaveTextContent('Goal start 1,200');
    expect(screen.getByTestId('budget-key')).toHaveTextContent('Base goal end 1,791');
    expect(screen.getByTestId('budget-key')).toHaveTextContent('Goal end 2,102');
    expect(screen.getByTestId('budget-key')).toHaveTextContent('Break even 2,602');
  });

  it('keeps allowances visible under the floor', () => {
    const { container } = strip({ ...live, budget: { ...ranged, food: 800, exercise: 0, net: 800, zone: 'incomplete', remaining: 991 } });
    expect(allowances()).toHaveTextContent(/991 kcal.*Left in goal.*1,491 kcal.*To estimated break-even/);
    expect(container.querySelector('.health-budget__ruler--tentative')).toBeTruthy();
  });

  it('shows over-goal distance and the remaining deficit independently', () => {
    const { container } = strip({ ...live, budget: { ...sept25, food: 2300, net: 1989, zone: 'over', remaining: 198, status: 'over' } });
    expect(allowances()).toHaveTextContent(/198 kcal.*Over goal.*302 kcal.*To estimated break-even/);
    expect(container.querySelector('.health-budget__post--base')).toBeTruthy();
  });

  it('keeps both comparisons on a finished day', () => {
    const { container } = strip({ budget: sept25 }); // strip() defaults to a past date
    expect(screen.getByTestId('budget-headline')).toHaveTextContent('1,132 kcal Estimated deficit');
    expect(screen.getByTestId('budget-sub')).toHaveTextContent('Within goal range');
    expect(screen.getByTestId('budget-ruler').getAttribute('aria-label')).toContain('Within goal range; 1,132 kcal estimated deficit');
    expect(container.querySelector('.health-budget__ruler--finished')).toBeTruthy();
  });

  it('while a portion is dragged, the separate balance follows the preview', () => {
    strip({ ...live, baseline: sept25, budget: { ...sept25, food: 1900, net: 1589, remaining: 202 } });
    expect(allowances()).toHaveTextContent(/202 kcal.*Left in goal.*702 kcal.*To estimated break-even/);
  });

  it('the eaten cursor sits at the true eaten value', () => {
    strip({ ...live, budget: sept25 });
    const cursor = screen.getByTestId('budget-cursor');
    const food = screen.getByTestId('budget-ruler').querySelector('[data-budget-consumed="eaten"]');
    expect(parseFloat(cursor.style.left)).toBeCloseTo(parseFloat(food.style.left) + parseFloat(food.style.width), 1);
  });

  it('no exercise: no workout tier and no base mark', () => {
    const { container } = strip({ ...live, budget: { ...ranged, food: 1470, exercise: 0, net: 1470, zone: 'in-range', remaining: 321 } });
    expect(screen.getByTestId('budget-ruler').querySelector('[data-budget-available="workout"]')).toBeNull();
    expect(container.querySelector('.health-budget__post--base')).toBeNull();
  });

  it('a plan capped at break even: no base mark, and the goal says so', () => {
    const { container } = strip({ ...live, budget: { ...ranged, range: { floor: 1200, top: 1200 }, maintenance: 1100, food: 900, exercise: 0, net: 900, zone: 'incomplete', remaining: 300 } });
    expect(container.querySelector('.health-budget__post--base')).toBeNull();
    expect(screen.getByTestId('budget-key')).toHaveTextContent('Goal end 1,100');
    expect(screen.getByTestId('budget-key')).toHaveTextContent('Break even 1,100');
    expect(container.querySelector('.health-budget__detail').textContent).toContain('Configured base target 1,200');
  });

  it('missing maintenance explicitly leaves energy balance unknown', () => {
    // No maintenance, so no break even: over plan is the whole story.
    strip({ ...live, budget: { ...sept25, maintenance: 0, food: 2300, net: 1989, zone: 'over', remaining: 0, status: 'over' } });
    expect(allowances()).toHaveTextContent(/198 kcal.*Over goal.*unavailable/);
  });

  it('a missed-plan verdict carries the judge and over classes', () => {
    strip({ budget: { ...sept25, food: 2300, net: 1989, zone: 'over', remaining: 198, status: 'over' } });
    const headline = screen.getByTestId('budget-headline');
    expect(headline).toHaveTextContent('302 kcal Estimated deficit');
    expect(screen.getByTestId('budget-sub')).toHaveTextContent('198 kcal over goal range');
    expect(headline.classList.contains('health-budget__headline--job-judge')).toBe(true);
    expect(headline.classList.contains('health-budget__headline--over')).toBe(true);
  });

  it('a budget without a range keeps the legacy bar', () => {
    strip({ ...live, budget: { budget: 1791, maintenance: 2291, food: 1000, exercise: 0, remaining: 791, status: 'under' } });
    expect(screen.queryByTestId('budget-ruler')).toBeNull();
    expect(screen.queryByTestId('budget-sub')).toBeNull();
  });
});

describe('EquationStrip: exercise unknown (J14-A)', () => {
  const closed = { range: { floor: 1200, top: 1800 }, maintenance: 1850, food: 1900, zone: 'over', declared: 'done', complete: true, remaining: 100, status: 'over' };

  it('a finished day shows what was eaten and no verdict anywhere on the card', () => {
    const { container } = strip({ budget: closed });
    expect(screen.getByTestId('budget-headline')).toHaveTextContent('Estimated balance unavailable');
    expect(screen.getByTestId('budget-sub')).toHaveTextContent('Exercise unavailable: no goal verdict');
    expect(screen.getByTestId('budget-terms')).toHaveTextContent('1,900 eaten');
    expect(container.textContent).not.toMatch(/over goal|missed plan|surplus/i);
    expect(screen.getByTestId('budget-ruler')).toHaveAttribute('data-budget-tone', 'unknown');
    expect(screen.getByRole('table', { name: 'Calorie accounting' })).toHaveTextContent(/Adjusted ceilingUnavailable.*ExerciseUnavailable.*Estimated expenditureUnavailable/);
  });

  it('a live day marks both allowances unavailable', () => {
    strip({ date: '2026-09-23', budget: { ...closed, declared: null } });
    expect(screen.getByRole('group', { name: 'Daily allowances' }))
      .toHaveTextContent(/Goal unavailable.*Estimated break-even unavailable/);
  });

  it('an explicit zero keeps its verdict', () => {
    strip({ budget: { ...closed, exercise: 0 } });
    expect(screen.getByTestId('budget-headline')).toHaveTextContent('50 kcal Estimated surplus');
    expect(screen.getByTestId('budget-sub')).toHaveTextContent('100 kcal over goal range');
  });
});
