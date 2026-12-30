import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import OfficeMenu from './OfficeMenu.jsx';
import { menuChoices } from './officeMenu.js';

const held = (...notes) => new Map(notes.map((note) => [note, { velocity: 80, timestamp: 1 }]));
const drill = menuChoices({ inDrill: true, paused: true, actions: { next: { onSelect: () => {} } } });

describe('OfficeMenu', () => {
  it('draws the choices there are now, each on its own key, and no empty ones', () => {
    const { container } = render(<OfficeMenu open choices={drill} activeNotes={held()} onSelect={() => {}} />);
    const keys = [...container.querySelectorAll('.office-menu__key')];
    expect(keys.map((key) => key.dataset.choice)).toEqual(['resume', 'pieces', 'next', 'leave']);
    expect(keys.every((key) => key.querySelector('.office-key-card'))).toBe(true);
    expect(keys[2].textContent).toContain('F4'); // Next keeps its key though Previous is not offered
    expect(keys[0].textContent).toContain('C4');
    expect(keys[0].textContent).toContain('Resume');
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('stands in one row up to six choices, and in two beyond', () => {
    const offer = (...ids) => menuChoices({ inDrill: true, actions: Object.fromEntries(ids.map((id) => [id, { onSelect: () => {} }])) });
    const layout = (choices) => {
      const { container, unmount } = render(<OfficeMenu open choices={choices} activeNotes={held()} onSelect={() => {}} />);
      const list = container.querySelector('.office-menu__keys');
      const said = [list.dataset.rows, list.style.getPropertyValue('--columns'), list.childElementCount];
      unmount();
      return said;
    };
    expect(layout(offer('previous', 'next', 'retry'))).toEqual(['1', '6', 6]);
    expect(layout(offer('previous', 'next', 'known', 'perform'))).toEqual(['2', '4', 7]);
    expect(layout(offer('previous', 'next', 'retry', 'later', 'silver', 'known', 'rh', 'lh', 'perform'))).toEqual(['2', '6', 12]);
  });

  it('a struck key picks its choice; an empty key and other notes do nothing', () => {
    const onSelect = vi.fn();
    const { rerender } = render(<OfficeMenu open choices={drill} activeNotes={held()} onSelect={onSelect} />);
    rerender(<OfficeMenu open choices={drill} activeNotes={held(64)} onSelect={onSelect} />); // E4: Previous, not offered
    rerender(<OfficeMenu open choices={drill} activeNotes={held(36)} onSelect={onSelect} />); // C2
    expect(onSelect).not.toHaveBeenCalled();
    rerender(<OfficeMenu open choices={drill} activeNotes={held()} onSelect={onSelect} />);
    rerender(<OfficeMenu open choices={drill} activeNotes={held(62)} onSelect={onSelect} />); // D4: Pieces
    expect(onSelect).toHaveBeenCalledWith('pieces');
  });

  it('shut, it draws nothing and listens to nothing', () => {
    const onSelect = vi.fn();
    const { container, rerender } = render(<OfficeMenu open={false} choices={drill} activeNotes={held()} onSelect={onSelect} />);
    rerender(<OfficeMenu open={false} choices={drill} activeNotes={held(60)} onSelect={onSelect} />);
    expect(container.childElementCount).toBe(0);
    expect(onSelect).not.toHaveBeenCalled();
  });
});
