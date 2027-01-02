import { useMemo, useState } from 'react';
import { screenInWords, setHandoff, useScreenInvitations } from '../../../../games/chess/browser/live.mjs';
import ChessChoices from './ChessChoices.jsx';

/**
 * The one place in Chess where the opponent is chosen: another screen of the house, or the computer. Starting Chess
 * opens it; choosing the computer opens the game exactly as it always was.
 *
 * Each other screen is listed by name, with whoever is there. One that is off is listed too, and choosing it says so.
 * Someone already waiting for this screen never needs the lobby: their invitation takes the front of the screen.
 */
export default function ChessLobby({ screenId, player, activeNotes, onComputer, onPerson }) {
  const { view, ok } = useScreenInvitations({ screenId, player, title: 'chess' });
  const [said, setSaid] = useState(null);

  const choices = useMemo(() => {
    const invite = view.screens.map((screen) => {
      // A choice that cannot be made still has its key, and choosing it says why.
      const why = !player?.id ? 'Pick who is playing first.' : !screen.available ? screen.reason : null;
      return {
        id: `invite-${screen.id}`,
        label: `Invite ${screenInWords(screen)}`,
        detail: screen.available ? (screen.player?.name ? `${screen.player.name} is there` : 'Nobody is signed in there') : screen.reason,
        onChoose: why
          ? () => setSaid(why)
          : () => { setHandoff({ mode: 'invite', toScreen: { id: screen.id, name: screen.name } }); onPerson(); },
      };
    });
    return [...invite, { id: 'computer', label: 'Play the computer', detail: 'Choose its level inside the game', primary: true, onChoose: onComputer }];
  }, [onComputer, onPerson, player?.id, view.screens]);

  return (
    <ChessChoices
      title="Who do you want to play?"
      body={ok || !view.screens.length ? null : 'The station is not answering, so only the computer is here.'}
      avatar={player?.id ? { id: player.id, name: player.name } : null}
      status={said}
      choices={choices}
      activeNotes={activeNotes}
      label="Chess lobby"
    />
  );
}
