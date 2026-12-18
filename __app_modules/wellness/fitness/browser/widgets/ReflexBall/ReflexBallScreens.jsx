import React from 'react';
import SkylineAvatar from '../SkylineGlider/SkylineAvatar.jsx';
import { PixelIcon } from '../SkylineGlider/SkylinePixelIcons.jsx';
import { PeopleTiles } from '../SkylineInvaders/InvadersMenus.jsx';

// Reflex Ball's screens, in the Skyline games' look: the people picker
// (Invaders' tiles), the play screen (hits, streak, force bar, board) shared
// by Ready and the round, and the round-over card (Invaders' result tally).

// A number and its unit never wrap apart (U+00A0 between them).
const NBSP = '\u00a0';
const seconds = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(2)}${NBSP}s` : '—');
const plural = (n, one, many) => `${n}${NBSP}${n === 1 ? one : many}`;
const LOCK_REASONS = Object.freeze({
  incomplete: 'Finish today’s school work to unlock.',
  expired: 'Finish today’s school work to unlock.',
  no_identity: 'Guests play when a grown-up unlocks.',
  indeterminate: 'Today’s school work can’t be checked right now. A grown-up can unlock.',
  unavailable: 'The school check is offline. A grown-up can unlock.',
});

/** Who is punching: the people in the workout, Guest, and everyone else behind a tile. */
export function WhoScreen({ riders = [], onPick, onGuest, onSomeoneElse, fingerprint = true, scanNote = null }) {
  return (
    <div className="skyline-menus reflex-ball__who" data-phase="who" data-testid="reflex-ball-who">
      <h1>Who’s punching?</h1>
      {fingerprint && <FingerprintHint scanNote={scanNote} />}
      {!riders.length && <p>Nobody is in the workout yet.</p>}
      <PeopleTiles
        people={riders} onPick={onPick}
        extra={(
          <>
            <button type="button" className="skyline-invaders__person reflex-ball__guest" data-testid="reflex-ball-guest" onClick={() => onGuest?.()}>
              <span className="skyline-invaders__person-icon" aria-hidden="true"><PixelIcon name="rider" /></span>
              <strong>Guest</strong>
            </button>
            <button type="button" className="skyline-invaders__person skyline-invaders__person--more" data-testid="reflex-ball-someone-else" onClick={() => onSomeoneElse?.()}>
              <span className="skyline-invaders__person-icon" aria-hidden="true"><PixelIcon name="rider" /></span>
              <strong>Someone else</strong>
            </button>
          </>
        )}
      />
    </div>
  );
}

/** Registered players sign in with a finger: said up front, and what happened to the last touch. */
function FingerprintHint({ scanNote }) {
  return (
    <>
      <p className="reflex-ball__hint" data-testid="reflex-ball-fingerprint-hint">Signed up? Touch the fingerprint reader to play as you.</p>
      {scanNote && <p className="reflex-ball__scan-note" role="status" data-testid="reflex-ball-scan-note">{scanNote}</p>}
    </>
  );
}

export function RosterScreen({ everyone = [], onPick, scanNote = null }) {
  return (
    <div className="skyline-menus" data-phase="roster" data-testid="reflex-ball-roster">
      <h1>Pick the player</h1>
      <FingerprintHint scanNote={scanNote} />
      <PeopleTiles people={everyone} onPick={onPick} />
    </div>
  );
}

/** A bar of solid blocks: `share` 0..1 lit. */
function Bar({ share, tone, label, testId, valueText }) {
  const pct = Math.max(0, Math.min(1, share || 0)) * 100;
  return (
    <div className="reflex-ball__bar" data-tone={tone} data-testid={testId}>
      <div className="reflex-ball__bar-head"><span>{label}</span><strong>{valueText}</strong></div>
      <div className="reflex-ball__bar-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** The board beside the count: the player's best, and today's top runs. */
function Board({ player, board, guestBest, nameOf }) {
  const best = player?.guest ? guestBest : board?.best?.streak ?? null;
  const today = board?.today || [];
  return (
    <aside className="reflex-ball__board" data-testid="reflex-ball-board">
      <div className="skyline-menus reflex-ball__best" data-testid="reflex-ball-best">
        <p className="skyline-menus__kicker">{player?.guest ? 'Guest best' : 'Your best'}</p>
        <strong className="reflex-ball__best-count">{best ?? '—'}</strong>
        <p className="reflex-ball__best-note">{player?.guest ? 'Not saved' : `Today ${board?.todayBest?.streak ?? '—'}`}</p>
      </div>
      <div className="skyline-menus reflex-ball__today" data-testid="reflex-ball-today">
        <p className="skyline-menus__kicker">Today’s top runs</p>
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
        ) : <p>No runs yet today.</p>}
      </div>
    </aside>
  );
}

/**
 * Ready and the run: the count, very large; the gap meter draining over the
 * streak window; the last punch's force; the board.
 */
export function PlayScreen({ phase, player, avatarSrc, run, missed, forceScale, board, guestBest, nameOf, ball, bestBeaten }) {
  const playing = phase === 'playing';
  const hits = playing ? run?.hits ?? 0 : 0;
  const streak = playing ? run?.streak ?? 0 : 0;
  const lastForce = playing ? run?.lastForce ?? null : null;
  return (
    <div className="reflex-ball__play" data-phase={phase} data-testid="reflex-ball-play">
      <section className="skyline-menus reflex-ball__main">
        <div className="reflex-ball__player">
          {avatarSrc ? <SkylineAvatar src={avatarSrc} name={player?.name || ''} /> : <span className="reflex-ball__player-icon" aria-hidden="true"><PixelIcon name="rider" /></span>}
          <p className="skyline-menus__kicker">{player?.name || ''}</p>
          {bestBeaten && playing && <span className="reflex-ball__tag" data-testid="reflex-ball-new-best">New best!</span>}
        </div>
        {playing ? (
          <div className="reflex-ball__counts">
            <div className="reflex-ball__count-block">
              <div className="reflex-ball__count" data-testid="reflex-ball-hits" data-live data-digits={String(hits).length}>{hits}</div>
              <p className="reflex-ball__count-label">hits</p>
            </div>
            <div className="reflex-ball__count-block" data-missed={missed || undefined}>
              <div className="reflex-ball__count" data-testid="reflex-ball-count" data-live data-digits={String(streak).length}>{streak}</div>
              <p className="reflex-ball__count-label" data-testid="reflex-ball-streak-label">{missed ? 'Missed!' : 'in a row'}</p>
            </div>
          </div>
        ) : (
          <div className="reflex-ball__count-block">
            <div className="reflex-ball__count" data-testid="reflex-ball-count" data-digits="1">0</div>
            <p className="reflex-ball__count-label">Punch the ball to start</p>
          </div>
        )}
        <p className="reflex-ball__round-best" data-testid="reflex-ball-round-best">{playing ? `Best streak this round: ${run?.best ?? 0}` : NBSP}</p>
        <Bar
          testId="reflex-ball-force" label="Last punch" tone="force" share={lastForce ? lastForce / forceScale : 0}
          valueText={lastForce ?? '—'}
        />
        {!playing && <p className="reflex-ball__ball" data-testid="reflex-ball-link" data-link={ball}>{ball === 'connected' ? 'Ball ready.' : 'Ball asleep: punch to wake it.'}</p>}
      </section>
      <Board player={player} board={board} guestBest={guestBest} nameOf={nameOf} />
    </div>
  );
}

/** The lock: a player whose school day is not done, or a guest, until a grown-up unlocks. */
export function LockedScreen({ player, state }) {
  return (
    <div className="skyline-menus reflex-ball__locked" data-phase="locked" data-testid="reflex-ball-locked" data-state={state || undefined}>
      <p className="skyline-menus__kicker">{player?.name || ''}</p>
      <h1>Locked</h1>
      <p>{LOCK_REASONS[state] || LOCK_REASONS.incomplete}</p>
    </div>
  );
}

/**
 * The round is over, on the play screen's grid: the round's hits and best
 * streak on the left, the board (best, today's top runs) on the right. Then
 * Ready, or straight into the next round on a punch.
 */
export function RunOverScreen({ result, saveStatus, leftShare, player, board, guestBest, nameOf = (id) => id }) {
  const { run, round, newBest, best, verification, guest } = result;
  const unverified = verification?.status === 'unverified';
  const title = newBest ? 'New best!' : 'Round over';
  const rows = [
    { id: 'hits', label: 'Hits', value: String(round?.hits ?? run.streak) },
    { id: 'streak', label: 'Best streak', value: String(run.streak) },
    { id: 'best', label: guest ? 'Guest best' : 'Best ever', value: best ?? '—' },
    { id: 'peak', label: 'Peak force', value: round?.peakForce ?? run.peakForce ?? '—' },
  ];
  const line = round ? `${plural(round.hits, 'hit', 'hits')} in ${seconds(Math.max(0, (round.endedAt ?? round.lastAt) - round.startedAt)).replace(/\.\d+/, '')}, ${plural(round.streaks, 'streak', 'streaks')}.` : '';
  return (
    <div className="reflex-ball__play reflex-ball__over" data-phase="over" data-testid="reflex-ball-over" data-reason={run.endReason} data-new-best={newBest || undefined} data-save={saveStatus}>
      <section className="skyline-menus reflex-ball__main reflex-ball__over-main">
        <div className="reflex-ball__over-head">
          <p className="skyline-menus__kicker">{result.playerName}</p>
          <h1>{title}</h1>
          <p className="reflex-ball__end-line">{line}</p>
          {guest && <p className="skyline-invaders__save" role="status">Guest run: not saved</p>}
          {!guest && saveStatus === 'saving' && <p className="skyline-invaders__save" role="status">Saving…</p>}
          {!guest && saveStatus === 'saved' && !unverified && <p className="skyline-invaders__save" data-tone="good" role="status">Saved</p>}
          {!guest && saveStatus === 'saved' && unverified && <p className="skyline-invaders__save" role="status" data-testid="reflex-ball-unverified">Saved. A grown-up checks it first.</p>}
          {!guest && saveStatus === 'error' && <p className="skyline-invaders__save" data-tone="bad" role="alert">Not saved yet. Retry save.</p>}
        </div>
        <dl className="skyline-menus__summary skyline-invaders__summary reflex-ball__summary">
          {rows.map((row) => (
            <div key={row.id} data-stat={row.id} data-testid={`reflex-ball-over-${row.id}`}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
        <div className="skyline-invaders__meter reflex-ball__next">
          <div className="skyline-invaders__meter-hold" role="progressbar" aria-label="Back to ready" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(leftShare * 100)}>
            <span style={{ width: `${leftShare * 100}%` }} />
          </div>
          <small>Punch to go again.</small>
        </div>
      </section>
      <Board player={player} board={board} guestBest={guestBest} nameOf={nameOf} />
    </div>
  );
}
