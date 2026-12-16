/**
 * Party games' participant-consumer identity, as the screen host registers it:
 * the consumer id and version, the schema of a ready launch result's output and
 * the schema of its preview. The server consumer
 * (PartyGamesParticipantConsumer) speaks these; participantConsumer.test.mjs
 * holds the two together.
 */
export const PARTY_GAMES_PARTICIPANT_KEY = Object.freeze({
  consumer: Object.freeze({ id: 'party-games', version: 1 }),
  outputSchema: 'party-games-launch-result/v1',
  previewSchema: 'party-games-preview/v2',
});
