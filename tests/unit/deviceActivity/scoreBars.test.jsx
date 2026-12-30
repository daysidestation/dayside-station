// @vitest-environment dayside-dom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { entries, listeners as activityListeners } from '../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
import { PianoActivity, ScorePlaceContext, ScoreRunContext, usePianoPractice, useScorePlace } from '../../../__app_modules/learning/piano/browser/PianoActivity.jsx';
import { createNoteStore } from '../../../__app_modules/learning/piano/browser/PianoKiosk/noteStore.js';
import { keepsScreen } from '../../../shared/contracts/device-activity/moving.mjs';
import ScorePlayer from '../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/ScorePlayer.jsx';

vi.mock('../../../frontend/src/lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn(async () => ({})) }));
vi.mock('../../../frontend/src/hooks/useWebSocket.js', () => ({ useWebSocketSubscription: () => {} }));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoUserContext.jsx', () => ({ usePianoUser: () => ({ currentUser: 'guest' }) }));
const midi = { activeNotes: new Map(), connected: true, notes: createNoteStore(), subscribe: () => () => {}, subscribeRaw: () => () => {},
  releaseNote: vi.fn(), sendNoteAt: vi.fn(), sendNoteOffAt: vi.fn(), sendPanic: vi.fn() };
const config = { keyboard: { startNote: 21, endNote: 108 }, sheetmusic: { defaultMode: 'perform', learn: { roadmap: false } } };
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoConfig.jsx', () => ({
  usePianoKioskConfig: () => ({ config }), usePianoKioskConfigOptional: () => ({ config }) }));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/usePianoPlayback.js', () => ({ usePianoPlayback: () => ({ setPlaying: () => {} }) }));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoBreadcrumbContext.jsx', () => ({ usePianoBreadcrumb: () => {} }));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/useReloadGuard.js', () => ({ default: () => {} }));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoMidiContext.jsx', () => ({
  usePianoMidi: () => midi, usePianoMidiNotes: () => ({ isPlaying: false, activeNotes: midi.activeNotes }) }));
// Two systems of two bars. Bar 0 is a pickup; bar 2 has no notes, so the engraver's list skips it, as it does in a real file.
vi.mock('../../../__capabilities/music-notation/browser/renderers/MusicXmlRenderer.jsx', () => ({
  MusicXmlRenderer: ({ onLayout, onReady, scale, transpose = 0, children }) => {
    React.useEffect(() => {
      const bars = [[0, 0], [1, 0], [3, 1], [4, 1]];
      const steps = bars.map(([measure, system], i) => ({ onsetQuarter: i, measure, number: measure,
        notes: [{ midi: 60 + i, staff: 0, x: 100, top: 20 + system * 200, bottom: 30 + system * 200 }] }));
      const bound = system => ({ left: 40, right: 200, top: 10 + system * 200, bottom: 50 + system * 200 });
      onLayout({ width: 800, height: 400, tempoEntries: [{ onsetQuarter: 0, bpm: 60 }], flow: 'wrapped', scale, transpose,
        staffBoxes: [0, 1].map(system => ({ system, staff: 0, top: 10 + system * 200, left: 40, right: 300, lineSpacing: 10 })),
        measures: steps.map((step, i) => ({ index: step.measure, number: step.number, firstStep: i, lastStep: i })),
        measureBounds: [bound(0), bound(0), bound(1), bound(1), bound(1)],
        events: steps.map(step => ({ midi: step.notes[0].midi, onsetQuarter: step.onsetQuarter, x: 100, top: 20, bottom: 30 })),
        notes: steps.map(step => ({ ...step.notes[0], onsetQuarter: step.onsetQuarter, durationQuarters: 1 })), steps });
      onReady?.();
    }, [onLayout, onReady, scale, transpose]);
    return <div>{children}</div>;
  },
}));

const SOLO = `<score-partwise><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${
  [0, 1, 2, 3, 4].map(n => `<measure number="${n}"/>`).join('')}</part></score-partwise>`;
