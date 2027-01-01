import { SkeletonStage } from '../../../Skeleton.jsx';
import { useMemo } from 'react';
import { ActivePianoProvider, PianoConfigProvider, usePianoRoster } from '../../../PianoConfig.jsx';
import { PianoBreadcrumbProvider } from '../../../PianoBreadcrumbContext.jsx';
import { PianoMidiProvider } from '../../../PianoMidiContext.jsx';
import { PianoPlaybackProvider } from '../../../PianoPlaybackContext.jsx';
import PianoUserContext from '../../../PianoUserContext.jsx';
import { GUEST_PROFILE } from '../../../pianoUser.js';
import IsolatedMemoryRouter from '../office/IsolatedMemoryRouter.jsx';
import { NotationScore } from '../SheetMusic.jsx';
import '../../../../tokens-style.mjs';
import '../../../../PianoApp.scss';
import './ScoreWindow.scss';

const PERFORM = ['/?mode=perform'];
/** Nobody has said who is playing, so nothing is kept under a name. */
const GUEST = { users: [], currentUser: GUEST_PROFILE.id, currentProfile: GUEST_PROFILE, setCurrentUser: () => {} };

function Score({ contentId }) {
  const { loading, pianos } = usePianoRoster();
  const pianoId = useMemo(() => pianos[0]?.id ?? 'default', [pianos]);
  if (loading) return <SkeletonStage />;
  return (
    <ActivePianoProvider pianoId={pianoId} basePath="/piano">
      <PianoUserContext.Provider value={GUEST}>
        <PianoMidiProvider>
          <PianoPlaybackProvider>
            <PianoBreadcrumbProvider>
              <IsolatedMemoryRouter initialEntries={PERFORM}>
                <div className="piano-app score-window"><NotationScore contentId={contentId} /></div>
              </IsolatedMemoryRouter>
            </PianoBreadcrumbProvider>
          </PianoPlaybackProvider>
        </PianoMidiProvider>
      </PianoUserContext.Provider>
    </ActivePianoProvider>
  );
}

/** One piece of sheet music by itself, in Perform, without the piano kiosk around it. */
export default function ScoreWindow({ contentId }) {
  return <PianoConfigProvider><Score contentId={contentId} /></PianoConfigProvider>;
}
