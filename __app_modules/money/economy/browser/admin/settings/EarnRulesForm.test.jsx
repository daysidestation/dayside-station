import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({ overview: vi.fn(), earnRules: { get: vi.fn(), replace: vi.fn(), history: vi.fn(), whatIf: vi.fn() } }));
vi.mock('../economyAdminApi.js', () => ({ economyAdminApi: api }));
const logged = vi.hoisted(() => []);
vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => ({ info: (e, d) => logged.push([e, d]), debug() {}, warn() {}, error() {} }) }) }));
const notify = vi.hoisted(() => vi.fn());
vi.mock('@mantine/notifications', () => ({ notifications: { show: notify } }));

import EarnRulesForm, { firstMonday, parseThresholds, thresholdsComplete, thresholdsText } from './EarnRulesForm.jsx';
import { renderPage } from '../testHarness.jsx';

const KINDS = ['unit', 'section-day', 'section-week', 'day-met', 'week-met', 'ring-threshold', 'ring-contest', 'milestone'];
const RULESET = {
  revision: 3, revisedAt: '2026-11-20T10:00:00Z', revisedBy: 'grown-up', currency: 'silver', makeup: { percent: 50 },
  rules: [
    { id: 'korean-daily', label: 'Korean (each day done)', kind: 'section-day', match: { subject: 'language' }, reward: { silver: 2, gems: 0 } },
    { id: 'rings', label: 'Rings', kind: 'ring-threshold', match: {}, reward: { silver: 0, gems: 0 }, rate: { rings: 100, silver: 1 }, thresholds: [{ at: 250, reward: { silver: 2, gems: 0 } }] },
    { id: 'race-pb', label: 'Personal best', kind: 'milestone', match: { activity: 'race-pb' }, reward: { silver: 1, gems: 1 }, cap: { per: 'week', count: 3 }, makeup: { percent: 0 } },
  ],
  users: { 'kid-one': { multiplier: 2 } },
};

beforeEach(() => {
  cleanup(); notify.mockReset(); logged.length = 0;
  api.overview.mockReset(); Object.values(api.earnRules).forEach((f) => f.mockReset());
  api.earnRules.get.mockResolvedValue({ ok: true, value: { ruleset: RULESET, kinds: KINDS } });
  api.overview.mockResolvedValue({ ok: true, value: { kids: [], roster: [{ person: 'kid-one', name: 'Kid One' }, { person: 'kid-two', name: 'Kid Two' }] } });
});

const ruleRow = (id) => document.querySelector(`[data-rule="${id}"]`);
const tieSelect = (id, currency) => within(ruleRow(id)).getByLabelText(`${id} ${currency} tie`, { selector: 'input' });
const pickTie = (id, currency, mode) => {
  const input = tieSelect(id, currency);
  fireEvent.click(input);
  const list = document.getElementById(input.getAttribute('aria-controls'));
  fireEvent.click(within(list).getByRole('option', { name: mode, hidden: true }));
};

