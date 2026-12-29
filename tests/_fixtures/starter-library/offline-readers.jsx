import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles.css';
import { SinglePlayer } from '../../../__capabilities/playback/browser/player/components/SinglePlayer.jsx';
import FitnessApp from '../../../__app_modules/wellness/fitness/browser/FitnessApp.jsx';
import { ActivePianoProvider } from '../../../__app_modules/learning/piano/browser/PianoKiosk/PianoConfig.jsx';
import { PianoUserProvider } from '../../../__app_modules/learning/piano/browser/PianoKiosk/PianoUserContext.jsx';
import PianoMidiContext from '../../../__app_modules/learning/piano/browser/PianoKiosk/PianoMidiContext.jsx';
import { PianoPlaybackProvider } from '../../../__app_modules/learning/piano/browser/PianoKiosk/PianoPlaybackContext.jsx';
import { PianoBreadcrumbProvider } from '../../../__app_modules/learning/piano/browser/PianoKiosk/PianoBreadcrumbContext.jsx';
import { Videos } from '../../../__app_modules/learning/piano/browser/PianoKiosk/modes/Videos/Videos.jsx';
import InstalledScore from '../../../__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/InstalledScore.jsx';
import { SchoolSurfaceProvider } from '../../../__app_modules/learning/school/browser/portal/SchoolSurface.jsx';
import { SchoolProfileProvider } from '../../../__app_modules/learning/school/browser/identity/SchoolProfileContext.jsx';
import LearningContentReader from '../../../__app_modules/learning/school/browser/catalog/LearningContentReader.jsx';
import { TVMenu } from '../../../__app_modules/media/media-library/browser/menu/Menu.jsx';
import { ShowView } from '../../../__app_modules/media/media-library/browser/menu/ShowView.jsx';
import { SeasonView } from '../../../__app_modules/media/media-library/browser/menu/SeasonView.jsx';
import ArtMode from '../../../frontend/src/composition/screens/widgets/ArtMode.jsx';

const piano = {
  videos: {}, voices: [], midi: {}, inactivityMinutes: 10,
  keyboard: { startNote: 21, endNote: 108 }, sheetmusic: { learn: { roadmap: true } },
};

// No browser permission or physical MIDI input is needed by this station.
const emptyNotes = { activeNotes: new Map(), noteHistory: [], sustainPedal: false, isPlaying: false };
const noop = () => {};
const localKeyboard = {
  connected: false, subscribe: () => noop, subscribeRaw: () => noop,
  releaseNote: noop, sendNoteAt: noop, sendNoteOffAt: noop, sendPanic: noop,
  notes: { subscribe: () => noop, getSnapshot: () => emptyNotes },
};

function Piano({ children }) {
  return <ActivePianoProvider pianoId="fixture" config={piano}>
    <PianoUserProvider pianoId="fixture">
      <PianoMidiContext.Provider value={localKeyboard}>
        <PianoPlaybackProvider><PianoBreadcrumbProvider>{children}</PianoBreadcrumbProvider></PianoPlaybackProvider>
      </PianoMidiContext.Provider>
    </PianoUserProvider>
  </ActivePianoProvider>;
}

// The shelves where a household meets the posters before it opens a title.
const everything = { contentId: 'starter:' };
function Shelf({ name }) {
  if (name === 'show') return <ShowView contentId="starter:tv/series" depth={0} />;
  if (name === 'season') return <SeasonView contentId="starter:tv/s01" depth={0} />;
  return <TVMenu list={everything} depth={0} />;
}

// Select the production reader for the item installed at this station.
function Activity({ category, itemId, lesson }) {
  if (category === 'fitness') return <Routes><Route path="/fitness/*" element={<FitnessApp />} /></Routes>;
  if (category === 'piano') return <Routes><Route path="/piano/videos/*" element={<Piano><Videos /></Piano>} /></Routes>;
  if (category === 'sheet-music') return <Piano><InstalledScore contentId={itemId} /></Piano>;
  if (category === 'school') return <SchoolSurfaceProvider><SchoolProfileProvider>
    <LearningContentReader module={lesson.lesson.modules[0]} onExit={() => history.back()} />
  </SchoolProfileProvider></SchoolSurfaceProvider>;
  if (category === 'artwork') return <ArtMode collection="starter" transition="crossfade" />;
  return <SinglePlayer contentId={itemId} wrapWithContainer={false} suppressLocalOverlay clear={() => {}} />;
}

async function mount() {
  const query = new URLSearchParams(location.search);
  const category = query.get('activity');
  if (query.has('shelf')) {
    createRoot(document.getElementById('root')).render(
      <div style={{ height: '100vh', position: 'relative' }}><Shelf name={query.get('shelf')} /></div>);
    return;
  }
  const item = query.get('item');
  const result = await fetch('/installed/' + encodeURIComponent(category) + (item ? '?item=' + encodeURIComponent(item) : ''));
  if (!result.ok) throw new Error('Missing verified selection');
  const selected = await result.json();
  createRoot(document.getElementById('root')).render(
    <MantineProvider>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <div style={{ height: '100vh', position: 'relative' }}><Activity {...selected} /></div>
      </BrowserRouter>
    </MantineProvider>
  );
}
mount();
