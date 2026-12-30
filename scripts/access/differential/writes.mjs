import { people } from './callers.mjs';
import { houseFiles } from './houseFiles.mjs';

/**
 * The third set: sound mixes and games, in an installation of its own. Both leave something
 * behind (the first look at a mix saves it too), so every request has a target of its own.
 * An answer here says the caller was let in. It never says that the change took effect.
 */
const GAME = 'dice:ready-dice';
const RULES = { id: 'dice', version: 1 };
const mixScreen = (as, method) => `ready-mix-${as}-${method.toLowerCase()}`;
const mix = (as, method, body) => ({ id: `audio-mix.${as}.${method.toLowerCase()}.target`, as, method,
  path: `/device/${mixScreen(as, method)}/mix`, ...(body && { body }) });
const play = (as, participants) => ({ id: `gaming-sessions.${as}.target`, as, method: 'POST', path: '/gaming/sessions',
  body: { definition_id: GAME, surface_id: 'ready-surface', participants } });

export const requests = [
  ...['member', 'child', 'anonymous'].map(as => mix(as, 'GET')),
  ...['member', 'anonymous'].map(as => mix(as, 'PUT', { channel: 'master', level: 20 })),
  // Without the host role a person may only start a game for themself.
  play('member', [{ id: people.member.id }]),
  play('anonymous', []),
  play('owner', []),
];

export function prepare({ data }) {
  const { write, addDevices } = houseFiles(data);
  addDevices(requests.filter(row => row.path.endsWith('/mix')).map(row => mixScreen(row.as, row.method)), { mix: {} });

  write(`gaming/games/${GAME}/rules`, { artifact: { kind: 'gaming-rules', version: 1, id: GAME },
    rule_module: RULES, experience: RULES, default_notation: '1d6' });
  write(`gaming/games/${GAME}/content`, { artifact: { kind: 'gaming-content', version: 1, id: GAME }, title: 'Sample dice' });
  // A surface of its own: only the party surface can print something when a game starts.
  write('gaming/manifests/dice', { ...RULES, title: 'Sample dice', result_schema: 'gaming-result/v1',
    surfaces: [{ id: 'ready-surface', presenter: 'dice', authority_modes: ['remote'], inputs: ['touch'] }] });
}
