import { useNavigate } from 'react-router-dom';
import Icon from '../../ui/icons/Icon.jsx';
import { usePianoKioskConfig } from '../PianoConfig.jsx';
import { usePianoUser } from '../PianoUserContext.jsx';
import { resolveProfile } from '../pianoUser.js';
import { StageMounted, useStage } from './StageContext.js';
import { ApplauseCard, PictureCard, RestCard, UpNextCard } from './StageCards.jsx';
import StageSong from './StageSong.jsx';
import { StageMusic } from './StageMusic.jsx';
import './PianoStage.scss';

/**
 * `<piano>/stage`: the piano during a live event run from a phone. It shows only
 * what the last stage command asked for. The one control on a card is the way
 * back to the piano's own menu.
 */
export function PianoStage() {
  const navigate = useNavigate();
  const { basePath } = usePianoKioskConfig();
  const { users } = usePianoUser();
  const { view, title, backdrop, toRest } = useStage();
  const profile = resolveProfile(users, view.userId);
  const song = view.action === 'karaoke';
  return (
    <main className="piano-stage" data-view={view.action}>
      {/* Keyed by command, so the same one sent twice starts over. */}
      {song && <StageSong key={view.seq} view={view} />}
      {view.action === 'up-next' && <UpNextCard key={view.seq} profile={profile} piece={view.piece} />}
      {view.action === 'applause' && <ApplauseCard key={view.seq} profile={profile} />}
      {view.action === 'rest' && <RestCard title={title} image={backdrop} token={view.seq} />}
      {view.action === 'picture' && <PictureCard key={view.seq} image={view.image} title={title} token={view.seq} />}
      {(view.action === 'rest' || view.action === 'picture') && view.music && <StageMusic music={view.music} />}
      {['up-next', 'applause', 'black'].includes(view.action) && <StageMounted token={view.seq} />}
      <button
        type="button"
        className="piano-stage__leave"
        aria-label={song ? 'End the song' : 'Piano menu'}
        onClick={() => (song ? toRest(view.seq, 'song-ended') : navigate(basePath))}
      >
        <Icon name={song ? 'close' : 'piano'} />
      </button>
    </main>
  );
}

export default PianoStage;