describe('EarnRulesForm', () => {
  it('shows one row per rule with what it pays, its makeup penalty and its cap', async () => {
    renderPage(<EarnRulesForm />);
    expect(await screen.findByDisplayValue('Korean (each day done)')).toBeInTheDocument();
    expect(screen.getByText(/Revision 3, saved/)).toBeInTheDocument();
    expect(within(ruleRow('korean-daily')).getByLabelText('korean-daily silver')).toHaveValue('2');
    expect(within(ruleRow('korean-daily')).getByLabelText('korean-daily subject')).toHaveValue('language');
    expect(within(ruleRow('rings')).getByLabelText('rings thresholds')).toHaveValue('250:2');
    expect(within(ruleRow('race-pb')).getByLabelText('race-pb cap')).toHaveValue('3');
    expect(within(ruleRow('race-pb')).getByLabelText('race-pb makeup')).toHaveValue('0');
    expect(screen.getByLabelText('household makeup')).toHaveValue('50');
  });

  it('edits rates, removes a rule, adds one and saves the document (rules + makeup, users left to the server)', async () => {
    renderPage(<EarnRulesForm />);
    await screen.findByDisplayValue('Korean (each day done)');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(within(ruleRow('korean-daily')).getByLabelText('korean-daily silver'), { target: { value: '3' } });
    // typed a character at a time: the text is never rewritten under the cursor
    const th = within(ruleRow('rings')).getByLabelText('rings thresholds');
    const typed = '250:2, 500:4+1';
    for (let n = '250:2'.length + 1; n <= typed.length; n += 1) {
      fireEvent.change(th, { target: { value: typed.slice(0, n) } });
      expect(th).toHaveValue(typed.slice(0, n));
    }
    fireEvent.blur(th);
    expect(th).toHaveValue('250:2, 500:4+1');
    fireEvent.click(within(ruleRow('race-pb')).getByRole('button', { name: 'Remove race-pb' }));
    fireEvent.change(screen.getByLabelText('New rule id'), { target: { value: 'green-day' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    api.earnRules.replace.mockResolvedValue({ ok: true, value: { ...RULESET, revision: 4 } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.earnRules.replace).toHaveBeenCalledTimes(1));
    const doc = api.earnRules.replace.mock.calls[0][0];
    expect(Object.keys(doc).sort()).toEqual(['makeup', 'rules']);
    expect(doc.makeup).toEqual({ percent: 50 });
    expect(doc.rules.map((r) => r.id)).toEqual(['korean-daily', 'rings', 'green-day']);
    expect(doc.rules[0].reward).toEqual({ silver: 3, gems: 0 });
    expect(doc.rules[1].thresholds).toEqual([{ at: 250, reward: { silver: 2 } }, { at: 500, reward: { silver: 4, gems: 1 } }]);
    expect(doc.rules[2]).toEqual({ id: 'green-day', label: 'green-day', kind: 'day-met', reward: { silver: 1, gems: 0 } });
    await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Earn rules saved', message: 'Revision 4.' })));
    await waitFor(() => expect(api.earnRules.get).toHaveBeenCalledTimes(2));
  });

  it('keeps a tie map, a pearl reward and awardsFrom through an edit and save', async () => {
    const tie = { silver: 'all', gems: 'split' };
    const rules = [
      { id: 'race', label: 'Race', kind: 'activity-contest', match: { activity: 'race' }, reward: { silver: 2, gems: 1 }, tie, award: { category: 'racing', group: 'games' } },
      { id: 'variety', label: 'Variety', kind: 'activity-variety', match: { activity: 'game-variety' }, count: 4, reward: { silver: 0, gems: 0, pearls: 1 } },
      { id: 'certs', label: 'Certifications', kind: 'activity-variety', match: { activity: 'piano-certifications' }, count: 5, reward: { pearls: 1 } },
    ];
    api.earnRules.get.mockResolvedValue({ ok: true, value: { ruleset: { ...RULESET, awardsFrom: '2026-12-28', rules }, kinds: [...KINDS, 'activity-contest', 'activity-variety'] } });
    api.earnRules.replace.mockResolvedValue({ ok: true, value: { ...RULESET, revision: 4 } });
    renderPage(<EarnRulesForm />);
    await screen.findByDisplayValue('Race');
    expect(within(ruleRow('certs')).getByLabelText('certs certifications')).toHaveValue('5');
    expect(tieSelect('race', 'silver')).toHaveValue('all');
    expect(tieSelect('race', 'gems')).toHaveValue('split');
    expect(within(ruleRow('variety')).getByLabelText('variety pearls')).toHaveValue('1');
    expect(within(ruleRow('variety')).getByLabelText('variety activity')).toHaveValue('game-variety');
    fireEvent.change(within(ruleRow('variety')).getByLabelText('variety games'), { target: { value: '5' } });
    fireEvent.change(within(ruleRow('variety')).getByLabelText('variety silver'), { target: { value: '3' } });
    fireEvent.change(within(ruleRow('race')).getByLabelText('race silver'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.earnRules.replace).toHaveBeenCalled());
    const doc = api.earnRules.replace.mock.calls[0][0];
    expect(doc.awardsFrom).toBe('2026-12-28');
    expect(doc.rules[0]).toMatchObject({ tie, reward: { silver: 4, gems: 1 } });
    expect(doc.rules[1]).toMatchObject({ count: 5, reward: { silver: 3, pearls: 1 } });
  });

  it('fixes what the server refuses: pearls, award metadata and a tie per currency', async () => {
    const race = { id: 'race', label: 'Race', kind: 'activity-contest', match: { activity: 'race' }, reward: { silver: 2, gems: 0 }, tie: 'all' };
    const rules = [
      { ...race }, { ...race, id: 'maze', label: 'Maze', tie: { silver: 'split', gems: 'all', pearls: 'none' } },
      { ...race, id: 'hill', label: 'Hill', tie: { silver: 'all', gems: 'split' } },
      { id: 'move', label: 'Move', kind: 'ring-days', match: {}, reward: { silver: 0, gems: 0 } },
    ];
    api.earnRules.get.mockResolvedValue({ ok: true, value: { ruleset: { ...RULESET, rules }, kinds: [...KINDS, 'activity-contest', 'ring-days'] } });
    api.earnRules.replace.mockResolvedValue({ ok: true, value: { ...RULESET, revision: 4 } });
    renderPage(<EarnRulesForm />);
    await screen.findByDisplayValue('Race');
    const field = (id, name) => within(ruleRow(id)).queryByLabelText(`${id} ${name}`);
    const type = (id, name, value) => fireEvent.change(field(id, name), { target: { value } });
    expect(field('move', 'category')).toBeNull();
    expect(field('move', 'silver tie')).toBeNull();
    type('move', 'pearls', '1');
    type('move', 'category', 'moving');
    type('move', 'award label', 'Moving');
    type('race', 'gems', '1');
    type('race', 'category', 'racing');
    pickTie('race', 'gems', 'split');
    pickTie('maze', 'gems', 'split');
    pickTie('hill', 'gems', 'all');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.earnRules.replace).toHaveBeenCalled());
    const [r, maze, hill, move] = api.earnRules.replace.mock.calls[0][0].rules;
    expect(r).toMatchObject({ tie: { silver: 'all', gems: 'split' }, reward: { silver: 2, gems: 1 }, award: { category: 'racing' } });
    expect(maze.tie).toEqual({ silver: 'split', gems: 'split', pearls: 'none' });
    expect(hill.tie).toBe('all');
    expect(move).toMatchObject({ reward: { pearls: 1 }, award: { category: 'moving', label: 'Moving' } });
  });

  it('sets and clears when a rule starts and ends, and says which days an award needs', async () => {
    const rules = [
      { id: 'move', label: 'Move', kind: 'ring-days', match: {}, reward: { silver: 1, gems: 0 }, effective: { to: '2027-01-03' } },
      { id: 'green', label: 'Green', kind: 'day-met', match: {}, reward: { silver: 1, gems: 0 }, effective: { from: '2026-12-28' } },
    ];
    api.earnRules.get.mockResolvedValue({ ok: true, value: { ruleset: { ...RULESET, awardsFrom: '2026-12-28', rules }, kinds: KINDS } });
    api.earnRules.replace.mockResolvedValue({ ok: true, value: { ...RULESET, revision: 4 } });
    renderPage(<EarnRulesForm />);
    await screen.findByDisplayValue('Move');
    const hint = 'Starts on a Monday, ends on a Sunday';
    const type = (id, name, value) => fireEvent.change(within(ruleRow(id)).getByLabelText(`${id} ${name}`), { target: { value } });
    expect(screen.queryByText(hint)).toBeNull();
    type('move', 'pearls', '1');
    expect(within(ruleRow('move')).getByText(hint)).toBeInTheDocument();
    type('move', 'from', '2026-12-28');
    type('move', 'to', '');
    type('green', 'from', '');
    fireEvent.change(screen.getByLabelText('New rule id'), { target: { value: 'fresh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.earnRules.replace).toHaveBeenCalled());
    const [move, green, fresh] = api.earnRules.replace.mock.calls[0][0].rules;
    expect(move.effective).toEqual({ from: '2026-12-28' });
    expect(green).not.toHaveProperty('effective');
    expect(fresh.effective).toEqual({ from: firstMonday('2026-12-28') });
  });

  it('starts a new rule on the later of awardsFrom and next Monday', () => {
    expect(firstMonday('2026-12-28', new Date(2026, 11, 22, 23))).toBe('2026-12-28');
    expect(firstMonday('2026-12-28', new Date(2027, 0, 10, 23))).toBe('2027-01-11'); // a Sunday
    expect(firstMonday('2026-12-28', new Date(2027, 0, 11, 1))).toBe('2027-01-18'); // a Monday: this week has begun
  });

  it('a loaded revision brings its own awardsFrom, like its makeup', async () => {
    api.earnRules.get.mockResolvedValue({ ok: true, value: { ruleset: { ...RULESET, awardsFrom: '2026-12-28' }, kinds: KINDS } });
    api.earnRules.history.mockResolvedValue({ ok: true, value: [{ ...RULESET, revision: 2 }] });
    api.earnRules.replace.mockResolvedValue({ ok: true, value: { ...RULESET, revision: 4 } });
    renderPage(<EarnRulesForm />);
    expect(await screen.findByText('Gems and pearls from 2026-12-28.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Load into editor' }));
    expect(screen.queryByText('Gems and pearls from 2026-12-28.')).toBeNull();
    expect(screen.getByText('This revision has no gem and pearl start date. Saving turns those rules off.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.earnRules.replace).toHaveBeenCalled());
    expect(api.earnRules.replace.mock.calls[0][0].awardsFrom).toBeNull();
  });

  it('shows the server refusal as is', async () => {
    renderPage(<EarnRulesForm />);
    await screen.findByDisplayValue('Korean (each day done)');
    fireEvent.change(within(ruleRow('korean-daily')).getByLabelText('korean-daily subject'), { target: { value: '' } });
    api.earnRules.replace.mockResolvedValue({ ok: false, code: 'ERROR', message: 'rules[0] (section-day) needs match.subject' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('rules[0] (section-day) needs match.subject')).toBeInTheDocument();
    // the emptied match field is removed, not sent as ''
    expect(api.earnRules.replace.mock.calls[0][0].rules[0].match).toEqual({});
  });

  it('loads an earlier revision into the editor from the history', async () => {
    api.earnRules.history.mockResolvedValue({ ok: true, value: [{ ...RULESET, revision: 2, rules: [RULESET.rules[0]] }] });
    renderPage(<EarnRulesForm />);
    await screen.findByDisplayValue('Korean (each day done)');
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Load into editor' }));
    expect(screen.getByText('Revision 2 is loaded into the editor. Save makes it the next revision.')).toBeInTheDocument();
    expect(screen.queryByText(/Saving turns those rules off/)).toBeNull();
    expect(ruleRow('rings')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
  });

  it('what-if: paid against the current rules per child, with the way to Corrections', async () => {
    // The server's shape: a map per currency (CorrectionsService.weekRows).
    api.earnRules.whatIf.mockResolvedValue({ ok: true, value: { ledgerStore: 'journal', rows: [
      { person: 'kid-one', week: '2026-11-23', paid: { silver: 20, gems: 1 }, owed: { silver: 26, gems: 1 } },
      { person: 'kid-two', week: '2026-11-23', paid: { silver: 12, gems: 0 }, owed: { silver: 12, gems: 0 } },
    ] } });
    renderPage(<EarnRulesForm />);
    await screen.findByDisplayValue('Korean (each day done)');
    fireEvent.change(screen.getByLabelText('Study week (any day of it; empty: this week)'), { target: { value: '2026-11-25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    await waitFor(() => expect(api.earnRules.whatIf).toHaveBeenCalledWith('2026-11-25'));
    const table = await screen.findByLabelText('What if');
    const one = table.querySelector('[data-person="kid-one"]');
    expect(within(one).getByText('Kid One')).toBeInTheDocument();
    expect(within(one).getByTitle('20 silver')).toBeInTheDocument();
    expect(within(one).getByTitle('26 silver')).toBeInTheDocument();
    expect(within(one).getByTitle('6 silver')).toHaveTextContent('+6');
    expect(within(one).getByRole('link', { name: 'Backfill…' })).toHaveAttribute('href', '/admin/economy/corrections?kind=backfill&week=2026-11-23&person=kid-one');
    const two = table.querySelector('[data-person="kid-two"]');
    expect(within(two).getByText('no difference')).toBeInTheDocument();
    expect(within(two).queryByRole('link')).toBeNull();
  });

  it('what-if: a difference in gems alone counts, and a clawback leads to Reprice', async () => {
    api.earnRules.whatIf.mockResolvedValue({ ok: true, value: { ledgerStore: 'journal', rows: [
      { person: 'kid-one', week: '2026-11-23', paid: { silver: 5, gems: 0 }, owed: { silver: 5, gems: 2 } },
      { person: 'kid-two', week: '2026-11-23', paid: { silver: 9 }, owed: { silver: 4 } },
    ] } });
    renderPage(<EarnRulesForm />);
    await screen.findByDisplayValue('Korean (each day done)');
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    const table = await screen.findByLabelText('What if');
    const one = table.querySelector('[data-person="kid-one"]');
    expect(within(one).getAllByTitle('2 gems').at(-1)).toHaveTextContent('+2');
    expect(within(one).getByRole('link', { name: 'Backfill…' })).toBeInTheDocument();
    expect(within(one).queryByText(/NaN/)).toBeNull();
    const two = table.querySelector('[data-person="kid-two"]');
    expect(within(two).getByTitle('-5 silver')).toHaveTextContent('−5');
    expect(within(two).getByRole('link', { name: 'Reprice…' })).toHaveAttribute('href', '/admin/economy/corrections?kind=reprice&week=2026-11-23&person=kid-two');
  });

  it('what-if: gems overpaid alone leads to Adjust (reprice takes silver only); an unknown child is not compared', async () => {
    api.earnRules.whatIf.mockResolvedValue({ ok: true, value: { ledgerStore: 'journal', rows: [
      { person: 'kid-one', week: '2026-11-23', paid: { silver: 5, gems: 3 }, owed: { silver: 5, gems: 1 } },
      { person: 'kid-two', week: '2026-11-23', paid: { silver: 4, gems: 0 }, owed: null },
    ] } });
    renderPage(<EarnRulesForm />);
    await screen.findByDisplayValue('Korean (each day done)');
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    const table = await screen.findByLabelText('What if');
    const one = table.querySelector('[data-person="kid-one"]');
    expect(within(one).queryByRole('link', { name: 'Reprice…' })).toBeNull();
    expect(within(one).getByRole('link', { name: 'Adjust…' })).toHaveAttribute('href', '/admin/economy/kids/kid-one');
    const two = table.querySelector('[data-person="kid-two"]');
    expect(within(two).getByText(/not compared: the earnings preview does not know this child/)).toBeInTheDocument();
    expect(within(two).queryByRole('link')).toBeNull();
    expect(screen.getByTestId('what-if-note')).toHaveTextContent('Backfill pays only the earning lines the payout has not paid yet');
  });

  it('what-if before the ledger switch: a banner, no differences and no Backfill or Reprice', async () => {
    api.earnRules.whatIf.mockResolvedValue({ ok: true, value: { ledgerStore: 'per-user', rows: [
      { person: 'kid-one', week: '2026-11-23', paid: { silver: 0 }, owed: { silver: 26 } },
    ] } });
    renderPage(<EarnRulesForm />);
    await screen.findByDisplayValue('Korean (each day done)');
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    const table = await screen.findByLabelText('What if');
    expect(screen.getByTestId('ledger-not-switched')).toHaveTextContent("Children's coins are still in the per-user ledgers");
    const one = table.querySelector('[data-person="kid-one"]');
    expect(within(one).getByText('not compared until the ledger switch')).toBeInTheDocument();
    expect(within(one).queryByRole('link')).toBeNull();
    expect(within(one).getByText('Backfill…')).toHaveAttribute('aria-disabled', 'true');
  });

  it('writes thresholds while typing only once the text is complete, and on blur', async () => {
    renderPage(<EarnRulesForm />);
    await screen.findByDisplayValue('Korean (each day done)');
    const th = within(ruleRow('rings')).getByLabelText('rings thresholds');
    fireEvent.change(th, { target: { value: '250:2, 7' } });
    fireEvent.change(th, { target: { value: '250:2, 75' } });
    fireEvent.change(th, { target: { value: '250:2, 750:' } });
    expect(th).toHaveValue('250:2, 750:');
    fireEvent.change(th, { target: { value: '250:2, 750:6' } });
    fireEvent.change(th, { target: { value: '250:2, 750:6+' } });
    fireEvent.change(th, { target: { value: '250:2, 750:6+2' } });
    api.earnRules.replace.mockResolvedValue({ ok: true, value: { ...RULESET, revision: 4 } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.earnRules.replace).toHaveBeenCalled());
    expect(api.earnRules.replace.mock.calls[0][0].rules[1].thresholds).toEqual([{ at: 250, reward: { silver: 2 } }, { at: 750, reward: { silver: 6, gems: 2 } }]);
  });

  it('round-trips threshold text', () => {
    const list = parseThresholds('250:2, 500:3+1');
    expect(list).toEqual([{ at: 250, reward: { silver: 2 } }, { at: 500, reward: { silver: 3, gems: 1 } }]);
    expect(thresholdsText(list)).toBe('250:2, 500:3+1');
    const pearls = [{ at: 250, reward: { silver: 2, gems: 0, pearls: 1 } }];
    expect(thresholdsText(pearls)).toBe('250:2+0+1');
    expect(parseThresholds('250:2+0+1')).toEqual(pearls);
    expect(thresholdsComplete('250:2+0+1')).toBe(true);
  });
});

it('previews a learner multiplier and opt-in certification target before saving for Monday', async () => {
  const nextMonday = '2027-01-04';
  api.earnRules.get.mockResolvedValue({ ok: true, value: { nextMonday, learners: ['kid-one'], kinds: [...KINDS, 'activity-variety'],
    ruleset: { ...RULESET, awardsFrom: '2026-12-28' } } });
  api.earnRules.preview = vi.fn().mockResolvedValue({ ok: true, value: { week: nextMonday, contests: [], exposure: { gemGold: 0, pearlGold: 1 } } });
  api.earnRules.replace.mockResolvedValue({ ok: true, value: { revision: 4 } });
  renderPage(<EarnRulesForm />);
  fireEvent.change(await screen.findByLabelText('kid-one Silver multiplier'), { target: { value: '1.5' } });
  fireEvent.click(screen.getByText('Add certification goal'));
  fireEvent.change(screen.getByLabelText('pearl-certifications certifications'), { target: { value: '6' } });
  fireEvent.click(screen.getByText('Preview exposure'));
  await screen.findByText(/1 Gold in Pearls/);
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.earnRules.replace).toHaveBeenCalled());
  const doc = api.earnRules.replace.mock.calls[0][0];
  expect(doc).toMatchObject({ baseRevision: 3, effectiveFrom: nextMonday, users: { 'kid-one': { multiplier: 1.5 } } });
  expect(doc.rules.at(-1)).toMatchObject({ count: 6, effective: { from: nextMonday } });
});
