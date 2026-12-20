import { describe, expect, it } from 'vitest';
import { parseNfcTags } from '../../adapters/parsers/nfcTagsParser.mjs';
import { NfcResolver } from './NfcResolver.mjs';
import { YamlTriggerConfigRepository } from '../../adapters/YamlTriggerConfigRepository.mjs';

const registryFor = (entry) => ({
  locations: { phone: { target: 'livingroom-tv', action: 'play', defaults: {} } },
  tags: parseNfcTags({ '04:aa': entry }, new Set(['phone'])),
});
const resolve = (entry) => NfcResolver.resolve({ location: 'phone', value: '04aa', registry: registryFor(entry), contentIdResolver: { resolve: () => null } });

describe('phone-authored NFC trigger resolution', () => {
  it('dispatches open and clear without requiring content', () => {
    expect(resolve({ action: 'open', target: 'kitchen-display', path: '/weather' })).toMatchObject({ action: 'open', target: 'kitchen-display', params: { path: '/weather' } });
    expect(resolve({ action: 'clear', target: 'livingroom-tv' })).toMatchObject({ action: 'clear', target: 'livingroom-tv' });
  });

  it('keeps HA data structured and script parameters flat', () => {
    expect(resolve({ action: 'ha-service', service: 'light.turn_on', entity: 'light.kitchen', data: { brightness: 80 } })).toMatchObject({
      action: 'ha-service', service: 'light.turn_on', entity: 'light.kitchen', data: { brightness: 80 },
    });
    expect(resolve({ action: 'script', endpoint: 'morning', params: { room: 'kitchen' } })).toMatchObject({
      action: 'script', endpoint: 'morning', params: { room: 'kitchen' },
    });
  });

  it('recognizes a new action in legacy single-file mode', async () => {
    const repo = new YamlTriggerConfigRepository({ saveFile: () => {} });
    repo.loadRegistry({
      loadFile: (path) => path === 'triggers/sources' ? { phone: { modality: 'nfc', target: 'livingroom-tv', action: 'play' } } : {},
      listDir: () => [],
    });
    await repo.setNfcAction('04aa', { action: 'scene', scene: 'ambience' });
    expect(repo.describeNfcTag('04aa')).toMatchObject({ kind: 'action', action: { action: 'scene', scene: 'scene.ambience' } });
  });
});

it.each(['clear', 'open'])('ignores a note-only tag at a reader configured for %s', action => {
  const registry = registryFor({ note: 'inbox' });
  registry.locations.phone.action = action;
  expect(NfcResolver.resolve({ location: 'phone', value: '04aa', registry })).toBeNull();
});

it.each(['play', 'play-next', 'queue', 'clear', 'open'])('requires a string target for %s', async action => {
  const { normalizeNfcAction } = await import('../NfcAssignment.mjs');
  for (const target of [true, ['screen']]) {
    expect(() => normalizeNfcAction({ action, target, contentId: 'plex:7', path: '/page' })).toThrow(expect.objectContaining({ code: 'BAD_TARGET' }));
  }
});

it('preserves a leading-zero playback ID on cold reload', async () => {
  const { build } = await import('../../../../../tests/isolated/composition/phoneNfcFixtures.mjs');
  const { repo, disk } = build();
  await repo.setNfcAction('04aa', { action: 'play', target: 'screen', contentId: 'plex:0007' });
  const cold = build({ files: disk });
  expect(cold.repo.describeNfcTag('04aa').action.contentId).toBe('plex:0007');
  expect(NfcResolver.resolve({ location: 'phone', value: '04aa', registry: cold.registry.nfc, contentIdResolver: { resolve: id => id === "plex:0007" } }).content).toBe('plex:0007');
});

it('preserves an ambience assignment on cold reload without consuming theme as content', async () => {
  const { build } = await import('../../../../../tests/isolated/composition/phoneNfcFixtures.mjs');
  const { repo, disk } = build();
  const trigger = { action: 'ambience', target: 'tv', level: 'silent', theme: 'christmas' };
  await repo.setNfcAction('04aa', trigger);
  const cold = build({ files: disk });
  expect(cold.repo.describeNfcTag('04aa').action).toEqual(trigger);
  const intent = NfcResolver.resolve({ location: 'phone', value: '04aa', registry: cold.registry.nfc, contentIdResolver: { resolve: () => true } });
  expect(intent).toMatchObject({ action: 'ambience', target: 'tv', params: { level: 'silent', theme: 'christmas' } });
  expect(intent.content).toBeUndefined();
});
