// Reflex Ball's touch keys, in Skyline Invaders' positions (InvadersTouchKeys):
// 1-4 are the screen's decisions, 6 is Exit. Pure. Punches drive the game
// itself; the keys only move between screens.
//   who      people are tiles (and Guest, Someone else)        6 exit
//   roster   3 back                                             6 exit
//   ready    3 change player                                    6 exit
//   locked   1 admin unlock  3 change player                    6 exit
//   playing  (no keys: the round keys End run / Exit sit on the screen)
//   over     (1 retry save, only when the save failed)  3 change player  6 exit
// No Again key: on the run-over card a punch starts the next run.
// Keyboard and gamepad: accept = 1, back = 3 (Exit on the who screen, the first one).

const key = (position, label, hint, icon, action) => ({ position, label, hint, icon, action });

export function reflexControls(view) {
  const v = view || {};
  const exit = v.canExit ? [key(6, 'Exit', 'Leave the game', '×', 'exit')] : [];
  switch (v.screen) {
    case 'who': return exit;
    case 'roster': return [key(3, 'Back', 'In the workout', '×', 'close-roster'), ...exit];
    case 'ready': return [key(3, 'Change player', 'Someone else', '●', 'change-player'), ...exit];
    case 'locked': return [key(1, 'Admin unlock', 'Grown-up fingerprint', '✓', 'admin-unlock'), key(3, 'Change player', 'Someone else', '●', 'change-player'), ...exit];
    case 'over':
      return [
        ...(v.saveStatus === 'error' ? [key(1, 'Retry save', 'Keep this run', '↻', 'retry-save')] : []),
        key(3, 'Change player', 'Someone else', '●', 'change-player'),
        ...exit,
      ];
    default: return [];
  }
}

/** What a press at `position` does on this screen, or null. */
export function reflexAction(view, position) {
  return reflexControls(view).find((k) => k.position === position)?.action || null;
}

/** A keyboard/gamepad menu action ('accept' | 'back' | ...) as a key position, or null. */
export function reflexMenuKey(view, action) {
  const positions = reflexControls(view).map((k) => k.position);
  if (action === 'accept') return positions.includes(1) ? 1 : null;
  if (action === 'back') return positions.includes(3) ? 3 : positions.includes(6) ? 6 : null;
  return null;
}
