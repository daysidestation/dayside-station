import React from 'react';
import { KeyBar, PlayScreen, RunOverScreen } from '../../../__app_modules/wellness/fitness/browser/widgets/ReflexBall/ReflexBallScreens.jsx';
import { streakGoals } from '../../../__app_modules/wellness/fitness/browser/widgets/ReflexBall/streakGoals.js';
import '../../../__app_modules/wellness/fitness/browser/widgets/ReflexBall/ReflexBall.scss';
import { applyPunch, idleState, punchFromPayload, resolveReflexBallConfig, stopRun } from '../../../__app_modules/wellness/fitness/shared/reflexBall.mjs';
import { roundFrames } from '../../../__app_modules/wellness/fitness/shared/fixtures/reflexBallRound20261218.mjs';

// The recorded round (104 frames, 108 hits, best streak 17), played by the
// game's own engine up to any point, so the dots are real punches.
const config = resolveReflexBallConfig({});
const T0 = Date.parse('2026-12-18T16:00:00Z');
const punches = roundFrames({ startAt: T0 }).map((f) => punchFromPayload(f, Date.parse(f.data?.punch?.receivedAt))).filter(Boolean);
const play = (list) => list.reduce((state, punch) => applyPunch(state, punch, config).state, idleState());
const view = ({ round, run }) => ({ hits: round.hits, streak: run.streak, best: round.bestStreak, marks: round.marks });

const names = { maya: 'Maya', theo: 'Theo', june: 'June', sam: 'Sam', ada: 'Ada' };
const nameOf = (id) => names[id] || id;
const face = (id) => `/api/v1/static/img/users/${id}`;
const row = (user_id, streak) => ({ run_id: `r-${user_id}`, user_id, streak });
const board = { best: row('theo', 44), weekBest: row('theo', 12), week: [row('maya', 23), row('sam', 15), row('theo', 12), row('june', 8), row('ada', 5)] };
const fresh = { best: null, weekBest: null, week: [] };
const theo = { id: 'theo', name: 'Theo' };
const link = { cause: 'connected', tone: 'ok', text: 'The ball is ready.' };

function Shell({ keys, children }) {
  return (
    <main className="reflex-ball">
      <div className="reflex-ball__stage">
        <header className="reflex-ball__bar"><p className="reflex-ball__marquee">Reflex Ball</p><KeyBar keys={keys} /></header>
        <div className="reflex-ball__body">{children}</div>
      </div>
    </main>
  );
}
const menuKeys = [{ position: 3, label: 'Change player' }, { position: 6, label: 'Exit' }];
const roundKeys = [{ position: 'end', label: 'End round' }, { position: 6, label: 'Exit' }];
const Play = ({ count, b = board, phase = 'playing', missed = false, cheer = null, bestBeaten = false, linkView = link, idle = 200 }) => {
  const state = count ? play(punches.slice(0, count)) : null;
  return (
    <Shell keys={phase === 'playing' ? roundKeys : menuKeys}>
      <PlayScreen
        phase={phase} player={theo} avatarSrc={face('theo')} run={state && view(state)} board={b} nameOf={nameOf} link={linkView}
        goals={streakGoals({ player: theo, board: b, nameOf })} missed={missed} cheer={cheer} bestBeaten={bestBeaten}
        elapsedMs={state ? state.round.lastAt - state.round.startedAt + idle : 0}
      />
    </Shell>
  );
};
const Over = ({ count = punches.length, ...result }) => {
  const { round } = stopRun(play(punches.slice(0, count)), 0, 'player').events.at(-1);
  const run = round.best;
  return (
    <Shell keys={menuKeys}>
      <RunOverScreen
        result={{ run, round, verification: { status: 'counted' }, newBest: false, weekLead: false, best: 44, weekBest: Math.max(12, run.streak), guest: false, ...result }}
        saveStatus={result.guest ? 'guest' : 'saved'} leftShare={0.7} player={theo} avatarSrc={face('theo')} board={board} nameOf={nameOf}
      />
    </Shell>
  );
};

export const SCENES = {
  ready: { render: () => <Play phase="ready" /> },
  'ready-first': { render: () => <Play phase="ready" b={fresh} /> },
  'ready-fault': { render: () => <Play phase="ready" linkView={{ cause: 'stuck', tone: 'fault', text: 'The ball’s link is stuck. It restarts by itself.' }} /> },
  'play-early': { render: () => <Play count={9} /> },
  'play-miss': { render: () => <Play count={26} missed /> },
  'play-cheer': { render: () => <Play count={60} cheer={{ streak: 12, whose: 'your best this week' }} /> },
  'play-late': { render: () => <Play count={100} /> },
  over: { render: () => <Over /> },
  'over-best': { render: () => <Over count={40} newBest best={17} /> },
  'over-week': { render: () => <Over weekLead /> },
  'over-guest': { render: () => <Over guest best={17} /> },
};