let sent;
const practice = () => [...entries.values()].map(e => e.value).find(v => v.schema === 'piano.practice')?.payload;
const bars = () => [...entries.values()].map(e => e.value).find(v => v.schema === 'piano.practice')?.progress?.[0];
const record = () => { const steps = JSON.stringify(bars() ?? null); if (sent.at(-1) !== steps) sent.push(steps); };
beforeEach(() => { sent = []; activityListeners.add(record); });
afterEach(() => activityListeners.delete(record));

it('the score player says which bars its page shows; a page turn is one change and a note none', async () => {
  const view = render(<PianoActivity mode="sheetmusic"><MemoryRouter initialEntries={['/?mode=perform']}>
    <ScorePlayer score={{ id: 'files:solo.musicxml', musicXml: SOLO, title: 'Solo' }} /></MemoryRouter></PianoActivity>);
  await act(async () => {});
  expect(bars()).toEqual({ key: 'bars', kind: 'sequence', unit: 'items', noun: 'measure', direction: 'up', rate: 0, advancing: false, contentId: 'files:solo.musicxml', current: 1, to: 2, total: 5 });
  expect(practice().exercise).toBe('Solo'); // every viewer prints this, so it is the title and never the file
  expect(keepsScreen([...entries.values()].map(e => e.value))).toBe(true);
  sent = [JSON.stringify(bars())];
  act(() => midi.notes.noteOn(60, 80, Date.now()));
  expect(practice().performing).toBe(true);
  act(() => midi.notes.noteOff(60, Date.now()));
  expect(sent).toHaveLength(1);
  await act(async () => { fireEvent.click(view.getByRole('button', { name: /next page/i })); });
  expect(bars()).toMatchObject({ current: 4, to: 5 });
  expect(sent).toHaveLength(2);
});

it('with the whole piece on screen it says the bar being played, and all of them when nobody knows it', () => {
  function Host({ from = 0, playing }) { usePianoPractice('a', true, { contentId: 'a', from, to: 7, count: 8, playing }, '/art/a.jpg'); return null; }
  const view = render(<Host />);
  expect(bars()).toMatchObject({ current: 1, to: 8, total: 8 });
  expect(practice().cover).toBe('/art/a.jpg');
  view.rerender(<Host playing={2} />);
  expect(bars()).toMatchObject({ current: 3, to: 3, total: 8 });
  view.rerender(<Host from={4} playing={5} />);
  expect(bars()).toMatchObject({ current: 5, to: 8, total: 8 }); // a part of the piece is a place already
});

it('a drill and the coach fill in the open score’s bars, and take them back when they close', () => {
  const Drill = () => { useScorePlace('bars', { from: 8, to: 11 }); useScorePlace('step', { label: 'Bars 9–12', next: 'Left hand' }); return null; };
  function Host({ open }) {
    const [parts, set] = React.useState({});
    const report = React.useCallback((kind, value) => set(now => ({ ...now, [kind]: value })), []);
    usePianoPractice('a', false, { contentId: 'a', from: 0, to: 3, ...parts.bars, ...parts.step });
    return <ScorePlaceContext.Provider value={report}><ScoreRunContext.Provider value={() => {}}>{open && <Drill />}</ScoreRunContext.Provider></ScorePlaceContext.Provider>;
  }
  const view = render(<Host open />);
  expect(bars()).toEqual({ key: 'bars', kind: 'sequence', unit: 'items', noun: 'measure', direction: 'up', rate: 0, advancing: false, contentId: 'a', current: 9, to: 12, label: 'Bars 9–12', next: 'Left hand' });
  view.rerender(<Host open={false} />);
  expect(bars()).toEqual({ key: 'bars', kind: 'sequence', unit: 'items', noun: 'measure', direction: 'up', rate: 0, advancing: false, contentId: 'a', current: 1, to: 4 });
});
