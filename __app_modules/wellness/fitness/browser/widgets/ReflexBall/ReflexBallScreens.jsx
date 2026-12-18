import React from 'react';
import SkylineAvatar from '../SkylineGlider/SkylineAvatar.jsx';

// Reflex Ball's screens, dressed as a carnival midway at night: marquee bulbs,
// painted-sign numbers, and a strength tester (the high striker) for the force
// of each punch. The picker (the household's faces first), the play screen
// (hits, streak, striker, board) shared by Ready and the round, and the
// round-over card.

// A number and its unit never wrap apart (U+00A0 between them).
const NBSP = ' ';
const plural = (n, one, many) => `${n}${NBSP}${n === 1 ? one : many}`;
const wholeSeconds = (ms) => `${Math.round(Math.max(0, ms) / 1000)}${NBSP}s`;
const LOCK_REASONS = Object.freeze({
  incomplete: 'Finish today’s school work to unlock.',
  expired: 'Finish today’s school work to unlock.',
  no_identity: 'Guests play when a grown-up unlocks.',
  indeterminate: 'Today’s school work can’t be checked right now. A grown-up can unlock.',
  unavailable: 'The school check is offline. A grown-up can unlock.',
});
// The striker's top, in the ball's raw force: a fixed target, so the bell
// means the same thing every round (2026-12-18: an adult's hardest was 1040,
// most punches 280-700). The bell rings at 90% of it.
const STRIKER_TOP = 1000;
const BELL_SHARE = 0.9;

/** The screen's keys: a row of pills in the top bar. Exit sits apart, at the end. */
export function KeyBar({ keys = [], onPress }) {
  if (!keys.length) return null;
  return (
    <nav className="reflex-ball__keys" aria-label="Actions" data-testid="reflex-ball-keys">
      {keys.map((key) => (
        <button
          key={key.position} type="button" className="reflex-ball__key" data-position={key.position} data-testid={key.testId}
          data-tone={key.position === 6 ? 'exit' : undefined} disabled={key.disabled} onClick={() => onPress?.(key.position)}
        >
          {key.label}
        </button>
      ))}
    </nav>
  );
}

/** A face to tap: the person's photo in a ring of bulbs, their name under it. */
function Face({ person, onPick, size }) {
  return (
    <button type="button" className="reflex-ball__face" data-size={size} data-testid={`reflex-ball-person-${person.id}`} onClick={() => onPick?.(person.id)}>
      <span className="reflex-ball__face-ring"><SkylineAvatar src={person.avatarSrc} name={person.name} /></span>
      <strong>{person.name}</strong>
    </button>
  );
}

/** Registered players sign in with a finger: said up front, and what happened to the last touch. */
function FingerprintHint({ scanNote }) {
  return (
    <div className="reflex-ball__hint-row">
      <p className="reflex-ball__hint" data-testid="reflex-ball-fingerprint-hint">Signed up? Touch the fingerprint reader to play as you.</p>
      {scanNote && <p className="reflex-ball__scan-note" role="status" data-testid="reflex-ball-scan-note">{scanNote}</p>}
    </div>
  );
}

/**
 * Who is playing: the household's faces, large (the workout's people first).
 * Guest and anyone else are quiet links under them.
 */
export function WhoScreen({ people = [], onPick, onGuest, onSomeoneElse, fingerprint = true, scanNote = null }) {
  return (
    <div className="reflex-ball__who" data-phase="who" data-testid="reflex-ball-who">
      <h1 className="reflex-ball__title">Who’s playing?</h1>
      <div className="reflex-ball__faces" role="group" aria-label="People" data-count={people.length}>
        {people.map((person) => <Face key={person.id} person={person} onPick={onPick} size="hero" />)}
      </div>
      {fingerprint && <FingerprintHint scanNote={scanNote} />}
      <div className="reflex-ball__others">
        <button type="button" className="reflex-ball__link" data-testid="reflex-ball-guest" onClick={() => onGuest?.()}>Play as a guest</button>
        <button type="button" className="reflex-ball__link" data-testid="reflex-ball-someone-else" onClick={() => onSomeoneElse?.()}>Someone else</button>
      </div>
    </div>
  );
}

