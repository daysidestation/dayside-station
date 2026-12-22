import React from 'react';
import { InheritedLaunch } from '../experiences/usePartyActivity.js';
import PartyGamesApp from '../app/PartyGamesApp.jsx';

/** Party games as an ItemExperience: mount({payload, runtimeRef, onComplete, onExit}). */
export function PartyGamesItemExperience({payload, runtimeRef, onComplete, onExit}) {
  if (runtimeRef?.provider !== 'gaming' || typeof runtimeRef.id !== 'string' || !runtimeRef.id || !Array.isArray(payload?.participants)) {
    return React.createElement('div', {role:'alert'}, 'Party Games launch unavailable', React.createElement('button', {onClick:onExit}, 'Back'));
  }
  return React.createElement(PartyGamesApp, {itemLaunch:{payload, runtimeRef, onComplete, onExit}, clear:onExit});
}

export function PartyGamesParticipantPassthrough({action, target, clear}) {
  if (action !== 'open' || target?.kind !== 'app' || target.appId !== 'party-games' || target.surfaceId !== 'party-games' || typeof target.definitionId !== 'string') {
    return React.createElement('div', {role:'alert'}, 'Party Games launch unavailable');
  }
  return React.createElement(InheritedLaunch.Provider, {value:true},
    React.createElement(PartyGamesApp, {definitionId:target.definitionId, clear}));
}
