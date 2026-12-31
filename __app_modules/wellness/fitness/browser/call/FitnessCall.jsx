import { useEffect } from 'react';
import { CallStage, InCall, useCallHost } from '../../../../../__capabilities/calling/browser/session.mjs';
import { useIdentity } from '../identity/useIdentity.js';
import CallParticipantCard from '../player/panels/CallParticipantCard.jsx';
import { useCallPlace, useFullscreenView, useHasCallPlace } from './callPlaces.js';
import { useItemInMain } from './useItemInMain.js';
import './fitnessCall.scss';

/** Fitness takes a call into its own pages. The card in the corner always has room for the caller. An emergency covers everything, so the call may not cover Fitness then. */
export function FitnessCallHost({ fullscreen = false }) {
  useFullscreenView(fullscreen);
  const { phase } = useIdentity();
  useCallHost({
    app: 'fitness',
    places: { main: useHasCallPlace('main'), compact: true },
    canShell: !phase || phase === 'normal',
  });
  return <CallParticipantCard kind="float" />;
}

/** Something the caller opened, in the player's place. `onOpen` hears when it takes and gives back that place. */
export function CallMainStage({ active = true, onOpen }) {
  const mine = useCallPlace('main', { active });
  return mine ? <InCall>{call => call.answered && <MainStage compactItem={call.compactItem} onOpen={onOpen} />}</InCall> : null;
}

function MainStage({ compactItem, onOpen }) {
  const open = useItemInMain(compactItem) === true;
  useEffect(() => {
    if (!open || !onOpen) return undefined;
    onOpen(true);
    return () => onOpen(false);
  }, [onOpen, open]);
  return <CallStage active={open} className="fitness-call-stage" />;
}
