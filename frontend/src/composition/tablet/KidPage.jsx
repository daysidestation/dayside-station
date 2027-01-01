import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import ProfileAvatar from '../../lib/identity/ProfileAvatar.jsx';
import { reportActivity } from '../../lib/kioskBridge.js';
import { TodaySections, useTodaySections } from '../../../../__app_modules/learning/school/browser/today.mjs';
import {
  ChessPartner, offersFor, shownGameFor, useLiveChessGames,
} from '../../../../__app_modules/games/chess/browser/live.mjs';
import { useTestMode } from '../../lib/testMode.js';
import { activePianoGamesDecision } from '../../../../__app_modules/learning/piano/browser/gameAccess.mjs';
import { PageCalls } from '../../../../__app_modules/learning/instruct/browser/page-calls.mjs';
import { stageProviders } from '../stageProviders.js';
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
  // read: answered at all; known: answered with a decision that can be believed.
  const [access, setAccess] = useState({ allowed: false, read: false, known: false });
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
        const known = Boolean(decision) && decision.degraded !== true && decision.basisState !== 'indeterminate';
        const allowed = known && decision.decision === 'granted';
        if (alive) setAccess({ allowed, read: true, known });
      })
      .catch(() => { if (alive) setAccess({ allowed: false, read: true, known: false }); });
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
 * Finished games this tablet has put away (Done), kept across the page window
 * closing and opening again: the server keeps an ended game for ten minutes,
 * and without this a child reopening their page saw the old result again.
 */
const PUT_AWAY_KEY = 'chess-live:put-away';
const PUT_AWAY_KEEP = 20;
function readPutAway() {
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(PUT_AWAY_KEY) ?? '[]');
    return new Set(Array.isArray(list) ? list : []);
  } catch { return new Set(); }
}
function writePutAway(set) {
  try { globalThis.localStorage?.setItem(PUT_AWAY_KEY, JSON.stringify([...set].slice(-PUT_AWAY_KEEP))); }
  catch { /* a page that cannot store shows the result again; nothing else */ }
}

/**
 * Which device this page runs on: its address's `?device=` when it has one,
 * else the tablet, whose composition this page is (the native home opens
 * `/tablet/kid/<id>` with no query). The server meters a guest's game time
 * against it.
 */
const TABLET_DEVICE = 'tablet';
const deviceFromAddress = () => {
  try { return new URLSearchParams(globalThis.location?.search ?? '').get('device') || TABLET_DEVICE; }
  catch { return TABLET_DEVICE; }
};

/**
 * One child's page on the tablet, opened by a tap on their photo panel on the
 * locked home: their school work for today and, when a player at the piano
 * offers a game, chess against them. Chess on the tablet is only ever partnered:
 * there is no game here without an offer from the piano (owner, 2026-12-15),
 * and joining needs the day's school work done. While a game is on, it has the
 * page. Back or two idle minutes close the page (the tablet's page window); a
 * game in progress or a call holds it open. An instructor's call shows at the
 * partner's place beside the board, and over the page without a game.
 */
export default function KidPage(props) {
  const [deviceId] = useState(deviceFromAddress);
  return <PageCalls providers={stageProviders} deviceId={deviceId}>{({ active }) => <Page {...props} deviceId={deviceId} inCall={active} />}</PageCalls>;
}

function Page({ deviceId, inCall, fetchImpl = defaultFetch }) {
  const { userId } = useParams();
  const person = useRosterEntry(userId, fetchImpl);
  const name = person?.group_label || person?.name || '';
  const live = useLiveChessGames({ fetchImpl });
  const [dismissed, setDismissed] = useState(readPutAway);
  const game = shownGameFor(live.games, userId, dismissed);
  const hasOffer = offersFor(live.games, userId).length > 0;
  // Talking is no touch, so a call holds the page's window open itself.
  useEffect(() => {
    if (!inCall) return undefined;
    keepWindowOpen();
    const timer = setInterval(keepWindowOpen, 30_000);
    return () => clearInterval(timer);
  }, [inCall]);
  const access = useGameAccess(userId, fetchImpl, hasOffer);
  const onDismiss = useMemo(() => (id) => setDismissed((s) => {
    const next = new Set(s).add(id);
    writePutAway(next);
    return next;
  }), []);

  const testing = useTestMode();
  const chess = (
    <ChessPartner
      playerId={userId}
      playerName={name || userId}
      live={live}
      canJoin={testing || access.allowed}
      lockedReason={!access.read ? 'Checking...'
        : (access.known ? "Finish today's school work first." : "Can't check right now. Try again soon.")}
      // Without a device the server counts no game time.
      deviceId={testing ? null : deviceId}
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
