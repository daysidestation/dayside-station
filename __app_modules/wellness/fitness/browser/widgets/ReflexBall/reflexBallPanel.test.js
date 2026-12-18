import { describe, expect, it } from 'vitest';
import { reflexControls, reflexAction, reflexMenuKey } from './reflexBallPanel.js';

const labels = (view) => reflexControls(view).map((k) => `${k.position}:${k.label}`);

describe('Reflex Ball keys', () => {
  it('each screen offers its decisions; Exit only when the host can close the game', () => {
    expect(labels({ screen: 'who', canExit: true })).toEqual(['6:Exit']);
    expect(labels({ screen: 'roster', canExit: true })).toEqual(['3:Back', '6:Exit']);
    expect(labels({ screen: 'ready', canExit: true })).toEqual(['3:Change player', '6:Exit']);
    // A punch starts the next run: there is no Again key.
    expect(labels({ screen: 'over', canExit: false, saveStatus: 'saved' })).toEqual(['3:Change player']);
    expect(labels({ screen: 'locked', canExit: true })).toEqual(['1:Admin unlock', '3:Change player', '6:Exit']);
    expect(labels({ screen: 'over', canExit: true, saveStatus: 'error' })).toEqual(['1:Retry save', '3:Change player', '6:Exit']);
    expect(labels({ screen: 'playing', canExit: true })).toEqual([]);
  });
  it('a press is an action; a key or pad press maps to a position', () => {
    expect(reflexAction({ screen: 'over', saveStatus: 'saved', canExit: true }, 1)).toBeNull();
    expect(reflexAction({ screen: 'locked', canExit: true }, 1)).toBe('admin-unlock');
    expect(reflexAction({ screen: 'over', saveStatus: 'error', canExit: true }, 1)).toBe('retry-save');
    expect(reflexAction({ screen: 'ready', canExit: true }, 3)).toBe('change-player');
    expect(reflexAction({ screen: 'roster' }, 3)).toBe('close-roster');
    expect(reflexAction({ screen: 'who', canExit: true }, 6)).toBe('exit');
    expect(reflexAction({ screen: 'who', canExit: false }, 6)).toBeNull();
    expect(reflexMenuKey({ screen: 'over', saveStatus: 'saved', canExit: true }, 'accept')).toBeNull();
    expect(reflexMenuKey({ screen: 'locked', canExit: true }, 'accept')).toBe(1);
    expect(reflexMenuKey({ screen: 'ready', canExit: true }, 'back')).toBe(3);
    expect(reflexMenuKey({ screen: 'who', canExit: true }, 'back')).toBe(6);
    expect(reflexMenuKey({ screen: 'ready', canExit: true }, 'accept')).toBeNull();
  });
});
