import React from 'react';
import SkylineAvatar from '../SkylineGlider/SkylineAvatar.jsx';
import PunchTimeline from './PunchTimeline.jsx';
import { nextGoal } from './streakGoals.js';

// Reflex Ball's screens, dressed as a carnival midway at night: marquee bulbs,
// painted-sign numbers, and the round's punches as dots along the bottom. The
// picker (the household's faces first), the play screen (streak, hits, board)
// shared by Ready and the round, and the round-over card.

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

/** The board: the player's best ever and this week, and everyone's best this week, the leader first. */
function Board({ player, board, guestBest, nameOf }) {
  const best = player?.guest ? guestBest : board?.best?.streak ?? null;
  const week = board?.week || [];
  return (
    <aside className="reflex-ball__board" data-testid="reflex-ball-board">
      <div className="reflex-ball__best" data-testid="reflex-ball-best">
        <p>{player?.guest ? 'Guest best' : 'Your best'}</p>
        <strong>{best ?? '—'}</strong>
        <small>{player?.guest ? 'Not saved' : `This week ${board?.weekBest?.streak ?? '—'}`}</small>
      </div>
      <div className="reflex-ball__week" data-testid="reflex-ball-week">
        <p>This week’s best streaks</p>
        {week.length ? (
          <ol>
            {week.map((row, index) => (
              <li key={row.run_id} data-me={row.user_id === player?.id || undefined}>
                <span className="reflex-ball__rank">{index + 1}</span>
                <span className="reflex-ball__who-name">{nameOf(row.user_id)}</span>
                <strong>{row.streak}</strong>
              </li>
            ))}
          </ol>
        ) : <small>Nobody has played yet this week.</small>}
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

/** Under the signs: the streak to beat, or the cheer for one just beaten; and the round's best so far. */
function GoalLine({ goals, best, cheer }) {
  const goal = nextGoal(goals, best);
  return (
    <div className="reflex-ball__goal-row">
      {cheer ? (
        <p className="reflex-ball__cheer" role="status" data-testid="reflex-ball-cheer">{`You beat ${cheer.streak}, ${cheer.whose}!`}</p>
      ) : (
        <p className="reflex-ball__goal" data-testid="reflex-ball-goal">
          {goal ? <><strong>{`Beat ${goal.streak}`}</strong>{`, ${goal.whose}`}</> : goals.length ? 'You’re out in front. Keep it going!' : 'Keep the ball going!'}
        </p>
      )}
      <p className="reflex-ball__round-best" data-testid="reflex-ball-round-best">{`Best this round: ${best}`}</p>
    </div>
  );
}

/** Before a round: the streak to beat, and whether the ball is heard. */
function Ready({ goals, link }) {
  const goal = nextGoal(goals);
  const fault = link?.tone === 'fault';
  return (
    <div className="reflex-ball__ready">
      <p className="reflex-ball__ready-lead">Keep the ball going.</p>
      <p className="reflex-ball__title reflex-ball__title--goal" data-testid="reflex-ball-goal">{goal ? `Beat ${goal.streak} in a row` : 'How many in a row?'}</p>
      {goal && <p className="reflex-ball__ready-whose">{`${goal.streak} is ${goal.whose}.`}</p>}
      <p className="reflex-ball__start">{fault ? 'Waiting for the ball' : 'Punch the ball to start'}</p>
      <p className="reflex-ball__ball" data-testid="reflex-ball-link" data-link={link?.cause} data-tone={link?.tone}>{link?.text}</p>
    </div>
  );
}

/** Ready and the round: hits and the streak as painted signs, the goal, the board, and the round's punches along the bottom. */
export function PlayScreen({ phase, player, avatarSrc, run, missed, board, guestBest, nameOf, link, bestBeaten, goals = [], cheer = null, elapsedMs = 0 }) {
  const playing = phase === 'playing';
  const hits = run?.hits ?? 0;
  const streak = run?.streak ?? 0;
  return (
    <div className="reflex-ball__play" data-phase={phase} data-testid="reflex-ball-play">
      <section className="reflex-ball__main">
        <PlayerChip player={player} avatarSrc={avatarSrc}>
          {bestBeaten && playing && <span className="reflex-ball__tag" data-testid="reflex-ball-new-best">New best!</span>}
        </PlayerChip>
        {playing ? (
          <>
            <div className="reflex-ball__signs">
              <div className="reflex-ball__sign" data-sign="streak" data-missed={missed || undefined} data-cheer={cheer ? true : undefined}>
                <span className="reflex-ball__number" data-testid="reflex-ball-count" data-digits={String(streak).length}>{streak}</span>
                <span className="reflex-ball__sign-label" data-testid="reflex-ball-streak-label">{missed ? 'Missed!' : 'in a row'}</span>
              </div>
              <div className="reflex-ball__sign" data-sign="hits">
                <span className="reflex-ball__number" data-testid="reflex-ball-hits" data-digits={String(hits).length}>{hits}</span>
                <span className="reflex-ball__sign-label">hits</span>
              </div>
            </div>
            <GoalLine goals={goals} best={run?.best ?? 0} cheer={cheer} />
          </>
        ) : <Ready goals={goals} link={link} />}
      </section>
      <Board player={player} board={board} guestBest={guestBest} nameOf={nameOf} />
      {playing && <PunchTimeline marks={run?.marks} elapsedMs={elapsedMs} />}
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
 * The round is over, on the play screen's grid: the round's best streak and
 * hits in the middle, the board on the right, the whole round's punches below. Then Ready, or straight into
 * the next round on a punch.
 */
export function RunOverScreen({ result, saveStatus, leftShare, player, avatarSrc, board, guestBest, nameOf = (id) => id }) {
  const { run, round, newBest, weekLead, weekBest, best, verification, guest } = result;
  const unverified = verification?.status === 'unverified';
  const roundMs = round ? (round.endedAt ?? round.lastAt) - round.startedAt : 0;
  const rows = [
    { id: 'streak', label: 'Best streak', value: String(run.streak) },
    { id: 'hits', label: 'Hits', value: String(round?.hits ?? run.streak) },
    ...(guest ? [] : [{ id: 'week', label: 'Best this week', value: weekBest ?? '—' }]),
    { id: 'best', label: guest ? 'Guest best' : 'Best ever', value: best ?? '—' },
  ];
  const line = round ? `${plural(round.hits, 'hit', 'hits')} in ${wholeSeconds(roundMs)}, ${plural(round.streaks, 'streak', 'streaks')}.` : '';
  let save = null;
  if (guest) save = <p className="reflex-ball__save" role="status">Guest run: not saved</p>;
  else if (saveStatus === 'saving') save = <p className="reflex-ball__save" role="status">Saving…</p>;
  else if (saveStatus === 'saved' && !unverified) save = <p className="reflex-ball__save" data-tone="good" role="status">Saved</p>;
  else if (saveStatus === 'saved') save = <p className="reflex-ball__save" role="status" data-testid="reflex-ball-unverified">Saved. A grown-up checks it first.</p>;
  else if (saveStatus === 'error') save = <p className="reflex-ball__save" data-tone="bad" role="alert">Not saved yet. Retry save.</p>;
  return (
    <div className="reflex-ball__play reflex-ball__over" data-phase="over" data-testid="reflex-ball-over" data-reason={run.endReason} data-new-best={newBest || weekLead || undefined} data-save={saveStatus}>
      <section className="reflex-ball__main">
        <PlayerChip player={player} avatarSrc={avatarSrc}>{save}</PlayerChip>
        <div className="reflex-ball__over-head">
          <h1 className="reflex-ball__title">{newBest ? 'New best!' : weekLead ? 'Best of the week!' : 'Round over'}</h1>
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
      {round && <PunchTimeline marks={round.marks} elapsedMs={roundMs} over />}
    </div>
  );
}