/** Everyone the household has set up, for a player who is not on the first screen. */
export function RosterScreen({ everyone = [], onPick, scanNote = null }) {
  return (
    <div className="reflex-ball__who reflex-ball__roster" data-phase="roster" data-testid="reflex-ball-roster">
      <h1 className="reflex-ball__title reflex-ball__title--small">Pick the player</h1>
      <div className="reflex-ball__faces" role="group" aria-label="People" data-count={everyone.length}>
        {everyone.map((person) => <Face key={person.id} person={person} onPick={onPick} size="small" />)}
      </div>
      <FingerprintHint scanNote={scanNote} />
    </div>
  );
}

/**
 * The high striker: the last punch sends the puck up the tower; near the top
 * it rings the bell. `force` is the ball's raw force.
 */
function Striker({ force, pulse = 0 }) {
  const scale = STRIKER_TOP;
  const share = force ? Math.max(0, Math.min(1, force / scale)) : 0;
  const rang = share >= BELL_SHARE;
  return (
    <div className="reflex-ball__striker" data-testid="reflex-ball-force" data-rang={rang || undefined}>
      {/* Keyed by the hit, so every punch that reaches the top rings it again. */}
      <span key={rang ? pulse : 'idle'} className="reflex-ball__bell" aria-hidden="true" />
      <div className="reflex-ball__tower" role="meter" aria-label="Last punch" aria-valuemin={0} aria-valuemax={scale} aria-valuenow={force || 0}>
        <span className="reflex-ball__puck" style={{ bottom: `${share * 100}%` }} />
      </div>
      <p className="reflex-ball__striker-value"><strong>{force ?? '—'}</strong><span>punch</span></p>
    </div>
  );
}

/** The board: the player's best, and today's top streaks for everyone. */
function Board({ player, board, guestBest, nameOf }) {
  const best = player?.guest ? guestBest : board?.best?.streak ?? null;
  const today = board?.today || [];
  return (
    <aside className="reflex-ball__board" data-testid="reflex-ball-board">
      <div className="reflex-ball__best" data-testid="reflex-ball-best">
        <p>{player?.guest ? 'Guest best' : 'Your best'}</p>
        <strong>{best ?? '—'}</strong>
        <small>{player?.guest ? 'Not saved' : `Today ${board?.todayBest?.streak ?? '—'}`}</small>
      </div>
      <div className="reflex-ball__today" data-testid="reflex-ball-today">
        <p>Today’s top streaks</p>
        {today.length ? (
          <ol>
            {today.map((row, index) => (
              <li key={row.run_id} data-me={row.user_id === player?.id || undefined}>
                <span className="reflex-ball__rank">{index + 1}</span>
                <span className="reflex-ball__who-name">{nameOf(row.user_id)}</span>
                <strong>{row.streak}</strong>
              </li>
            ))}
          </ol>
        ) : <small>Nobody has played yet today.</small>}
      </div>
    </aside>
  );
}

function PlayerChip({ player, avatarSrc, children }) {
  return (
    <div className="reflex-ball__player">
      {avatarSrc && <span className="reflex-ball__player-face"><SkylineAvatar src={avatarSrc} name={player?.name || ''} /></span>}
      <strong>{player?.name || ''}</strong>
      {children}
    </div>
  );
}

/** Ready and the round: hits and the streak as painted signs, the striker, the board. */
export function PlayScreen({ phase, player, avatarSrc, run, missed, board, guestBest, nameOf, link, bestBeaten }) {
  const playing = phase === 'playing';
  const hits = playing ? run?.hits ?? 0 : 0;
  const streak = playing ? run?.streak ?? 0 : 0;
  const lastForce = playing ? run?.lastForce ?? null : null;
  return (
    <div className="reflex-ball__play" data-phase={phase} data-testid="reflex-ball-play">
      <Striker force={lastForce} pulse={hits} />
      <section className="reflex-ball__main">
        <PlayerChip player={player} avatarSrc={avatarSrc}>
          {bestBeaten && playing && <span className="reflex-ball__tag" data-testid="reflex-ball-new-best">New best!</span>}
        </PlayerChip>
        {playing ? (
          <div className="reflex-ball__signs">
            <div className="reflex-ball__sign" data-sign="hits">
              <span className="reflex-ball__number" data-testid="reflex-ball-hits" data-digits={String(hits).length}>{hits}</span>
              <span className="reflex-ball__sign-label">hits</span>
            </div>
            <div className="reflex-ball__sign" data-sign="streak" data-missed={missed || undefined}>
              <span className="reflex-ball__number" data-testid="reflex-ball-count" data-digits={String(streak).length}>{streak}</span>
              <span className="reflex-ball__sign-label" data-testid="reflex-ball-streak-label">{missed ? 'Missed!' : 'in a row'}</span>
            </div>
          </div>
        ) : (
          <div className="reflex-ball__ready">
            <p className="reflex-ball__title">{link?.tone === 'fault' ? 'Waiting for the ball' : 'Punch the ball to start'}</p>
            <p className="reflex-ball__ball" data-testid="reflex-ball-link" data-link={link?.cause} data-tone={link?.tone}>{link?.text}</p>
          </div>
        )}
        <p className="reflex-ball__round-best" data-testid="reflex-ball-round-best">{playing ? `Best streak this round: ${run?.best ?? 0}` : NBSP}</p>
      </section>
      <Board player={player} board={board} guestBest={guestBest} nameOf={nameOf} />
    </div>
  );
}

