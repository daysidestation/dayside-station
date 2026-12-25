import { useContext } from 'react';
import PianoUserContext from '../../PianoUserContext.jsx';
import useKaraokeSchoolAccess, { KARAOKE_SCHOOL_MESSAGE, KARAOKE_SUPERVISOR_MESSAGE } from '../../useKaraokeSchoolAccess.js';
import { Karaoke } from '../Karaoke/Karaoke.jsx';
// The closed-karaoke panel wears the Games gate's lock card: the same piano,
// the same way of saying "not yet".
import '../Games/GameGate.scss';

/**
 * Singalong — the karaoke menu entry. Renders the purpose-built Karaoke song
 * browser (category tabs over the configured Karaoke show,
 * `config.karaoke.plexShow`); each pick plays through SingalongPlayer's karaoke
 * chrome (no keyboard/staff/circle-of-fifths). Lives at /piano/singalong.
 *
 * Closed by the shared household decision: schoolwork first, then a grown-up
 * at home. This panel is also what a child is left on when karaoke closes
 * mid-song, so it says which.
 */
export function Singalong() {
  // The selected profile, if the piano's providers are up: an approver's profile can unlock by code.
  const access = useKaraokeSchoolAccess(useContext(PianoUserContext)?.currentUser ?? null);
  if (!access.unlocked) {
    return (
      <section className="piano-game-gate piano-game-gate--blocked" role="status">
        <div className="piano-game-gate__card">
          {access.status === 'error' && <p>Unable to check schoolwork right now.</p>}
          <h2>{access.reason === 'supervisor' ? KARAOKE_SUPERVISOR_MESSAGE : KARAOKE_SCHOOL_MESSAGE}</h2>
          {access.canAskParent && (
            <button type="button" className="piano-home__unlock" data-testid="karaoke-parent-unlock" onClick={() => access.askParent()}>
              Admin unlock
            </button>
          )}
        </div>
      </section>
    );
  }
  return <Karaoke />;
}

export default Singalong;
