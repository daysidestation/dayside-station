import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import ProfileAvatar from '../../lib/identity/ProfileAvatar.jsx';
import { reportActivity } from '../../lib/kioskBridge.js';
import { TodaySections, useTodaySections } from '../../../../__app_modules/learning/school/browser/today.mjs';
import {
  ChessPartner, offersFor, shownGameFor, useLiveChessGames,
} from '../../../../__app_modules/games/chess/browser/live.mjs';
import { activePianoGamesDecision } from '../../../../__app_modules/learning/piano/browser/gameAccess.mjs';
import './KidPage.scss';

/** The household roster entry for this id, or null while it loads or when it is not there. */
function useRosterEntry(userId, fetchImpl) {
  const [person, setPerson] = useState(null);
  useEffect(() => {
    let alive = true;
    fetchImpl('/api/v1/household/roster')
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (alive) setPerson((body?.users ?? []).find((u) => u.id === userId) ?? null);
      })
      .catch(() => { if (alive) setPerson(null); });
    return () => { alive = false; };
  }, [userId, fetchImpl]);
  return person;
}

/**
 * Whether this child may play a game now: the same `piano.games` entitlement the
 * piano's Games mode asks (school first). Read when there is something to join,
 * and closed until it answers granted: a failed or undecided read stays closed.
 */
function useGameAccess(userId, fetchImpl, wanted) {
  const [access, setAccess] = useState({ allowed: false, read: false });
  useEffect(() => {
    if (!wanted) return undefined;
    let alive = true;
    const query = new URLSearchParams({
      capabilityId: 'piano.games', subjectKind: 'learner', subjectId: userId, periodKind: 'interval',
    });
    fetchImpl(`/api/v1/entitlements?${query}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        const decision = activePianoGamesDecision(body);
        const allowed = decision?.decision === 'granted' && decision.degraded !== true
          && decision.basisState !== 'indeterminate';
        if (alive) setAccess({ allowed, read: true });
      })
      .catch(() => { if (alive) setAccess({ allowed: false, read: true }); });
    return () => { alive = false; };
  }, [userId, fetchImpl, wanted]);
  return access;
}

function SchoolToday({ userId }) {
  const { sections, loaded, failed } = useTodaySections(userId);
  if (!loaded) return <p className="tablet-kid__note">Reading today's work...</p>;
  if (failed) return <p className="tablet-kid__note">School work is not available right now.</p>;
  if (!sections.length) return <p className="tablet-kid__note">Nothing on today's plan.</p>;
  const done = sections.filter((s) => s.servedToday).length;
  const tally = done === sections.length ? 'All done today!' : `${done} of ${sections.length} done today`;
  return <TodaySections sections={sections} title={tally} />;
}

/**
 * One function for the page's life: every read below is keyed on it, and a
 * fresh `fetch.bind` per render would re-run them all on every render.
 */
const defaultFetch = (...args) => globalThis.fetch(...args);

/** The tablet's page window stays open while a live game is on (webview.closeIdleSec). */
const keepWindowOpen = () => reportActivity('command');

/**
 * One child's page on the tablet, opened by a tap on their photo panel on the
 * locked home: their school work for today and, when a player at the piano
 * offers a game, chess against them. Chess on the tablet is only ever partnered:
 * there is no game here without an offer from the piano (owner, 2026-12-15),
 * and joining needs the day's school work done. While a game is on, it has the
 * page. Back or two idle minutes close the page (the tablet's page window); a
 * game in progress holds it open.
 */
export default function KidPage({ fetchImpl = defaultFetch }) {
  const { userId } = useParams();
  const person = useRosterEntry(userId, fetchImpl);
  const name = person?.group_label || person?.name || '';
  const live = useLiveChessGames({ fetchImpl });
  const [dismissed, setDismissed] = useState(() => new Set());
  const game = shownGameFor(live.games, userId, dismissed);
  const hasOffer = offersFor(live.games, userId).length > 0;
  const access = useGameAccess(userId, fetchImpl, hasOffer);
  const onDismiss = useMemo(() => (id) => setDismissed((s) => new Set(s).add(id)), []);

  const chess = (
    <ChessPartner
      playerId={userId}
      playerName={name || userId}
      live={live}
      canJoin={access.allowed}
      lockedReason={access.read ? "Finish today's school work first." : 'Checking...'}
      onBeat={keepWindowOpen}
      dismissed={dismissed}
      onDismiss={onDismiss}
    />
  );

  if (game) {
    return <main className="tablet-kid tablet-kid--playing">{chess}</main>;
  }
  return (
    <main className="tablet-kid">
      <header className="tablet-kid__who">
        <ProfileAvatar id={userId} name={name || userId} size={192} />
        <h1 className="tablet-kid__name">{name}</h1>
      </header>
      {hasOffer && <section className="tablet-kid__chess">{chess}</section>}
      <section className="tablet-kid__school" aria-label="School">
        <SchoolToday userId={userId} />
      </section>
    </main>
  );
}
