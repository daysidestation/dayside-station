import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { supportsSave, loadLaunch, freshLaunch } from '../core/launchModel.js';
import { LaunchCard } from '../ui/LaunchCard.jsx';
import { useArcadeInput } from '../ui/useArcadeInput.js';
import { screenCutout } from './screenCutout.js';

// The server lists only saves this person may open. A new game uses the
// revisioned checkpoint flow so the previous save stays in history.
function choicesFor({ players, mayStartNewFor, mayJustPlay }, game, viewer) {
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const allowed = person => !game.saveOwner || same(person.id, game.saveOwner);
  const saved = players.filter(allowed);
  const fresh = mayStartNewFor.filter(allowed);
  if (!saved.length && !game.saveOwner) return null;
  const choices = saved.map(({ id, name, openOn }) => ({
    id: 'resume:' + id, label: `Continue as ${name}`, detail: openOn ? `Open on ${openOn}` : null,
    decision: loadLaunch(id),
  }));
  for (const person of fresh) {
    if (!game.saveOwner && !same(person.id, viewer.userId) && !saved.some(p => same(p.id, person.id))) continue;
    const existing = saved.some(p => same(p.id, person.id));
    choices.push({
      id: 'new:' + person.id, label: `Start fresh as ${person.name}`,
      detail: existing ? 'The previous save stays in history.' : null,
      decision: { ...loadLaunch(person.id), intent: existing ? 'new' : 'resume' },
    });
  }
  if (mayJustPlay && !game.saveOwner) choices.push({ id: 'guest', label: 'Play without saving', decision: freshLaunch() });
  return choices;
}

export function StandaloneStart({ game, viewer, onSelectGame, onExit, onRetry }) {
  const [card, setCard] = useState(null);
  const sheet = useRef(null);
  const selected = useRef(false);
  const select = decision => {
    if (selected.current) return;
    selected.current = true;
    setCard(null);
    onSelectGame(game, decision);
  };
  const { system, id, saveMode } = game;
  useEffect(() => {
    if (selected.current) return;
    if (!viewer?.userId || !supportsSave(saveMode)) { select(); return; }
    let live = true;
    DaysideAPI(`api/v1/emulator/games/${encodeURIComponent(system)}/${encodeURIComponent(id)}/players`).then(answer => {
      if (!live) return;
      const choices = choicesFor(answer, game, viewer);
      if (!choices) { select(); return; }
      setCard({ heading: game.title || id, choices, lines: choices.length ? [] : ['Only the player or an authorized parent can open this save.'] });
    }).catch(() => {
      if (live) setCard({ heading: game.title || id, lines: ['Saved games could not be read.'], choices: [{ id: 'retry', label: 'Try again' }] });
    });
    return () => { live = false; };
  }, [system, id, saveMode, viewer?.userId, game.saveOwner]); // Keep the choice through library refreshes.

  useEffect(() => { sheet.current?.querySelector('button')?.focus(); }, [card]);
  useArcadeInput({ enabled: !!card, primeOnStart: true, onIntent(intent) {
    if (intent === 'back') { onExit(); return; }
    const buttons = [...sheet.current.querySelectorAll('button')];
    const index = Math.max(0, buttons.indexOf(document.activeElement));
    if (intent === 'select') buttons[index].click();
    else buttons[Math.max(0, Math.min(buttons.length - 1, index + (['up', 'left'].includes(intent) ? -1 : 1)))].focus();
  } });
  return createPortal(
    <div className="fitness-emulator-fullscreen game-standalone-fullscreen">
      <div className="emulator-console">
        <div className={`emulator-chrome chrome-${game.chrome || 'none'}`} style={game.bezelUrl ? { backgroundImage: `url("${game.bezelUrl}")` } : undefined} />
        <div className="emulator-start-screen" style={screenCutout(game.presentation?.screen)}>
          {card && <LaunchCard copy={card} title={card.heading} sheetRef={sheet} onExit={onExit}
            onPick={key => key === 'retry' ? onRetry() : select(card.choices.find(choice => choice.id === key).decision)} />}
        </div>
      </div>
    </div>, document.body,
  );
}
