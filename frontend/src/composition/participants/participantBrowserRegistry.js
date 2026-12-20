import {LESSON_PARTICIPANT_KEY} from '../../../../__capabilities/learning/portable/participantConsumer.mjs';
import {LessonRoom} from './learning.jsx';
import React from 'react';
import {PARTY_GAMES_PARTICIPANT_KEY, PartyGamesItemExperience, PartyGamesParticipantPassthrough, PartyGamesParticipantPreview, isPartyGamesParticipantPreview} from '../../../../__app_modules/games/party-games/browser/participants.mjs';
import {createItemExperienceRegistry} from './ItemExperience.js';

/**
 * Registered item types alone may receive a ready result. `mount` is the type's
 * ItemExperience (see ItemExperience.js); the host mounts it with
 * `{payload, runtimeRef, onComplete, onExit}` and never hands it the raw result.
 */
export function createParticipantBrowserRegistry(entries = []) {
  const registrations = new Map();
  const passthroughs = new Map();
  const previews = new Map();
  for (const entry of entries) {
    const { consumer, outputSchema, mount } = entry;
    if (!consumer?.id || !Number.isSafeInteger(consumer.version) || !outputSchema || typeof mount !== 'function') throw new Error('Invalid participant browser adapter');
    const key = JSON.stringify([consumer.id, consumer.version, outputSchema]);
    if (registrations.has(key)) throw new Error('Duplicate participant browser adapter');
    registrations.set(key, mount);
    if (entry.previewSchema || entry.preview || entry.validatePreview) {
      const previewKey = JSON.stringify([consumer.id, consumer.version, entry.previewSchema]);
      if (!entry.previewSchema || typeof entry.preview !== 'function' || (entry.validatePreview && typeof entry.validatePreview !== 'function') || previews.has(previewKey)) throw new Error('Invalid participant preview adapter');
      previews.set(previewKey, {render:entry.preview, validate:entry.validatePreview});
    }
    if (entry.passthrough) {
      const consumerKey = JSON.stringify([consumer.id, consumer.version]);
      if (typeof entry.passthrough !== 'function' || passthroughs.has(consumerKey)) throw new Error('Invalid participant passthrough adapter');
      passthroughs.set(consumerKey, entry.passthrough);
    }
  }
  return { supports(consumer) {
    return [...registrations.keys()].some(key => { const [id, version] = JSON.parse(key); return id === consumer?.id && version === consumer?.version; });
  }, resolvePassthrough(consumer) {
    return passthroughs.get(JSON.stringify([consumer?.id, consumer?.version])) || null;
  }, resolvePreview(options) {
    const {consumer, consumer_summary:summary} = options || {};
    const entry = previews.get(JSON.stringify([consumer?.id, consumer?.version, summary?.schema]));
    return entry && (!entry.validate || entry.validate(summary.data)) ? entry.render : null;
  }, resolve(result) {
    const { consumer, output } = result || {};
    return registrations.get(JSON.stringify([consumer?.id, consumer?.version, output?.schema])) || null;
  } };
}
const {previewSchema: partyGamesPreviewSchema, ...partyGamesKey} = PARTY_GAMES_PARTICIPANT_KEY;
export function LessonItemExperience({runtimeRef, RoomScreen = LessonRoom, ...props}) {
  if (!RoomScreen || runtimeRef?.provider !== 'learning' || !runtimeRef.id) {
    return React.createElement('button', {onClick:props.onExit}, 'Lesson unavailable. Return');
  }
  return React.createElement(RoomScreen, {...props, roomId:runtimeRef.id});
}

const lesson = {...LESSON_PARTICIPANT_KEY,mount:LessonItemExperience,
  previewSchema:LESSON_PARTICIPANT_KEY.outputSchema,
  validatePreview:data=>typeof data?.lessonId==='string' && Number.isInteger(data.revision),
  preview:({summary})=>React.createElement('p',null,'Lesson · ',summary.data.lessonId,' · Revision ',summary.data.revision),
};
/** Experiences by item-type id, for host surfaces that mount one directly (an app route). */
export const itemExperiences = createItemExperienceRegistry([{itemType:lesson.consumer.id,mount:lesson.mount},{itemType:partyGamesKey.consumer.id,mount:PartyGamesItemExperience}]);
export const participantBrowserRegistry = createParticipantBrowserRegistry([lesson,{...partyGamesKey,mount:PartyGamesItemExperience,passthrough:PartyGamesParticipantPassthrough,previewSchema:partyGamesPreviewSchema,preview:PartyGamesParticipantPreview,validatePreview:isPartyGamesParticipantPreview}]);
