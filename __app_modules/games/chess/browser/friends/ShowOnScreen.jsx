import { useCallback, useRef, useState } from 'react';
import { Popover } from '@mantine/core';
import { IconAlertTriangle, IconCheck, IconDeviceTv, IconHourglassEmpty } from '@tabler/icons-react';
import { Button, useFocusAfterRemoval } from '../../../../../frontend/src/lib/ui/index.js';
import { useGameScreens } from './useGameScreens.js';
import './ShowOnScreen.scss';

const TITLE = 'Show on a screen';
/** What the button says and shows once a screen was chosen, so the board can be gone back to while a TV wakes up. */
const BUTTON = {
  asking: { words: name => `Opening ${name}`, Icon: IconHourglassEmpty },
  opening: { words: name => `Opening ${name}`, Icon: IconHourglassEmpty },
  open: { words: name => `On ${name}`, Icon: IconCheck },
  failed: { words: name => `${name} didn't open`, Icon: IconAlertTriangle },
};

function ScreenRow({ screen: { id, name, state }, show, drop }) {
  return (
    <li data-state={state ?? undefined}>
      {state !== 'failed' && <span className="chess-screens__name">{name}</span>}
      {(state === null || state === 'asking') && (
        <Button density="compact" variant="secondary" busy={state === 'asking'} aria-label={`Show on ${name}`} onClick={() => show(id)}>Show</Button>
      )}
      {state === 'opening' && <p role="status">Opening. A screen that was off can take a minute.</p>}
      {state === 'open' && <span className="chess-screens__open"><IconCheck aria-hidden="true" />Showing</span>}
      {state === 'failed' && <>
        <p role="alert">{`${name} didn't open.`}</p>
        <Button density="compact" variant="secondary" aria-label={`Try ${name} again`} onClick={() => show(id)}>Try again</Button>
      </>}
      {state === 'busy' && <>
        <p role="alert">This is in use. Replace it?</p>
        <div className="chess-screens__answers">
          <Button density="compact" onClick={() => show(id, { replace: true })}>Replace</Button>
          <Button density="compact" variant="secondary" autoFocus onClick={drop}>Keep it</Button>
        </div>
      </>}
    </li>
  );
}

/** Puts the game on a screen of the house for others to watch. Nothing is shown when the house has no screen to offer. */
export default function ShowOnScreen({ gameId }) {
  const [open, setOpen] = useState(false);
  const { screens, chosen, show, drop } = useGameScreens(gameId, { waiting: open });
  const panel = useRef(null);
  // A pressed button that goes away leaves the keyboard in the list.
  const region = useFocusAfterRemoval(useCallback(() => panel.current?.focus({ preventScroll: true }), []));
  const turn = next => {
    setOpen(next);
    // A question left unanswered is not true for long.
    if (!next) drop();
  };
  if (!screens.length) return null;
  const { words = () => TITLE, Icon = IconDeviceTv } = BUTTON[chosen?.state] ?? {};
  const said = words(chosen?.name);
  return (
    <Popover opened={open} onChange={turn} position="bottom-end" withinPortal shadow="md" trapFocus returnFocus withRoles={false} transitionProps={{ duration: 0 }}
      middlewares={{ flip: true, shift: { padding: 8 } }}>
      <Popover.Target>
        <Button density="compact" variant="plain" className="chess-screens-button" aria-label={said} title={said}
          aria-haspopup="dialog" aria-expanded={open} onClick={() => turn(!open)}>
          <Icon aria-hidden="true" /><span>{said}</span>
        </Button>
      </Popover.Target>
      <Popover.Dropdown className="chess-screens" role="dialog" aria-label={TITLE}>
        {/* The board under this list has keys of its own. */}
        <div ref={panel} tabIndex={-1} data-autofocus onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }} {...region}>
          <h2>{TITLE}</h2>
          <ul>{screens.map(screen => <ScreenRow key={screen.id} screen={screen} show={show} drop={drop} />)}</ul>
        </div>
      </Popover.Dropdown>
    </Popover>
  );
}
