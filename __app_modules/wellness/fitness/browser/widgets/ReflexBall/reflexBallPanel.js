// Reflex Ball's keys (the top bar's pills), by position: 1 is the screen's
// main decision, 3 goes back or changes player, 6 is Exit. Pure. Punches drive
// the game itself; the keys only move between screens.
//   who      faces (and the Guest / Someone else links)        6 exit
//   roster   3 back                                             6 exit
//   ready    3 change player                                    6 exit
//   locked   1 admin unlock  3 change player                    6 exit
//   playing  (the widget's own End run / Exit)
//   over     (1 retry save, only when the save failed)  3 change player  6 exit
// No Again key: on the round-over card a punch starts the next round.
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

const groupIds = (usersConfig, group) => (Array.isArray(usersConfig?.[group]) ? usersConfig[group] : [])
  .map((entry) => (typeof entry === 'string' ? entry : entry?.id || entry?.profileId || null))
  .filter(Boolean).map(String);

/**
 * The first screen's faces: the workout's people, then the household (the
 * `primary` group, then `admin`), each once, as `everyone`'s entries. With no
 * household groups set up, the workout's people. Pure.
 */
export function householdPeople(usersConfig, everyone = [], riderIds = []) {
  const byId = new Map(everyone.map((person) => [person.id, person]));
  const ids = [...new Set([...riderIds.map(String), ...groupIds(usersConfig, 'primary'), ...groupIds(usersConfig, 'admin')])];
  return ids.map((id) => byId.get(id)).filter(Boolean);
}
