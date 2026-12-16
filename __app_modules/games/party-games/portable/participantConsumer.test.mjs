import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PARTY_GAMES_PARTICIPANT_KEY } from './participantConsumer.mjs';
import { PartyGamesParticipantConsumer } from '../server/application/participants/PartyGamesParticipantConsumer.mjs';

describe('the published participant key matches the server consumer', () => {
  const consumer = new PartyGamesParticipantConsumer({ definitions: {}, executionPort: {}, manifestStore: {} });
  const source = readFileSync(new URL('../server/application/participants/PartyGamesParticipantConsumer.mjs', import.meta.url), 'utf8');

  it('names the same consumer id and version', () => {
    expect({ id: consumer.id, version: consumer.version }).toEqual(PARTY_GAMES_PARTICIPANT_KEY.consumer);
  });
  it('emits the same output and preview schemas', () => {
    expect(source).toContain(`output:{schema:'${PARTY_GAMES_PARTICIPANT_KEY.outputSchema}'`);
    expect(source).toContain(`preview:{schema:'${PARTY_GAMES_PARTICIPANT_KEY.previewSchema}'`);
  });
});
