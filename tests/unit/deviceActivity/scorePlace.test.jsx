// @vitest-environment dayside-dom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { entries, listeners as activityListeners } from '../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
import { PianoActivity, ScorePlaceContext, ScoreRunContext, usePianoPractice, useScorePlace } from '../../../__app_modules/learning/piano/browser/PianoActivity.jsx';
import { createNoteStore } from '../../../__app_modules/learning/piano/browser/PianoKiosk/noteStore.js';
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

let sent;
const practice = () => [...entries.values()].map(e => e.value).find(v => v.schema === 'piano.practice')?.payload;
const record = () => { const place = JSON.stringify(practice()?.place ?? null); if (sent.at(-1) !== place) sent.push(place); };
beforeEach(() => { sent = []; activityListeners.add(record); });
afterEach(() => activityListeners.delete(record));

it('the score player says which bars its page shows; a page turn is one change and a note none', async () => {
  const view = render(<PianoActivity mode="sheetmusic"><MemoryRouter initialEntries={['/?mode=perform']}>
    <ScorePlayer score={{ id: 'files:solo.musicxml', musicXml: '<score/>', title: 'Solo' }} /></MemoryRouter></PianoActivity>);
  await act(async () => {});
  expect(practice().place).toEqual({ contentId: 'files:solo.musicxml', from: 0, to: 1 });
  sent = [JSON.stringify(practice().place)];
  act(() => midi.notes.noteOn(60, 80, Date.now()));
  expect(practice().performing).toBe(true);
  act(() => midi.notes.noteOff(60, Date.now()));
  expect(sent).toHaveLength(1);
  await act(async () => { fireEvent.click(view.getByRole('button', { name: /next page/i })); });
  expect(practice().place).toMatchObject({ from: 3, to: 4 });
  expect(sent).toHaveLength(2);
});

it('a drill and the coach fill in the open score’s place, and take it back when they close', () => {
  const Drill = () => { useScorePlace('bars', { from: 8, to: 11 }); useScorePlace('step', { label: 'Bars 9–12', next: 'Left hand' }); return null; };
  function Host({ open }) {
    const [parts, set] = React.useState({});
    const report = React.useCallback((kind, value) => set(now => ({ ...now, [kind]: value })), []);
    usePianoPractice('a', false, { contentId: 'a', from: 0, to: 3, ...parts.bars, ...parts.step });
    return <ScorePlaceContext.Provider value={report}><ScoreRunContext.Provider value={() => {}}>{open && <Drill />}</ScoreRunContext.Provider></ScorePlaceContext.Provider>;
  }
  const view = render(<Host open />);
  expect(practice().place).toEqual({ contentId: 'a', from: 8, to: 11, label: 'Bars 9–12', next: 'Left hand' });
  view.rerender(<Host open={false} />);
  expect(practice().place).toEqual({ contentId: 'a', from: 0, to: 3 });
});