/** The lock: a player whose school day is not done, or a guest, until a grown-up unlocks. */
export function LockedScreen({ player, state }) {
  return (
    <div className="reflex-ball__locked" data-phase="locked" data-testid="reflex-ball-locked" data-state={state || undefined}>
      <p className="reflex-ball__locked-who">{player?.name || ''}</p>
      <h1 className="reflex-ball__title">Locked</h1>
      <p>{LOCK_REASONS[state] || LOCK_REASONS.incomplete}</p>
    </div>
  );
}

/**
 * The round is over, on the play screen's grid: the round's hits and best
 * streak in the middle, the board on the right. Then Ready, or straight into
 * the next round on a punch.
 */
export function RunOverScreen({ result, saveStatus, leftShare, player, avatarSrc, board, guestBest, nameOf = (id) => id }) {
  const { run, round, newBest, best, verification, guest } = result;
  const unverified = verification?.status === 'unverified';
  const peak = round?.peakForce ?? run.peakForce ?? null;
  const rows = [
    { id: 'hits', label: 'Hits', value: String(round?.hits ?? run.streak) },
    { id: 'streak', label: 'Best streak', value: String(run.streak) },
    { id: 'best', label: guest ? 'Guest best' : 'Best ever', value: best ?? '—' },
    { id: 'peak', label: 'Hardest punch', value: peak ?? '—' },
  ];
  const line = round ? `${plural(round.hits, 'hit', 'hits')} in ${wholeSeconds((round.endedAt ?? round.lastAt) - round.startedAt)}, ${plural(round.streaks, 'streak', 'streaks')}.` : '';
  let save = null;
  if (guest) save = <p className="reflex-ball__save" role="status">Guest run: not saved</p>;
  else if (saveStatus === 'saving') save = <p className="reflex-ball__save" role="status">Saving…</p>;
  else if (saveStatus === 'saved' && !unverified) save = <p className="reflex-ball__save" data-tone="good" role="status">Saved</p>;
  else if (saveStatus === 'saved') save = <p className="reflex-ball__save" role="status" data-testid="reflex-ball-unverified">Saved. A grown-up checks it first.</p>;
  else if (saveStatus === 'error') save = <p className="reflex-ball__save" data-tone="bad" role="alert">Not saved yet. Retry save.</p>;
  return (
    <div className="reflex-ball__play reflex-ball__over" data-phase="over" data-testid="reflex-ball-over" data-reason={run.endReason} data-new-best={newBest || undefined} data-save={saveStatus}>
      <Striker force={peak} />
      <section className="reflex-ball__main">
        <PlayerChip player={player} avatarSrc={avatarSrc}>{save}</PlayerChip>
        <div className="reflex-ball__over-head">
          <h1 className="reflex-ball__title">{newBest ? 'New best!' : 'Round over'}</h1>
          <p className="reflex-ball__end-line">{line}</p>
        </div>
        <dl className="reflex-ball__tally">
          {rows.map((row) => (
            <div key={row.id} data-stat={row.id} data-testid={`reflex-ball-over-${row.id}`}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
        <div className="reflex-ball__next">
          <div className="reflex-ball__next-track" role="progressbar" aria-label="Back to ready" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(leftShare * 100)}>
            <span style={{ width: `${leftShare * 100}%` }} />
          </div>
          <small>Punch to go again.</small>
        </div>
      </section>
      <Board player={player} board={board} guestBest={guestBest} nameOf={nameOf} />
    </div>
  );
}
